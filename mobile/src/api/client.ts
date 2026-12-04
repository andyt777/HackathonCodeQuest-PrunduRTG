/**
 * API client facade. Screens only talk to `api`, never to fetch directly, so the
 * mock implementation can be swapped for the real HTTP client (E1+) in one place.
 */
import { mockClient } from './mock/client';
import type { TaskSummary } from './types';

export type TaskView = 'mine' | 'delegated' | 'group' | 'overdue';

export interface ApiClient {
  listTasks(view?: TaskView): Promise<TaskSummary[]>;
  getTask(id: string): Promise<TaskSummary>;
}

/** Romanian error carrying the server's refusal reason (§7.6, §14.5). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const api: ApiClient = mockClient;
