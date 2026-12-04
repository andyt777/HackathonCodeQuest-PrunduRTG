/**
 * API client facade. Screens only talk to `api`, never to fetch directly, so the
 * mock implementation can be swapped for the real HTTP client (E1+) in one place.
 */
import { mockClient } from './mock/client';
import type { DispatchProposal, TaskSummary } from './types';

export type TaskView = 'mine' | 'delegated' | 'group' | 'overdue';

export interface ApiClient {
  listTasks(view?: TaskView): Promise<TaskSummary[]>;
  getTask(id: string): Promise<TaskSummary>;
  /** Dispatcher proposals waiting for the leader (Aprobări). */
  listProposals(): Promise<DispatchProposal[]>;
  /** Approving a proposal = delegating the task to the proposed person (signed, biometric in E7). */
  approveProposal(id: string): Promise<void>;
  /** Rejecting sends the task back to the Dosar. */
  rejectProposal(id: string): Promise<void>;
}

export { ApiError } from './errors';

export const api: ApiClient = mockClient;
