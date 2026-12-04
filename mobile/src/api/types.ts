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
