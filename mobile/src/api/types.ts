/**
 * Client-side types mirroring the data model (spec §15) and API (§16).
 *
 * The server only ever sends encrypted fields (`encrypted_title`, …). The types
 * below describe what the UI works with AFTER local decryption (E2). Until E2,
 * the mock client returns already-"decrypted" synthetic data.
 */

export type UserType = 'human' | 'agent';
export type Role = 'manager' | 'leader' | 'member' | 'agent';
export type Classification = 'nesecret' | 'confidential' | 'secret';
export type Priority = 'scazuta' | 'normala' | 'ridicata' | 'urgenta';

export type TaskStatus =
  | 'nou'
  | 'acceptat'
  | 'in_lucru'
  | 'in_revizuire'
  | 'finalizat'
  | 'refuzat'
  | 'anulat';

export type AssignmentStatus = 'pending' | 'accepted' | 'refused' | 'withdrawn';

export type TaskSource = 'manual' | 'scrib' | 'spider' | 'template' | 'dispatcher';

export type UserSummary = {
  id: string;
  type: UserType;
  name: string;
  /** Two-letter initials shown in avatars (MG, AN, MI …). */
  initials: string;
  role: Role;
  clearance: Classification;
};

/** One node of the delegation chain (`GET /tasks/{id}/chain`). */
export type ChainNode = {
  user: UserSummary;
  /** null for the creator (root of the chain). */
  delegatedById: string | null;
  status: AssignmentStatus | 'creator';
  /** Group the task was delegated to, when the delegation targeted a group. */
  viaGroupName?: string;
  at: string; // ISO timestamp
};

export type TaskSummary = {
  id: string;
  parentId: string | null;
  groupId: string;
  groupName: string;
  creatorId: string;
  status: TaskStatus;
  priority: Priority;
  classification: Classification;
  deadline: string; // ISO
  /** Decrypted locally from `encrypted_title`. */
  title: string;
  delegationCount: number;
  /** Server rule (§7): max 3 delegations per task. */
  delegationLimit: number;
  /** Number of people/agents holding an envelope for the current key_version. */
  circleSize: number;
  keyVersion: number;
  chain: ChainNode[];
  subtasks: { total: number; done: number };
  source: TaskSource;
  isSynthetic: boolean;
};

/** Weights of the Dispatcher score (spec §7), shown in the UI. */
export type DispatchWeights = { skills: number; load: number; approval: number; hasKey: number };

/** One eligible candidate from `GET /tasks/{id}/delegation-candidates`. */
export type DispatchCandidate = {
  user: UserSummary;
  /** 0..1, deterministic: same data → same score. */
  score: number;
  skillMatch: number;
  /** Normalised load, 0 = free, 1 = most loaded in the team. */
  load: number;
  activeTasks: number;
  approvalRate: number;
  alreadyHasKey: boolean;
  /** How much the circle of key holders grows if this person gets the task. */
  circleDelta: 0 | 1;
  /** e.g. ["Contracte 2", "Litigii 1"] */
  skills: string[];
  /** Romanian explanation, e.g. "Mihai: Contracte nivel 2, are deja cheia (cerc +0), 4 taskuri active". */
  explanation: string;
};

/** Filtered out before scoring, with the reason shown greyed out in the UI. */
export type IneligibleCandidate = { user: UserSummary; reason: string };

export type ProposalStatus = 'pending' | 'approved' | 'rejected';

/** A Dispatcher recommendation waiting for the leader's decision (Aprobări). */
export type DispatchProposal = {
  id: string;
  task: Pick<
    TaskSummary,
    'id' | 'title' | 'priority' | 'classification' | 'deadline' | 'delegationCount' | 'delegationLimit'
  > & { category: string; estimateHours: number };
  best: DispatchCandidate;
  alternatives: DispatchCandidate[];
  ineligible: IneligibleCandidate[];
  weights: DispatchWeights;
  status: ProposalStatus;
};

/** Skill catalogue defined by the manager (spec §7, demo values). */
export const SKILL_CATALOG = [
  'Contracte',
  'Litigii',
  'Achiziții',
  'Analiză financiară',
  'Redactare',
  'Baze de date',
  'Securitate IT',
] as const;

/** A task in the leader's Dosar: created but not yet delegated. Title/description are E2E-encrypted (E2). */
export type FolderTask = {
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  category: string;
  classification: Classification;
  priority: Priority;
  deadline: string; // ISO
  estimateHours: number;
  /** Came back from Aprobări after the leader rejected the Dispatcher's proposal. */
  returned: boolean;
};

export type NewTaskInput = Omit<FolderTask, 'id' | 'returned' | 'estimateHours'>;

/** Parent tasks a new task can be attached to (subtask), with the limits it must respect. */
export type ParentOption = Pick<TaskSummary, 'id' | 'title' | 'deadline' | 'classification'>;

export type HomeStats = {
  /** Tasks waiting in the Dosar. */
  inFolder: number;
  /** Dispatcher proposals waiting for a decision. */
  toApprove: number;
  /** Delegations approved in this session. */
  delegated: number;
};

/** A person or agent on the team web (Pânza). Ring = clearance. */
export type WebNode = {
  user: UserSummary;
  /** Normalised load, 0 = free, 1 = most loaded. */
  load: number;
  activeTasks: number;
  approvalRate: number;
  skills: string[];
  /** First 6 bytes of SHA-256 over the public key, shown as "7F3A · 91C2 · E0B4" (§5). */
  fingerprint: string;
  /** The viewer compared fingerprints with this colleague (key pinning, §5). */
  verified: boolean;
};

/** A thread of the web: delegations from one person to another, across all tasks. */
export type WebEdge = { from: string; to: string; count: number };

export type TeamWeb = { nodes: WebNode[]; edges: WebEdge[] };

/** Who holds a task's key now, and who lost it when the circle closed (§5 "închiderea cercului"). */
export type TaskCircle = {
  taskId: string;
  classification: Classification;
  keyVersion: number;
  keyHolders: string[];
  /** Intermediaries and agents cut off at the last rekey. */
  formerHolders: string[];
  chain: ChainNode[];
  delegationCount: number;
  delegationLimit: number;
  closed: boolean;
};

/** One line of "Activitate recentă" (from the audit trail; texts never contain encrypted content in clear). */
export type ActivityItem = { id: string; actor: UserSummary; text: string; at: string };

/** Actions the server allows the viewer on a task (authorize() decides, the UI only shows them). */
export type TaskAction = 'accept' | 'refuse' | 'submit' | 'approve' | 'reject' | 'delegate' | 'split';

/** What the server stores for the encrypted fields (§5). Until E2 this is a visual simulation. */
export type SealedFields = {
  algorithm: string;
  keyVersion: number;
  nonce: string;
  title: string;
  description: string;
  simulated: boolean;
};

export type TaskDetail = {
  task: TaskSummary;
  /** Decrypted locally with the task key. */
  description: string;
  /** Handoff note written by the delegator, per delegate user id (encrypted with the task key). */
  handoffNotes: Record<string, string>;
  subtasks: TaskSummary[];
  circle: TaskCircle;
  sealed: SealedFields;
  actions: TaskAction[];
};

export type TaskActionResult = { message: string; parentClosed?: { id: string; title: string } };

/** Notification types delivered over WS /ws and stored in `notifications` (spec §8, §16). */
export type NotificationType =
  | 'task.assigned'
  | 'task.accepted'
  | 'task.refused'
  | 'task.submitted'
  | 'task.approved'
  | 'task.completed'
  | 'task.parent_completed'
  | 'task.deadline_warning'
  | 'device.revoked'
  | 'sentinel.alert';

/**
 * A notification. `body` is generic and never contains task content in clear; the task title
 * is decrypted locally from `taskId`. `receipts` (only for the person who delegated) shows who
 * of the other recipients has seen it (read confirmation, §8).
 */
export type AppNotification = {
  id: string;
  eventId: string;
  type: NotificationType;
  taskId: string | null;
  actor: UserSummary | null;
  body: string;
  createdAt: string;
  readAt: string | null;
  /** Completion notifications carry the server-verified Ed25519 signature ("sigiliu verificat"). */
  sealVerified: boolean;
  receipts?: { user: UserSummary; readAt: string | null }[];
};

/** Server → client push events (WebSocket in E5; an in-memory bus in the mock). */
export type AppEvent = { type: 'notification.new'; notification: AppNotification };

/** One row of "Împărțire în subtaskuri" (§14.4): the leader splits a task and delegates every part. */
export type SplitItem = { title: string; category: string; deadline: string; assigneeId: string };

// --- Ședințe (Scrib, spec §11) -------------------------------------------------------------

export type MeetingPerson = { id: string; name: string; type: UserType };

export type MeetingSummary = {
  id: string;
  title: string;
  status: string;
  organizer: MeetingPerson;
  isOrganizer: boolean;
  participants: MeetingPerson[];
  chunkCount: number;
  recordedMs: number;
  suggestions: { pending: number; approved: number; rejected: number };
  /** The AI answer came from the demo cache (API unavailable): the UI says so. */
  aiFromCache: boolean;
  createdAt: string;
  endedAt: string | null;
};

export type TranscriptLine = { seq: number; startMs: number; text: string; fromCache: boolean };

export type MeetingDetail = MeetingSummary & { transcript: TranscriptLine[]; summary: string | null; decisions: string[] };

/** Result of uploading one ~30 s audio chunk: its transcript arrives in the same answer. */
export type ChunkResult = { seq: number; durationMs: number; chunkCount: number; recordedMs: number; text: string; fromCache: boolean };

export type MeetingSuggestion = {
  id: string;
  position: number;
  status: 'pending' | 'approved' | 'rejected';
  title: string;
  description: string;
  /** Name as heard in the meeting; `assignee` when it matched a participant. */
  responsible: string | null;
  assignee: MeetingPerson | null;
  deadline: string | null; // YYYY-MM-DD
  minute: number | null;
  quote: string;
  /** The quote was found in the transcript. */
  quoteVerified: boolean;
  taskId: string | null;
};

/** Where an approved suggestion goes: a subtask of a chosen task (delegated now) or the Dosar. */
export type SuggestionTarget = { kind: 'subtask'; parentId: string } | { kind: 'folder' };

export type SuggestionApproval = {
  title: string;
  description: string;
  assigneeId: string | null;
  deadline: string | null;
  target: SuggestionTarget;
};

/** `GET /tasks/{id}/delegation-candidates` (spec §7): the Dispatcher's ranking + who is filtered out and why. */
export type DelegationOptions = {
  candidates: DispatchCandidate[];
  ineligible: IneligibleCandidate[];
  weights: DispatchWeights;
  delegationCount: number;
  delegationLimit: number;
};

/** A signed-in phone (§10 Dispozitive). Revoking one wipes its keys at its next request. */
export type DeviceInfo = {
  id: string;
  user: UserSummary;
  name: string;
  model: string;
  status: 'active' | 'revoked';
  lastSeen: string;
  isCurrent: boolean;
};

/** A team (§6): one leader, members and AI agents. Membership decides who a leader can delegate to. */
export type GroupInfo = {
  id: string;
  name: string;
  leaderId: string;
  members: { user: UserSummary; inGroup: 'leader' | 'member' }[];
};
