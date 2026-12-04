/**
 * API client facade. Screens only talk to `api`, never to fetch directly, so the
 * mock implementation can be swapped for the real HTTP client (E1+) in one place.
 */
import { mockClient } from './mock/client';
import type {
  ActivityItem,
  DispatchProposal,
  FolderTask,
  HomeStats,
  NewTaskInput,
  ParentOption,
  TaskCircle,
  TaskSummary,
  TeamWeb,
  UserSummary,
} from './types';

export type TaskView = 'mine' | 'delegated' | 'group' | 'overdue';

export interface ApiClient {
  getMe(): Promise<UserSummary>;
  getHomeStats(): Promise<HomeStats>;
  /** Latest events in the viewer's group (Acasă). */
  listActivity(limit?: number): Promise<ActivityItem[]>;
  /** People and agents of the leader's group (for eligibility hints). */
  listTeam(): Promise<UserSummary[]>;
  listTasks(view?: TaskView): Promise<TaskSummary[]>;
  getTask(id: string): Promise<TaskSummary>;
  /** Dispatcher proposals waiting for the leader (Aprobări). */
  listProposals(): Promise<DispatchProposal[]>;
  /** Approving a proposal = delegating the task to the proposed person (signed, biometric in E7). */
  approveProposal(id: string): Promise<void>;
  /** Rejecting sends the task back to the Dosar. */
  rejectProposal(id: string): Promise<void>;
  /** The leader's Dosar: tasks created but not yet delegated. */
  listFolder(): Promise<FolderTask[]>;
  /** Open parent tasks a new subtask can belong to. */
  listParentOptions(): Promise<ParentOption[]>;
  /** Server rules (§7): subtask deadline ≤ parent, classification ≥ parent. Errors are in Romanian. */
  createFolderTask(input: NewTaskInput): Promise<FolderTask>;
  /** The team as a web: nodes on clearance rings, threads = delegations. */
  getTeamWeb(): Promise<TeamWeb>;
  /** Key holders and chain of one task (Pânza task selector). */
  getTaskCircle(taskId: string): Promise<TaskCircle>;
  /** Delegate a Dosar task straight to someone (dragged onto a node). Server rules apply (§7). */
  delegateFolderTask(taskId: string, userId: string): Promise<void>;
  /** Seal the letter: the Dispatcher proposes an assignee for each task (→ Aprobări). */
  sendToDispatcher(taskIds: string[]): Promise<{ proposals: number }>;
}

export { ApiError } from './errors';

export const api: ApiClient = mockClient;
