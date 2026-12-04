/**
 * The REAL ApiClient: same interface the screens use with the mock, backed by the FastAPI
 * server. Task content arrives encrypted and is decrypted here, on the phone, right after
 * the request (docs/CONTRACT_API.md §7) – screens receive plain titles exactly as from the mock.
 *
 * Implemented on the server today (E1–E3): profile, tasks, detail, actions, subtasks, groups.
 * Notifications come from GET /notifications and, live, from WS /ws (real/realtime.ts).
 * Not yet (return empty / explain): Dispatcher & proposals (E4), activity feed and indicators (E6/E11).
 */
import {
  decryptTask,
  encryptNewTask,
  encryptTaskNote,
  selfRecipient,
  type DecryptedTask,
  type PublicKeysDto,
  type TaskDto,
} from '@/account/flows.ts';
import { fetchRecipient, type DirectoryEntry, type GroupDto } from '@/account/groups';
import { apiFetch } from '@/api/authClient';
import type { ApiClient, TaskView } from '@/api/client';
import { ApiError } from '@/api/errors';
import type {
  ChainNode,
  Classification,
  FolderTask,
  ParentOption,
  TaskAction,
  TaskCircle,
  TaskDetail,
  TaskSummary,
  UserSummary,
  WebEdge,
  WebNode,
} from '@/api/types';
import { subscribe as subscribeLive, toNotifications, type NotificationDto } from '@/api/real/realtime';
import { fingerprint, fromBase64 } from '@/crypto/index.ts';
import { useSession } from '@/store/session';

const DELEGATION_LIMIT = 3;
const LEVEL: Record<Classification, number> = { nesecret: 0, confidential: 1, secret: 2 };
const LATER = (stage: string) => new ApiError(`Disponibil din etapa ${stage}.`, 501);

// --- small caches (directory and groups change rarely) ---------------------------------------

let directoryCache: { at: number; users: Map<string, DirectoryEntry> } | null = null;
let groupsCache: { at: number; groups: GroupDto[] } | null = null;
const TTL = 30_000;

async function directory(): Promise<Map<string, DirectoryEntry>> {
  if (!directoryCache || Date.now() - directoryCache.at > TTL) {
    const users = await apiFetch<DirectoryEntry[]>('/users');
    directoryCache = { at: Date.now(), users: new Map(users.map((u) => [u.id, u])) };
  }
  return directoryCache.users;
}

async function groups(): Promise<GroupDto[]> {
  if (!groupsCache || Date.now() - groupsCache.at > TTL) {
    groupsCache = { at: Date.now(), groups: await apiFetch<GroupDto[]>('/groups') };
  }
  return groupsCache.groups;
}

function invalidateCaches() {
  directoryCache = null;
  groupsCache = null;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? '')).toUpperCase();
}

function summary(u: { id: string; type: string; name: string; role: string; clearance: string }): UserSummary {
  return {
    id: u.id,
    type: u.type as UserSummary['type'],
    name: u.name,
    initials: initials(u.name),
    role: u.role as UserSummary['role'],
    clearance: u.clearance as Classification,
  };
}

async function userById(id: string): Promise<UserSummary> {
  const u = (await directory()).get(id);
  return u ? summary(u) : { id, type: 'human', name: 'Utilizator', initials: '?', role: 'member', clearance: 'nesecret' };
}

function me() {
  const { identity, userId } = useSession.getState();
  if (!identity || !userId) throw new ApiError('Sesiune expirată. Autentifică-te din nou.', 401);
  return { identity, userId };
}

function decrypt(t: TaskDto): DecryptedTask | null {
  const { identity, userId } = me();
  try {
    return decryptTask(t, identity, userId);
  } catch {
    return null;
  }
}

// --- mapping server DTOs → UI types ----------------------------------------------------------

async function chainOf(t: TaskDto): Promise<ChainNode[]> {
  const gs = await groups();
  const nodes: ChainNode[] = [
    { user: await userById(t.creator_id), delegatedById: null, status: 'creator', at: t.created_at },
  ];
  for (const a of t.assignments) {
    nodes.push({
      user: await userById(a.assignee_id),
      delegatedById: a.delegated_by,
      status: a.status,
      viaGroupName: a.group_id ? gs.find((g) => g.id === a.group_id)?.name : undefined,
      at: a.created_at,
    });
  }
  return nodes;
}

async function toSummary(t: TaskDto, plain: DecryptedTask | null): Promise<TaskSummary> {
  const gs = await groups();
  return {
    id: t.id,
    parentId: t.parent_id,
    groupId: t.group_id ?? '',
    groupName: gs.find((g) => g.id === t.group_id)?.name ?? 'Personal',
    creatorId: t.creator_id,
    status: t.status as TaskSummary['status'],
    priority: t.priority,
    classification: t.classification,
    deadline: t.deadline ?? '',
    title: plain?.plainTitle ?? '🔒 Nu poate fi decriptat pe acest dispozitiv',
    delegationCount: t.delegation_count,
    delegationLimit: DELEGATION_LIMIT,
    circleSize: t.key_holders.length,
    keyVersion: t.key_version,
    chain: await chainOf(t),
    subtasks: { total: t.progress.total, done: t.progress.done },
    source: 'manual',
    isSynthetic: false,
  };
}

/** Server allowed_actions are target statuses; the UI speaks in actions. */
function toActions(t: TaskDto): TaskAction[] {
  const out = new Set<TaskAction>();
  for (const a of t.allowed_actions) {
    if (a === 'acceptat') out.add('accept');
    else if (a === 'refuzat') out.add('refuse');
    else if (a === 'in_revizuire') out.add('submit');
    else if (a === 'in_lucru') out.add(t.status === 'acceptat' ? 'submit' : 'reject');
    else if (a === 'finalizat') out.add('approve');
    else if (a === 'split') out.add('split');
  }
  return [...out];
}

function circleOf(t: TaskDto, chain: ChainNode[]): TaskCircle {
  return {
    taskId: t.id,
    classification: t.classification,
    keyVersion: t.key_version,
    keyHolders: t.key_holders,
    formerHolders: t.former_holders,
    chain,
    delegationCount: t.delegation_count,
    delegationLimit: DELEGATION_LIMIT,
    closed: t.status === 'finalizat',
  };
}

const VIEW: Record<TaskView, string> = { mine: 'mine', delegated: 'created', group: 'group', overdue: 'overdue' };

async function patchStatus(id: string, body: Record<string, string>): Promise<TaskDto> {
  return apiFetch<TaskDto>(`/tasks/${id}/status`, { method: 'PATCH', body });
}

async function myOpenTasks(): Promise<TaskDto[]> {
  return apiFetch<TaskDto[]>('/tasks?view=all');
}

// --- the client ------------------------------------------------------------------------------

export const realClient: ApiClient = {
  async getMe() {
    return summary(await apiFetch<UserSummary & { email: string }>('/users/me'));
  },

  async getHomeStats() {
    const folder = await realClient.listFolder();
    return { inFolder: folder.length, toApprove: 0, delegated: 0 }; // proposals: E4
  },

  async listActivity() {
    return []; // audit-based activity feed: E6/E11
  },

  async listTeam() {
    const { userId } = me();
    const seen = new Map<string, UserSummary>();
    for (const g of await groups()) {
      for (const m of g.members) if (m.user_id !== userId) seen.set(m.user_id, summary({ ...m, id: m.user_id }));
    }
    return [...seen.values()];
  },

  async listTasks(view = 'mine') {
    const tasks = await apiFetch<TaskDto[]>(`/tasks?view=${VIEW[view]}`);
    return Promise.all(tasks.map((t) => toSummary(t, decrypt(t))));
  },

  async getTask(id) {
    const t = await apiFetch<TaskDto>(`/tasks/${id}`);
    return toSummary(t, decrypt(t));
  },

  async getTaskDetail(id) {
    const t = await apiFetch<TaskDto>(`/tasks/${id}`);
    if (t.id !== id) throw new ApiError('Serverul a răspuns cu alt task decât cel cerut.', 502);
    const plain = decrypt(t);
    const task = await toSummary(t, plain);
    // Subtasks: each has its own key; decrypt the ones whose circle we are in.
    const subtasks: TaskSummary[] = [];
    for (const s of t.subtasks ?? []) {
      if (s.i_have_key) {
        const full = await apiFetch<TaskDto>(`/tasks/${s.id}`);
        subtasks.push(await toSummary(full, decrypt(full)));
      } else {
        subtasks.push({
          ...task,
          id: s.id,
          parentId: t.id,
          status: s.status as TaskSummary['status'],
          classification: s.classification,
          deadline: s.deadline ?? '',
          title: `🔒 Subtask ${s.assignee_name ? `· ${s.assignee_name}` : ''}`,
          chain: [],
          circleSize: 0,
          subtasks: { total: 0, done: 0 },
        });
      }
    }
    const handoffNotes: Record<string, string> = {};
    for (const [assignmentId, reason] of Object.entries(plain?.plainRefusals ?? {})) {
      const a = t.assignments.find((x) => x.id === assignmentId);
      if (a) handoffNotes[a.assignee_id] = `Motivul refuzului: ${reason}`;
    }
    const detail: TaskDetail = {
      task,
      description: [plain?.plainDescription, plain?.plainResult ? `\n\nRezultat: ${plain.plainResult}` : '']
        .filter(Boolean)
        .join(''),
      handoffNotes,
      subtasks,
      circle: circleOf(t, task.chain),
      sealed: {
        algorithm: 'AES-256-GCM · chei P-256 + ML-KEM-768',
        keyVersion: t.key_version,
        nonce: t.title.slice(0, 16),
        title: t.title,
        description: t.description,
        simulated: false,
      },
      actions: toActions(t),
    };
    return detail;
  },

  async performTaskAction(id, action, reason) {
    const { identity, userId } = me();
    const current = await apiFetch<TaskDto>(`/tasks/${id}`);
    switch (action) {
      case 'accept':
        await patchStatus(id, { status: 'acceptat' });
        return { message: 'Ai acceptat taskul' };
      case 'refuse': {
        if (!reason?.trim()) throw new ApiError('Refuzul cere un motiv.', 422);
        // The reason is encrypted with the task key before it leaves the phone.
        const sealed = encryptTaskNote(current, identity, userId, 'refusal_reason', reason.trim());
        await patchStatus(id, { status: 'refuzat', reason: sealed });
        return { message: 'Ai refuzat taskul · s-a întors la cel care l-a delegat' };
      }
      case 'submit': {
        if (current.status === 'acceptat') await patchStatus(id, { status: 'in_lucru' });
        const body: Record<string, string> = { status: 'in_revizuire' };
        if (reason?.trim()) body.result = encryptTaskNote(current, identity, userId, 'result', reason.trim());
        await patchStatus(id, body);
        return { message: 'Trimis la revizuire' };
      }
      case 'reject':
        await patchStatus(id, { status: 'in_lucru' });
        return { message: 'Respins · taskul s-a întors în lucru' };
      case 'approve': {
        await patchStatus(id, { status: 'finalizat' });
        if (current.parent_id) {
          try {
            const parent = await apiFetch<TaskDto>(`/tasks/${current.parent_id}`);
            if (parent.status === 'finalizat') {
              const title = decrypt(parent)?.plainTitle ?? 'Taskul principal';
              return { message: 'Aprobat', parentClosed: { id: parent.id, title } };
            }
          } catch {
            // Not in the parent's circle: nothing to announce.
          }
        }
        return { message: 'Aprobat' };
      }
    }
  },

  // --- Dispatcher & proposals: E4 ---
  async listProposals() {
    return [];
  },
  async approveProposal() {
    throw LATER('E4 (Dispecerul)');
  },
  async rejectProposal() {
    throw LATER('E4 (Dispecerul)');
  },
  async sendToDispatcher() {
    throw LATER('E4 (Dispecerul)');
  },
  async delegateFolderTask() {
    throw LATER('E4 (delegarea)');
  },

  /** Until E4, the Dosar holds the leader's own top-level tasks that are not delegated to anyone. */
  async listFolder() {
    const { userId } = me();
    const tasks = await apiFetch<TaskDto[]>('/tasks?view=created');
    const folder: FolderTask[] = [];
    for (const t of tasks) {
      const selfOnly = t.assignments.every((a) => a.assignee_id === userId);
      if (t.parent_id || t.group_id || !selfOnly || ['finalizat', 'anulat'].includes(t.status)) continue;
      const plain = decrypt(t);
      folder.push({
        id: t.id,
        parentId: null,
        title: plain?.plainTitle ?? '🔒',
        description: plain?.plainDescription ?? '',
        category: '—',
        classification: t.classification,
        priority: t.priority,
        deadline: t.deadline ?? '',
        estimateHours: 0,
        returned: false,
      });
    }
    return folder;
  },

  async listParentOptions() {
    const tasks = await myOpenTasks();
    const out: ParentOption[] = [];
    for (const t of tasks) {
      if (t.parent_id || !t.allowed_actions.includes('split')) continue;
      out.push({ id: t.id, title: decrypt(t)?.plainTitle ?? '🔒', deadline: t.deadline ?? '', classification: t.classification });
    }
    return out;
  },

  async createFolderTask(input) {
    if (input.parentId) {
      throw new ApiError('Subtaskurile se creează din detaliul taskului, cu „Împarte”: fiecare are un executant.', 422);
    }
    const { identity, userId } = me();
    const payload = encryptNewTask(userId, [selfRecipient(identity, userId)], {
      title: input.title.trim(),
      description: input.description.trim(),
      classification: input.classification,
      priority: input.priority,
      deadline: input.deadline || null,
    });
    await apiFetch('/tasks', { method: 'POST', body: payload });
    return {
      ...input,
      id: payload.id,
      parentId: null,
      title: input.title.trim(),
      estimateHours: 0,
      returned: false,
    };
  },

  async getTeamWeb() {
    const { userId } = me();
    const members = new Map<string, UserSummary>();
    for (const g of await groups()) for (const m of g.members) members.set(m.user_id, summary({ ...m, id: m.user_id }));
    if (!members.has(userId)) members.set(userId, await userById(userId));

    const nodes: WebNode[] = [];
    for (const user of members.values()) {
      let fp = '—';
      try {
        const k = await apiFetch<PublicKeysDto>(`/users/${user.id}/public-keys`);
        if (k.ecdh && k.mlkem && k.sign) {
          fp = fingerprint({ ecdhPublic: fromBase64(k.ecdh), mlkemPublic: fromBase64(k.mlkem), signPublic: fromBase64(k.sign) });
        }
      } catch {
        // keep the placeholder
      }
      // Load, approval rate and skills come with the Dispatcher (E4) and indicators (E11).
      nodes.push({ user, load: 0, activeTasks: 0, approvalRate: 0, skills: [], fingerprint: fp, verified: false });
    }

    const counts = new Map<string, WebEdge>();
    for (const t of await myOpenTasks()) {
      for (const a of t.assignments) {
        if (a.delegated_by === a.assignee_id) continue;
        const key = `${a.delegated_by}>${a.assignee_id}`;
        const e = counts.get(key) ?? { from: a.delegated_by, to: a.assignee_id, count: 0 };
        e.count += 1;
        counts.set(key, e);
      }
    }
    return { nodes, edges: [...counts.values()] };
  },

  async getTaskCircle(taskId) {
    return (await realClient.getTaskDetail(taskId)).circle;
  },

  // --- notifications (bodies are generic; titles are decrypted from taskId by the screens) ---
  async listNotifications() {
    return toNotifications(await apiFetch<NotificationDto[]>('/notifications'));
  },
  async markNotificationRead(id) {
    await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
  },
  async markAllNotificationsRead() {
    await apiFetch('/notifications/read-all', { method: 'POST' });
  },
  subscribe(listener) {
    return subscribeLive(listener);
  },

  /** Until the Dispatcher (E4): eligible group members (clearance), alphabetically, without a score. */
  async suggestAssignees(parentId) {
    const { userId } = me();
    const parent = await apiFetch<TaskDto>(`/tasks/${parentId}`);
    const group = (await groups()).find((g) => g.id === parent.group_id);
    return (group?.members ?? [])
      .filter((m) => m.user_id !== userId && m.status === 'active' && LEVEL[m.clearance] >= LEVEL[parent.classification])
      .sort((a, b) => a.name.localeCompare(b.name, 'ro'))
      .map((m) => ({
        user: summary({ ...m, id: m.user_id }),
        score: 0,
        skillMatch: 0,
        load: 0,
        activeTasks: 0,
        approvalRate: 0,
        alreadyHasKey: parent.key_holders.includes(m.user_id),
        circleDelta: parent.key_holders.includes(m.user_id) ? 0 : 1,
        skills: [],
        explanation: `${m.name.split(' ')[0]}: membru al grupului, clearance ${m.clearance}`,
      }));
  },

  async splitTask(parentId, items) {
    if (!items.length) throw new ApiError('Adaugă cel puțin un subtask.', 422);
    const { identity, userId } = me();
    const parent = await apiFetch<TaskDto>(`/tasks/${parentId}`);
    let created = 0;
    for (const it of items) {
      // Fresh key per subtask, wrapped only for the leader and that subtask's executor.
      const recipients = [selfRecipient(identity, userId), await fetchRecipient(it.assigneeId)];
      const payload = encryptNewTask(userId, recipients, {
        title: it.title.trim(),
        description: '',
        classification: parent.classification,
        priority: parent.priority,
        deadline: it.deadline || parent.deadline,
      });
      await apiFetch(`/tasks/${parentId}/subtasks`, { method: 'POST', body: { ...payload, assignee_id: it.assigneeId } });
      created += 1;
    }
    invalidateCaches();
    return { created };
  },
};
