/**
 * The REAL ApiClient: same interface the screens use with the mock, backed by the FastAPI
 * server. Task content arrives encrypted and is decrypted here, on the phone, right after
 * the request (docs/CONTRACT_API.md §7) – screens receive plain titles exactly as from the mock.
 *
 * Implemented on the server: profile, tasks, detail, actions, subtasks, groups (E1–E3),
 * delegation, Dispatcher, proposals, closing the circle (E4), notifications + WS /ws (E5,
 * see real/realtime.ts).
 * Not yet (return empty): activity feed and indicators (E6/E11).
 */
import {
  buildRekey,
  decryptTask,
  encryptNewTask,
  encryptTaskNote,
  selfRecipient,
  wrapForRecipients,
  type DecryptedTask,
  type TaskDto,
} from '@/account/flows.ts';
import { fetchRecipient, type DirectoryEntry, type GroupDto } from '@/account/groups';
import { apiFetch } from '@/api/authClient';
import { meetingMethods } from '@/api/real/meetings';
import type { ApiClient, TaskView } from '@/api/client';
import { ApiError } from '@/api/errors';
import type {
  AppEvent,
  ChainNode,
  Classification,
  DispatchCandidate,
  DispatchProposal,
  FolderTask,
  ParentOption,
  TaskAction,
  TaskCircle,
  TaskDetail,
  TaskSummary,
  UserSummary,
  WebEdge,
  WebNode,
  DeviceInfo,
  GroupInfo,
} from '@/api/types';
import { subscribe as subscribeLive, toNotifications, type NotificationDto } from '@/api/real/realtime';
import { useSession } from '@/store/session';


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
      status: a.status === 'delegated' ? 'accepted' : a.status,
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
    delegationLimit: t.delegation_limit,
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
    else if (a === 'delegate') out.add('delegate');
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
    delegationLimit: t.delegation_limit,
    closed: t.circle_closed,
  };
}

const VIEW: Record<TaskView, string> = { mine: 'mine', delegated: 'created', group: 'group', overdue: 'overdue' };

async function patchStatus(id: string, body: Record<string, string>): Promise<TaskDto> {
  return apiFetch<TaskDto>(`/tasks/${id}/status`, { method: 'PATCH', body });
}

async function myOpenTasks(): Promise<TaskDto[]> {
  return apiFetch<TaskDto[]>('/tasks?view=all');
}

// --- E4: delegation, Dispatcher, closing the circle ------------------------------------------

type CandidateDto = {
  user: { id: string; type: string; name: string; role: string; clearance: string };
  score: number;
  skill_match: number;
  load: number;
  active_tasks: number;
  approval_rate: number | null;
  already_has_key: boolean;
  circle_delta: 0 | 1;
  skills: string[];
  explanation: string;
};
type RankingDto = {
  best: CandidateDto | null;
  alternatives: CandidateDto[];
  ineligible: { user: CandidateDto['user']; reason: string }[];
  weights: { skills: number; load: number; approval: number; has_key: number };
};
type ProposalDto = { id: string; task_id: string; status: string; auto: boolean; created_at: string; ranking: RankingDto };

const toGroup = (g: GroupDto): GroupInfo => ({
  id: g.id,
  name: g.name,
  leaderId: g.leader_id,
  members: g.members.map((m) => ({
    user: summary({ id: m.user_id, type: m.type, name: m.name, role: m.role, clearance: m.clearance }),
    inGroup: m.role_in_group,
  })),
});

type DeviceDto = { id: string; user_id: string; name: string; model: string; status: string; last_seen: string; is_current: boolean };
const toDevice = (d: DeviceDto, user: UserSummary): DeviceInfo => ({
  id: d.id,
  user,
  name: d.name,
  model: d.model,
  status: d.status === 'revoked' ? 'revoked' : 'active',
  lastSeen: d.last_seen,
  isCurrent: d.is_current,
});

const proposalCache = new Map<string, ProposalDto>();
const listeners = new Set<(e: AppEvent) => void>();
let delegatedThisSession = 0;

function toCandidate(c: CandidateDto): DispatchCandidate {
  return {
    user: summary(c.user),
    score: c.score,
    skillMatch: c.skill_match,
    load: c.load,
    activeTasks: c.active_tasks,
    approvalRate: c.approval_rate ?? 0,
    alreadyHasKey: c.already_has_key,
    circleDelta: c.circle_delta,
    skills: c.skills,
    explanation: c.explanation,
  };
}

async function toProposal(p: ProposalDto, task: TaskDto): Promise<DispatchProposal> {
  const r = p.ranking;
  return {
    id: p.id,
    task: {
      id: task.id,
      title: decrypt(task)?.plainTitle ?? '🔒',
      priority: task.priority,
      classification: task.classification,
      deadline: task.deadline ?? '',
      delegationCount: task.delegation_count,
      delegationLimit: task.delegation_limit,
      category: task.category ?? '—',
      estimateHours: 0,
    },
    best: toCandidate(r.best!),
    alternatives: r.alternatives.map(toCandidate),
    ineligible: r.ineligible.map((i) => ({ user: summary(i.user), reason: i.reason })),
    weights: { skills: r.weights.skills, load: r.weights.load, approval: r.weights.approval, hasKey: r.weights.has_key },
    status: 'pending',
  };
}

/** Delegate: unwrap the task key on this phone and wrap it for the new executor (spec §5). */
async function delegateTo(task: TaskDto, userId: string, proposalId?: string): Promise<void> {
  const { identity, userId: me_ } = me();
  const recipient = await fetchRecipient(userId);
  await apiFetch(`/tasks/${task.id}/delegate`, {
    method: 'POST',
    body: {
      to_user_id: userId,
      envelopes: wrapForRecipients(task, identity, me_, [recipient]),
      ...(proposalId ? { proposal_id: proposalId } : {}),
    },
  });
  delegatedThisSession += 1;
}

/**
 * Never trust the server alone with a key-moving decision: an automatic proposal is carried out
 * only for a non-secret task and a candidate this phone already knows as an active member of the
 * task's group (or of a group the user leads) with enough clearance. Otherwise it is shown for a
 * manual decision.
 */
async function autoIsSafe(task: TaskDto, candidateId: string): Promise<boolean> {
  if (task.classification === 'secret') return false;
  const { userId } = me();
  const gs = await groups();
  const pool = task.group_id ? gs.filter((g) => g.id === task.group_id) : gs.filter((g) => g.leader_id === userId);
  const member = pool.flatMap((g) => g.members).find((m) => m.user_id === candidateId);
  const rank = { nesecret: 0, confidential: 1, secret: 2 } as const;
  return !!member && member.status === 'active' && rank[member.clearance] >= rank[task.classification];
}

/** Who may keep the key after completion, computed on the phone from what it already knows. */
async function localKeepSet(task: TaskDto): Promise<Set<string>> {
  const keep = new Set<string>([task.creator_id]);
  const leader = (await groups()).find((g) => g.id === task.group_id)?.leader_id;
  if (leader) keep.add(leader);
  const dir = await directory();
  for (const a of task.assignments) {
    if (a.status === 'accepted' && dir.get(a.assignee_id)?.type === 'human') keep.add(a.assignee_id);
  }
  return keep;
}

/** Closing the circle right after completion, if this phone is allowed to (creator/leader). */
async function closeCircle(task: TaskDto): Promise<boolean> {
  if (!task.allowed_actions.includes('rekey') || !task.rekey_recipients) return false;
  // The server may narrow the circle (e.g. someone lost clearance) but never widen it.
  const allowed = await localKeepSet(task);
  const intruder = task.rekey_recipients.find((u) => !allowed.has(u));
  if (intruder) {
    throw new ApiError('Serverul a cerut cheia nouă pentru cineva din afara cercului. Operația a fost oprită.', 409);
  }
  const { identity, userId } = me();
  const keep = await Promise.all(
    task.rekey_recipients.map((u) => (u === userId ? selfRecipient(identity, userId) : fetchRecipient(u))),
  );
  await apiFetch(`/tasks/${task.id}/rekey`, { method: 'POST', body: buildRekey(task, identity, userId, keep) });
  return true;
}

function emit(body: string, taskId: string) {
  const event: AppEvent = {
    type: 'notification.new',
    notification: {
      id: `local-${Date.now()}`,
      eventId: `local-${Date.now()}`,
      type: 'task.assigned',
      taskId,
      actor: null,
      body,
      createdAt: new Date().toISOString(),
      readAt: null,
      sealVerified: false,
    },
  };
  listeners.forEach((l) => l(event));
}

// --- the client ------------------------------------------------------------------------------

export const realClient: ApiClient = {
  ...meetingMethods,

  async getMe() {
    return summary(await apiFetch<UserSummary & { email: string }>('/users/me'));
  },

  async getHomeStats() {
    const [folder, proposals] = await Promise.all([
      realClient.listFolder(),
      apiFetch<ProposalDto[]>('/dispatch/proposals').catch(() => []),
    ]);
    return { inFolder: folder.length, toApprove: proposals.length, delegated: delegatedThisSession };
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
    for (const [assignmentId, note] of Object.entries(plain?.plainHandoffs ?? {})) {
      const a = t.assignments.find((x) => x.id === assignmentId);
      if (a) handoffNotes[a.assignee_id] = note;
    }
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
        const approved = await patchStatus(id, { status: 'finalizat' });
        const closed = await closeCircle(approved);
        if (current.parent_id) {
          try {
            const parent = await apiFetch<TaskDto>(`/tasks/${current.parent_id}`);
            if (parent.status === 'finalizat') {
              const title = decrypt(parent)?.plainTitle ?? 'Taskul principal';
              await closeCircle(parent);
              return { message: 'Aprobat · cercul s-a închis', parentClosed: { id: parent.id, title } };
            }
          } catch {
            // Not in the parent's circle: nothing to announce.
          }
        }
        return { message: closed ? 'Aprobat · cercul s-a închis' : 'Aprobat' };
      }
    }
  },

  // --- Dispatcher & proposals (E4) ---
  async listProposals() {
    const rows = await apiFetch<ProposalDto[]>('/dispatch/proposals');
    const out: DispatchProposal[] = [];
    for (const p of rows) {
      const task = await apiFetch<TaskDto>(`/tasks/${p.task_id}`);
      if (p.auto && p.ranking.best && (await autoIsSafe(task, p.ranking.best.user.id))) {
        // Automatic mode: the Dispatcher decided; this phone (which holds the key) carries it out –
        // but only after checking locally what a compromised server could fake (see autoIsSafe).
        await delegateTo(task, p.ranking.best.user.id, p.id);
        emit(`Dispecerul a atribuit taskul lui ${p.ranking.best.user.name.split(' ')[0]}`, task.id);
        continue;
      }
      proposalCache.set(p.id, p);
      out.push(await toProposal(p, task));
    }
    return out;
  },
  async approveProposal(id) {
    const p = proposalCache.get(id) ?? (await apiFetch<ProposalDto[]>('/dispatch/proposals')).find((x) => x.id === id);
    if (!p?.ranking.best) throw new ApiError('Propunerea nu mai este valabilă.', 409);
    const task = await apiFetch<TaskDto>(`/tasks/${p.task_id}`);
    await delegateTo(task, p.ranking.best.user.id, p.id);
    proposalCache.delete(id);
  },
  async rejectProposal(id) {
    await apiFetch(`/dispatch/proposals/${id}/reject`, { method: 'POST' });
    proposalCache.delete(id);
  },
  async sendToDispatcher(taskIds) {
    return apiFetch<{ proposals: number }>('/dispatch/letters', { method: 'POST', body: { task_ids: taskIds } });
  },
  async delegateFolderTask(taskId, userId) {
    const task = await apiFetch<TaskDto>(`/tasks/${taskId}`);
    await delegateTo(task, userId);
  },

  /** The leader's Dosar: own top-level tasks not delegated yet and not waiting for the Dispatcher. */
  async listFolder() {
    const tasks = await apiFetch<TaskDto[]>('/tasks?view=folder');
    return tasks.map((t) => {
      const plain = decrypt(t);
      return {
        id: t.id,
        parentId: null,
        title: plain?.plainTitle ?? '🔒',
        description: plain?.plainDescription ?? '',
        category: t.category ?? '—',
        classification: t.classification,
        priority: t.priority,
        deadline: t.deadline ?? '',
        estimateHours: 0,
        returned: t.returned,
      } satisfies FolderTask;
    });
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
    await apiFetch('/tasks', {
      method: 'POST',
      body: { ...payload, category: input.category && input.category !== '—' ? input.category : null },
    });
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
    type GraphNode = {
      user: CandidateDto['user'];
      load: number;
      active_tasks: number;
      approval_rate: number | null;
      skills: string[];
      fingerprint: string | null;
    };
    const g = await apiFetch<{ nodes: GraphNode[]; edges: WebEdge[] }>('/graph');
    const nodes: WebNode[] = g.nodes.map((n) => ({
      user: summary(n.user),
      load: n.load,
      activeTasks: n.active_tasks,
      approvalRate: n.approval_rate ?? 0,
      skills: n.skills,
      fingerprint: n.fingerprint ?? '—',
      verified: false, // local key pinning state (Settings / QR), not something the server can claim
    }));
    return { nodes, edges: g.edges };
  },

  async getTaskCircle(taskId) {
    type Circle = {
      task_id: string;
      classification: Classification;
      key_version: number;
      key_holders: string[];
      former_holders: string[];
      chain: { user: CandidateDto['user']; delegated_by_id: string | null; status: string; via_group_name: string | null; at: string }[];
      delegation_count: number;
      delegation_limit: number;
      closed: boolean;
    };
    const c = await apiFetch<Circle>(`/graph?task_id=${taskId}`);
    return {
      taskId: c.task_id,
      classification: c.classification,
      keyVersion: c.key_version,
      keyHolders: c.key_holders,
      formerHolders: c.former_holders,
      chain: c.chain.map((n) => ({
        user: summary(n.user),
        delegatedById: n.delegated_by_id,
        status: (n.status === 'delegated' ? 'accepted' : n.status) as ChainNode['status'],
        viaGroupName: n.via_group_name ?? undefined,
        at: n.at,
      })),
      delegationCount: c.delegation_count,
      delegationLimit: c.delegation_limit,
      closed: c.closed,
    } satisfies TaskCircle;
  },

  // --- Grupuri (E3 endpoints) ---
  async listGroups() {
    invalidateCaches();
    return (await groups()).map(toGroup);
  },
  async listDirectory() {
    const list = await apiFetch<{ id: string; name: string; type: string; role: string; clearance: string; status: string }[]>('/users');
    return list.filter((u) => u.status === 'active').map(summary);
  },
  async createGroup(name, leaderId, memberIds) {
    const g = await apiFetch<GroupDto>('/groups', { method: 'POST', body: { name, leader_id: leaderId, member_ids: memberIds } });
    invalidateCaches();
    return toGroup(g);
  },
  async addGroupMember(groupId, userId) {
    const g = await apiFetch<GroupDto>(`/groups/${groupId}/members`, { method: 'POST', body: { user_id: userId } });
    invalidateCaches();
    return toGroup(g);
  },
  async removeGroupMember(groupId, userId) {
    await apiFetch<void>(`/groups/${groupId}/members/${userId}`, { method: 'DELETE' });
    invalidateCaches();
  },

  // --- Dispozitive (E1 endpoints) ---
  async listDevices() {
    const list = await apiFetch<DeviceDto[]>('/devices');
    return Promise.all(list.map(async (d) => toDevice(d, await userById(d.user_id))));
  },
  async revokeDevice(id) {
    const d = await apiFetch<DeviceDto>(`/devices/${id}/revoke`, { method: 'POST' });
    return toDevice(d, await userById(d.user_id));
  },

  // --- Delegare screen: the Dispatcher's ranking + delegation, on top of E4 (delegateTo wraps the key) ---
  async getDelegationCandidates(taskId) {
    const [r, task] = await Promise.all([
      apiFetch<RankingDto>(`/tasks/${taskId}/delegation-candidates`),
      apiFetch<TaskDto>(`/tasks/${taskId}`),
    ]);
    return {
      candidates: [r.best, ...r.alternatives].filter((c): c is CandidateDto => !!c).map(toCandidate),
      ineligible: r.ineligible.map((x) => ({ user: summary(x.user), reason: x.reason })),
      weights: { skills: r.weights.skills, load: r.weights.load, approval: r.weights.approval, hasKey: r.weights.has_key },
      delegationCount: task.delegation_count,
      delegationLimit: task.delegation_limit,
    };
  },
  async delegateTask(taskId, userId) {
    const task = await apiFetch<TaskDto>(`/tasks/${taskId}`);
    await delegateTo(task, userId);
    invalidateCaches();
    const who = await userById(userId);
    return { message: `Delegat lui ${who.name.split(' ')[0]} · ${task.delegation_count + 1}/${task.delegation_limit} delegări` };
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
  /** Server events (WS /ws) plus local ones raised by this client (auto-assignment notices). */
  subscribe(listener) {
    listeners.add(listener);
    const unsubscribeLive = subscribeLive(listener);
    return () => {
      listeners.delete(listener);
      unsubscribeLive();
    };
  },

  /** The Dispatcher's ranking for a would-be subtask of `category` (deterministic, best first). */
  async suggestAssignees(parentId, category) {
    const q = category && category !== '—' ? `?category=${encodeURIComponent(category)}` : '';
    const r = await apiFetch<RankingDto>(`/tasks/${parentId}/delegation-candidates${q}`);
    return [r.best, ...r.alternatives].filter((c): c is CandidateDto => !!c).map(toCandidate);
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
      await apiFetch(`/tasks/${parentId}/subtasks`, {
        method: 'POST',
        body: { ...payload, assignee_id: it.assigneeId, category: it.category && it.category !== '—' ? it.category : null },
      });
      created += 1;
    }
    invalidateCaches();
    return { created };
  },
};
