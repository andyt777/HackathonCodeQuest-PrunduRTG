import type { ApiClient } from '../client';
import { ApiError } from '../errors';
import type {
  ActivityItem,
  DeviceInfo,
  GroupInfo,
  DispatchProposal,
  FolderTask,
  TaskAction,
  TaskCircle,
  TaskSummary,
  UserSummary,
  WebEdge,
  WebNode,
} from '../types';
import { folderSeed, proposalInputs, taskContent, tasks, users } from './data';
import { profileOf, propose, rankAll, rankCandidates, teamMembers, WEIGHTS } from './dispatcher';
import {
  bindCurrentUser,
  delegatorOf,
  listFor,
  markRead,
  notify,
  notifyCompleted,
  notifyParentClosed,
  seedNotifications,
  subscribe,
} from './notifications';

/** Simulated network latency, so loading states (skeletons) are exercised. */
const LATENCY_MS = 400;
const delay = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), LATENCY_MS));

/** Demo personas: who the mock "signed-in" user is. Ana (leader) is the main one. */
export const DEMO_PERSONAS = [users.ana, users.mihai, users.maria] as const;
let current: UserSummary = users.ana;
const currentUser = () => current;
bindCurrentUser(() => current.id);
seedNotifications();

/** Switch the demo persona (welcome screen / settings). The caller clears the query cache. */
export function setMockPersona(userId: string) {
  current = DEMO_PERSONAS.find((u) => u.id === userId) ?? users.ana;
}

/** In-memory state, so decisions survive refetches during a demo session. */
let proposals: DispatchProposal[] = proposalInputs.map((p) => propose(p.id, p.task));
let folder: FolderTask[] = structuredClone(folderSeed);
let seq = 100;

/** Dev helper: back to the seeded demo state (used by the empty state's reset button). */
export function resetMockProposals() {
  proposals = proposalInputs.map((p) => propose(p.id, p.task));
  folder = structuredClone(folderSeed);
  sessionEdges = [];
  seedNotifications();
}

/** Delegations made in this session from the Pânza (drag a task onto a node). */
let sessionEdges: WebEdge[] = [];

const DAY = 24 * 3_600_000;

/** Deterministic fake key fingerprint (E2 computes the real one from the public key). */
function fingerprint(id: string) {
  let h = 2166136261;
  const out: string[] = [];
  for (let k = 0; k < 3; k++) {
    for (const c of id + k) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    out.push(((h >>> 0) & 0xffff).toString(16).toUpperCase().padStart(4, '0'));
  }
  return out.join(' · ');
}
const parentOf = (id: string | null) => (id ? tasks.find((t) => t.id === id) : undefined);
const LEVEL = { nesecret: 0, confidential: 1, secret: 2 } as const;

function setStatus(id: string, status: DispatchProposal['status']) {
  const p = proposals.find((x) => x.id === id);
  if (!p) throw new ApiError('Propunerea nu mai există.', 404);
  if (p.status !== 'pending') throw new ApiError('Propunerea a fost deja decisă.', 409);
  p.status = status;
}

/** Subtask progress and circle size are always computed, never stored. */
function withSubtasks(t: TaskSummary): TaskSummary {
  const subs = tasks.filter((x) => x.parentId === t.id);
  return {
    ...t,
    circleSize: circleOf(t).keyHolders.length,
    subtasks: { total: subs.length, done: subs.filter((x) => x.status === 'finalizat').length },
  };
}

function circleOf(t: TaskSummary): TaskCircle {
  const active = t.chain.filter((n) => n.status !== 'refused' && n.status !== 'withdrawn');
  const closed = t.status === 'finalizat';
  let keyHolders = active.map((n) => n.user.id);
  let formerHolders: string[] = [];
  if (closed) {
    // Rekey on completion: only the creator, the group leader and the final executors keep access.
    const delegators = new Set(active.map((n) => n.delegatedById));
    const finals = active.filter((n) => n.delegatedById && !delegators.has(n.user.id)).map((n) => n.user.id);
    const keep = new Set([t.creatorId, users.ana.id, ...finals]);
    formerHolders = keyHolders.filter((id) => !keep.has(id));
    keyHolders = keyHolders.filter((id) => keep.has(id));
  }
  return {
    taskId: t.id,
    classification: t.classification,
    keyVersion: t.keyVersion,
    keyHolders,
    formerHolders,
    chain: t.chain,
    delegationCount: t.delegationCount,
    delegationLimit: t.delegationLimit,
    closed,
  };
}

/** The server-side authorize(): which actions the current user may take on this task. */
function allowedActions(t: TaskSummary): TaskAction[] {
  const me = currentUser();
  const mine = [...t.chain].reverse().find((n) => n.user.id === me.id);
  const live = t.chain.filter((n) => n.status !== 'refused' && n.status !== 'withdrawn');
  const delegatedOn = live.some((n) => n.delegatedById === me.id);
  const done = t.status === 'finalizat' || t.status === 'anulat';
  const out: TaskAction[] = [];
  if (mine?.status === 'pending') out.push('accept', 'refuse');
  // A task with subtasks closes by itself when they are all done: it is never submitted by hand.
  const hasSubtasks = tasks.some((x) => x.parentId === t.id);
  if (
    mine?.status === 'accepted' &&
    !delegatedOn &&
    !hasSubtasks &&
    (t.status === 'acceptat' || t.status === 'in_lucru' || t.status === 'nou')
  ) {
    out.push('submit');
  }
  if (t.status === 'in_revizuire' && (delegatedOn || me.role === 'leader' || t.creatorId === me.id)) {
    out.push('approve', 'reject');
  }
  const holds = live.some((n) => n.user.id === me.id && (n.status === 'accepted' || n.status === 'creator'));
  // No delegating while the result waits for approval.
  if (!done && t.status !== 'in_revizuire' && holds && t.delegationCount < t.delegationLimit) out.push('delegate');
  if (!done && me.role === 'leader' && t.parentId === null && holds) out.push('split');
  return out;
}

/** Fake, deterministic "ciphertext" for the server view (E2 replaces it with real AES-256-GCM). */
function seal(text: string, salt: string, extra = 16) {
  let h = 2166136261;
  for (const c of salt) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const bytes: number[] = [];
  for (let i = 0; i < text.length + extra; i++) {
    h = Math.imul(h ^ (text.charCodeAt(i % Math.max(text.length, 1)) + i), 16777619);
    bytes.push((h >>> 8) & 0xff);
  }
  const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += b64[(n >> 18) & 63] + b64[(n >> 12) & 63] + b64[(n >> 6) & 63] + b64[n & 63];
  }
  return out;
}

/** Ședințele trec prin Scrib, pe server: datele de test nu au transcriere. */
const meetingsNeedServer = () =>
  Promise.reject(new ApiError('Ședințele merg doar cu serverul real (pornește aplicația fără modul demo).', 501));

/** Synthetic teams for the Grupuri screen. */
let groups: GroupInfo[] = [
  {
    id: 'g-juridic',
    name: 'Juridic',
    leaderId: users.ana.id,
    members: [
      { user: users.ana, inGroup: 'leader' },
      { user: users.mihai, inGroup: 'member' },
      { user: users.ioana, inGroup: 'member' },
      { user: users.redactor, inGroup: 'member' },
    ],
  },
];

const mustManageGroup = (g: GroupInfo) => {
  const me = currentUser();
  if (me.role !== 'manager' && me.id !== g.leaderId) throw new ApiError('Doar managerul sau liderul grupului.', 403);
};

/** Synthetic phones for the Dispozitive screen. */
let devices: DeviceInfo[] = [
  { id: 'd-ana', user: users.ana, name: 'Telefonul Anei', model: 'Pixel 8', status: 'active', lastSeen: new Date().toISOString(), isCurrent: true },
  { id: 'd-mihai', user: users.mihai, name: 'Telefonul lui Mihai', model: 'iPhone 15', status: 'active', lastSeen: new Date(Date.now() - 6 * 60_000).toISOString(), isCurrent: false },
  { id: 'd-ioana', user: users.ioana, name: 'Telefonul Ioanei', model: 'Galaxy S24', status: 'active', lastSeen: new Date(Date.now() - 3 * 3_600_000).toISOString(), isCurrent: false },
  { id: 'd-radu-old', user: users.radu, name: 'Telefon vechi', model: 'Galaxy A52', status: 'revoked', lastSeen: new Date(Date.now() - 9 * 86_400_000).toISOString(), isCurrent: false },
];

export const mockClient: ApiClient = {
  async listGroups() {
    const me = currentUser();
    return delay(structuredClone(me.role === 'manager' ? groups : groups.filter((g) => g.members.some((m) => m.user.id === me.id))));
  },
  async listDirectory() {
    return delay(Object.values(users));
  },
  async createGroup(name, leaderId, memberIds) {
    if (currentUser().role !== 'manager') throw new ApiError('Doar managerul creează grupuri.', 403);
    if (groups.some((g) => g.name.toLowerCase() === name.trim().toLowerCase())) throw new ApiError('Există deja un grup cu acest nume.', 409);
    const all = Object.values(users) as UserSummary[];
    const leader = all.find((u) => u.id === leaderId);
    if (!leader || leader.type !== 'human') throw new ApiError('Liderul trebuie să fie un utilizator uman activ.', 422);
    const g: GroupInfo = {
      id: `g-${Date.now()}`,
      name: name.trim(),
      leaderId,
      members: [
        { user: leader, inGroup: 'leader' },
        ...all.filter((u) => memberIds.includes(u.id) && u.id !== leaderId).map((user) => ({ user, inGroup: 'member' as const })),
      ],
    };
    groups = [...groups, g];
    return delay(structuredClone(g));
  },
  async addGroupMember(groupId, userId) {
    const g = groups.find((x) => x.id === groupId);
    if (!g) throw new ApiError('Grupul nu există.', 404);
    mustManageGroup(g);
    if (g.members.some((m) => m.user.id === userId)) throw new ApiError('Utilizatorul este deja membru al grupului.', 409);
    const user = (Object.values(users) as UserSummary[]).find((u) => u.id === userId);
    if (!user) throw new ApiError('Utilizatorul nu există.', 422);
    if (currentUser().role !== 'manager' && !['member', 'agent'].includes(user.role))
      throw new ApiError('Liderul poate adăuga doar membri sau agenți.', 403);
    g.members.push({ user, inGroup: 'member' });
    return delay(structuredClone(g));
  },
  async removeGroupMember(groupId, userId) {
    const g = groups.find((x) => x.id === groupId);
    if (!g) throw new ApiError('Grupul nu există.', 404);
    mustManageGroup(g);
    if (userId === g.leaderId) throw new ApiError('Liderul nu poate fi scos din propriul grup.', 422);
    g.members = g.members.filter((m) => m.user.id !== userId);
    return delay(undefined);
  },
  async listDevices() {
    return delay(structuredClone(devices));
  },
  async revokeDevice(id) {
    const d = devices.find((x) => x.id === id);
    if (!d) throw new ApiError('Dispozitivul nu există.', 404);
    if (d.isCurrent) throw new ApiError('Nu îți poți revoca dispozitivul curent; folosește Deconectare.', 409);
    devices = devices.map((x) => (x.id === id ? { ...x, status: 'revoked' } : x));
    return delay(structuredClone(devices.find((x) => x.id === id)!));
  },

  listMeetings: async () => [],
  getMeeting: meetingsNeedServer,
  createMeeting: meetingsNeedServer,
  uploadMeetingChunk: meetingsNeedServer,
  endMeeting: meetingsNeedServer,
  listMeetingSuggestions: async () => [],
  approveMeetingSuggestion: meetingsNeedServer,
  rejectMeetingSuggestion: meetingsNeedServer,

  async getMe() {
    return delay(currentUser());
  },

  async listTeam() {
    return delay(teamMembers());
  },

  async suggestAssignees(parentId, category) {
    const parent = tasks.find((x) => x.id === parentId);
    if (!parent) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    const holders = circleOf(parent).keyHolders;
    const ranked = rankCandidates({
      id: 'preview',
      title: '',
      category,
      estimateHours: 3,
      priority: parent.priority,
      classification: parent.classification,
      deadline: parent.deadline,
      delegationCount: 0,
      delegationLimit: 3,
      keyHolders: holders,
      alreadyAssigned: [currentUser().id],
    });
    return delay([ranked.best, ...ranked.alternatives].filter(Boolean));
  },

  async splitTask(parentId, items) {
    const parent = tasks.find((x) => x.id === parentId);
    if (!parent) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    if (parent.status === 'finalizat') throw new ApiError('Taskul e deja finalizat.', 409);
    if (!items.length) throw new ApiError('Adaugă cel puțin un subtask.', 422);
    const me = currentUser();
    const team = [...teamMembers(), users.maria];
    for (const it of items) {
      if (!it.title.trim()) throw new ApiError('Fiecare subtask are nevoie de un titlu.', 422);
      if (new Date(it.deadline) > new Date(parent.deadline)) {
        throw new ApiError('Termenul subtaskului nu poate depăși termenul taskului părinte.', 422);
      }
      const who = team.find((u) => u.id === it.assigneeId);
      if (!who) throw new ApiError('Responsabilul nu face parte din grup.', 404);
      if (LEVEL[who.clearance] < LEVEL[parent.classification]) {
        throw new ApiError(`${who.name.split(' ')[0]} nu are clearance pentru acest task.`, 403);
      }
    }
    const now = new Date().toISOString();
    for (const it of items) {
      const who = team.find((u) => u.id === it.assigneeId)!;
      const id = `t-s${seq++}`;
      tasks.push({
        id,
        parentId,
        groupId: parent.groupId,
        groupName: parent.groupName,
        creatorId: me.id,
        status: 'nou',
        priority: parent.priority,
        classification: parent.classification,
        deadline: it.deadline,
        title: it.title.trim(),
        delegationCount: 1,
        delegationLimit: 3,
        circleSize: 2,
        keyVersion: 1,
        chain: [
          { user: me, delegatedById: null, status: 'creator', at: now },
          { user: who, delegatedById: me.id, status: who.type === 'agent' ? 'accepted' : 'pending', at: now },
        ],
        subtasks: { total: 0, done: 0 },
        source: 'manual',
        isSynthetic: true,
      });
      notify({ type: 'task.assigned', taskId: id, actor: me }, [
        { user: who, body: `Ai primit un task nou de la ${me.name.split(' ')[0]}` },
      ]);
    }
    return delay({ created: items.length });
  },

  async getDelegationCandidates(taskId) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    const { eligible, ineligible } = rankAll({
      id: t.id,
      title: t.title,
      category: 'Contracte',
      estimateHours: 3,
      priority: t.priority,
      classification: t.classification,
      deadline: t.deadline,
      delegationCount: t.delegationCount,
      delegationLimit: t.delegationLimit,
      keyHolders: circleOf(t).keyHolders,
      // Rule 2: nobody who already appears in the chain can receive it again.
      alreadyAssigned: t.chain.map((n) => n.user.id),
    });
    return delay({
      candidates: eligible.slice(0, 5),
      ineligible,
      weights: WEIGHTS,
      delegationCount: t.delegationCount,
      delegationLimit: t.delegationLimit,
    });
  },

  async delegateTask(taskId, userId, note) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    const me = currentUser();
    const who = [...teamMembers(), users.maria, users.ana].find((u) => u.id === userId);
    if (!who) throw new ApiError('Persoana nu face parte din grup.', 404);
    // The three rules of §7, checked like the server does, with the exact Romanian messages.
    if (t.delegationCount >= t.delegationLimit) {
      throw new ApiError(`Taskul a fost deja delegat de ${t.delegationLimit} ori, limita maximă.`, 409);
    }
    if (t.chain.some((n) => n.user.id === userId)) throw new ApiError('Nu poți delega cuiva care a primit deja taskul.', 409);
    if (LEVEL[who.clearance] < LEVEL[t.classification]) {
      throw new ApiError(`${who.name.split(' ')[0]} nu are clearance pentru un task ${t.classification === 'secret' ? 'secret' : 'confidențial'}.`, 403);
    }
    t.chain.push({ user: who, delegatedById: me.id, status: who.type === 'agent' ? 'accepted' : 'pending', at: new Date().toISOString() });
    t.delegationCount += 1;
    if (note.trim()) (taskContent[t.id] ??= { description: '', notes: {} }).notes[who.id] = note.trim();
    notify({ type: 'task.assigned', taskId: t.id, actor: me }, [
      { user: who, body: `Ai primit un task nou de la ${me.name.split(' ')[0]}` },
    ]);
    return delay({ message: `Delegat lui ${who.name.split(' ')[0]} · ${t.delegationCount}/${t.delegationLimit} delegări` });
  },

  async listNotifications() {
    return delay(listFor(currentUser().id));
  },

  async markNotificationRead(id) {
    markRead(currentUser().id, id);
    return delay(undefined);
  },

  async markAllNotificationsRead() {
    markRead(currentUser().id);
    return delay(undefined);
  },

  subscribe(listener) {
    return subscribe(listener);
  },

  async listActivity(limit = 3) {
    const items: ActivityItem[] = [];
    const first = (name: string) => name.split(' ')[0];
    for (const t of tasks) {
      for (const n of t.chain) {
        if (!n.delegatedById) continue;
        const by = t.chain.find((x) => x.user.id === n.delegatedById)?.user;
        if (!by) continue;
        items.push({
          id: `${t.id}-${n.user.id}`,
          actor: n.status === 'accepted' ? n.user : by,
          text:
            n.status === 'accepted'
              ? `a acceptat „${t.title}”`
              : `a delegat „${t.title}” lui ${first(n.user.name)}`,
          at: n.at,
        });
      }
    }
    for (const p of proposals.filter((x) => x.status === 'approved')) {
      items.push({
        id: `ap-${p.id}`,
        actor: p.best.user,
        text: `a primit „${p.task.title}”`,
        at: new Date().toISOString(),
      });
    }
    items.sort((a, b) => b.at.localeCompare(a.at));
    return delay(items.slice(0, limit));
  },

  async getHomeStats() {
    return delay({
      inFolder: folder.length,
      toApprove: proposals.filter((p) => p.status === 'pending').length,
      delegated: proposals.filter((p) => p.status === 'approved').length,
    });
  },

  async getTeamWeb() {
    const people = [users.maria, users.ana, ...teamMembers()];
    const nodes: WebNode[] = people.map((user) => {
      const p = profileOf(user.id);
      const extra = sessionEdges.filter((e) => e.to === user.id).length;
      return {
        user,
        load: Math.min(1, (p?.load ?? 0.5) + extra * 0.15),
        activeTasks: (p?.activeTasks ?? 2) + extra,
        approvalRate: p?.approvalRate ?? 0.95,
        skills: p?.skills ?? (user.role === 'manager' ? ['Management'] : ['Contracte 3', 'Litigii 2']),
        fingerprint: fingerprint(user.id),
        verified: user.id === users.mihai.id || user.type === 'agent',
      };
    });
    const counts = new Map<string, number>();
    for (const t of tasks) {
      for (const n of t.chain) {
        if (!n.delegatedById || n.status === 'withdrawn') continue;
        const k = `${n.delegatedById}>${n.user.id}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    for (const e of sessionEdges) counts.set(`${e.from}>${e.to}`, (counts.get(`${e.from}>${e.to}`) ?? 0) + e.count);
    const edges = [...counts].map(([k, count]) => {
      const [from, to] = k.split('>');
      return { from, to, count };
    });
    return delay({ nodes, edges });
  },

  async getTaskCircle(taskId) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    return delay(structuredClone(circleOf(t)));
  },

  async getTaskDetail(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    const content = taskContent[id] ?? { description: '', notes: {} };
    return delay(
      structuredClone({
        task: withSubtasks(t),
        description: content.description,
        handoffNotes: content.notes,
        subtasks: tasks.filter((x) => x.parentId === id).map(withSubtasks),
        circle: circleOf(t),
        sealed: {
          algorithm: 'AES-256-GCM · chei P-256 + ML-KEM-768',
          keyVersion: t.keyVersion,
          nonce: seal(id, 'nonce' + t.keyVersion, 12 - id.length).slice(0, 16),
          title: seal(t.title, id + t.keyVersion),
          description: seal(content.description, id + 'd' + t.keyVersion),
          simulated: true,
        },
        actions: allowedActions(t),
      }),
    );
  },

  async performTaskAction(id, action, reason) {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    if (!allowedActions(t).includes(action)) throw new ApiError('Nu ai dreptul la această acțiune acum.', 403);
    const me = currentUser();
    const mine = [...t.chain].reverse().find((n) => n.user.id === me.id);
    switch (action) {
      case 'accept': {
        mine!.status = 'accepted';
        if (t.status === 'nou') t.status = 'acceptat';
        const by = delegatorOf(t, me.id);
        if (by) notify({ type: 'task.accepted', taskId: t.id, actor: me }, [{ user: by, body: `${me.name.split(' ')[0]} a acceptat taskul delegat de tine` }]);
        return delay({ message: 'Ai acceptat taskul · ai primit cheia' });
      }
      case 'refuse':
        if (!reason?.trim()) throw new ApiError('Refuzul cere un motiv.', 422);
        mine!.status = 'refused';
        {
          const by = delegatorOf(t, me.id);
          if (by) {
            notify({ type: 'task.refused', taskId: t.id, actor: me }, [
              { user: by, body: `${me.name.split(' ')[0]} a refuzat taskul delegat de tine · vezi motivul` },
            ]);
          }
        }
        return delay({ message: 'Ai refuzat taskul · s-a întors la cel care l-a delegat' });
      case 'submit': {
        t.status = 'in_revizuire';
        const by = delegatorOf(t, me.id);
        notify({ type: 'task.submitted', taskId: t.id, actor: me }, [
          ...(by ? [{ user: by, body: `${me.name.split(' ')[0]} a trimis rezultatul la revizuire` }] : []),
          { user: users.ana, body: `${me.name.split(' ')[0]} a trimis un rezultat de aprobat` },
        ]);
        return delay({ message: 'Trimis la revizuire' });
      }
      case 'reject':
        t.status = 'in_lucru';
        return delay({ message: 'Respins · taskul s-a întors în lucru' });
      case 'approve': {
        t.status = 'finalizat';
        t.keyVersion += 1; // închiderea cercului: cheie nouă doar pentru cine mai are nevoie
        notifyCompleted(t, me);
        const parent = tasks.find((x) => x.id === t.parentId);
        if (parent && tasks.filter((x) => x.parentId === parent.id).every((x) => x.status === 'finalizat')) {
          parent.status = 'finalizat';
          parent.keyVersion += 1;
          notifyParentClosed(parent);
          return delay({ message: 'Aprobat · cercul s-a închis', parentClosed: { id: parent.id, title: parent.title } });
        }
        return delay({ message: 'Aprobat · cercul s-a închis' });
      }
    }
  },

  async delegateFolderTask(taskId, userId) {
    const task = folder.find((t) => t.id === taskId);
    if (!task) throw new ApiError('Taskul nu mai e în dosar.', 404);
    const user = [...teamMembers(), users.maria].find((u) => u.id === userId);
    if (!user) throw new ApiError('Persoana nu face parte din grup.', 404);
    if (LEVEL[user.clearance] < LEVEL[task.classification]) {
      throw new ApiError(`${user.name.split(' ')[0]} nu are clearance pentru un task ${task.classification === 'secret' ? 'secret' : 'confidențial'}.`, 403);
    }
    folder = folder.filter((t) => t.id !== taskId);
    sessionEdges = [...sessionEdges, { from: currentUser().id, to: userId, count: 1 }];
    notify({ type: 'task.assigned', taskId, actor: currentUser() }, [
      { user, body: `Ai primit un task nou de la ${currentUser().name.split(' ')[0]}` },
    ]);
    return delay(undefined);
  },

  async listFolder() {
    return delay(structuredClone(folder));
  },

  async listParentOptions() {
    const open = tasks.filter((t) => t.parentId === null && t.status !== 'finalizat' && t.status !== 'anulat');
    return delay(open.map(({ id, title, deadline, classification }) => ({ id, title, deadline, classification })));
  },

  async createFolderTask(input) {
    const title = input.title.trim();
    if (!title) throw new ApiError('Scrie un titlu pentru task.', 422);
    const parent = parentOf(input.parentId);
    if (parent && new Date(input.deadline) > new Date(parent.deadline)) {
      throw new ApiError('Termenul subtaskului nu poate depăși termenul taskului părinte.', 422);
    }
    if (parent && LEVEL[input.classification] < LEVEL[parent.classification]) {
      throw new ApiError('Un subtask nu poate avea clasificare mai mică decât taskul părinte.', 422);
    }
    const days = Math.max(1, Math.round((new Date(input.deadline).getTime() - Date.now()) / DAY));
    const task: FolderTask = { ...input, title, id: `t-n${seq++}`, returned: false, estimateHours: Math.min(8, days + 1) };
    folder = [task, ...folder];
    return delay(structuredClone(task));
  },

  async sendToDispatcher(taskIds) {
    const batch = folder.filter((t) => taskIds.includes(t.id));
    if (!batch.length) throw new ApiError('Pune întâi un task în plic.', 422);
    folder = folder.filter((t) => !taskIds.includes(t.id));
    const fresh = batch.map((t) =>
      propose(`p-${seq++}`, {
        id: t.id,
        title: t.title,
        category: t.category,
        estimateHours: t.estimateHours,
        priority: t.priority,
        classification: t.classification,
        deadline: t.deadline,
        delegationCount: 0,
        delegationLimit: 3,
        keyHolders: [currentUser().id],
        alreadyAssigned: [currentUser().id],
      }),
    );
    // Fresh proposals go on top of the deck: the leader sees what they just sent.
    proposals = [...fresh, ...proposals];
    return delay({ proposals: fresh.length });
  },

  async listTasks(view = 'mine') {
    const now = Date.now();
    const filtered = tasks.filter((t) => {
      switch (view) {
        case 'mine':
          return t.chain.some((n) => n.user.id === currentUser().id);
        case 'delegated':
          return t.chain.some((n) => n.delegatedById === currentUser().id);
        case 'group':
          return true;
        case 'overdue':
          return t.status !== 'finalizat' && new Date(t.deadline).getTime() < now;
      }
    });
    return delay(structuredClone(filtered.map(withSubtasks)));
  },

  async getTask(id) {
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    return delay(structuredClone(withSubtasks(task)));
  },

  async listProposals() {
    return delay(structuredClone(proposals.filter((p) => p.status === 'pending')));
  },

  async approveProposal(id) {
    setStatus(id, 'approved');
    {
      const p = proposals.find((x) => x.id === id)!;
      notify({ type: 'task.assigned', taskId: p.task.id, actor: currentUser() }, [
        { user: p.best.user, body: `Ai primit un task nou de la ${currentUser().name.split(' ')[0]}` },
      ]);
    }
    return delay(undefined);
  },

  async rejectProposal(id) {
    setStatus(id, 'rejected');
    // The task goes back into the Dosar, marked as returned.
    const { task } = proposals.find((p) => p.id === id)!;
    if (!folder.some((t) => t.id === task.id)) {
      folder = [
        {
          id: task.id,
          parentId: null,
          title: task.title,
          description: '',
          category: task.category,
          classification: task.classification,
          priority: task.priority,
          deadline: task.deadline,
          estimateHours: task.estimateHours,
          returned: true,
        },
        ...folder,
      ];
    }
    return delay(undefined);
  },
};
