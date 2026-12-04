import type { ApiClient } from '../client';
import { ApiError } from '../client';
import { tasks, users } from './data';

/** Simulated network latency, so loading states (skeletons) are exercised. */
const LATENCY_MS = 400;
const delay = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), LATENCY_MS));

/** The mock "signed-in" user. Ana (leader) is the main demo persona. */
export const MOCK_ME = users.ana;

export const mockClient: ApiClient = {
  async listTasks(view = 'mine') {
    const now = Date.now();
    const filtered = tasks.filter((t) => {
      switch (view) {
        case 'mine':
          return t.chain.some((n) => n.user.id === MOCK_ME.id);
        case 'delegated':
          return t.chain.some((n) => n.delegatedById === MOCK_ME.id);
        case 'group':
          return true;
        case 'overdue':
          return t.status !== 'finalizat' && new Date(t.deadline).getTime() < now;
      }
    });
    return delay(structuredClone(filtered));
  },

  async getTask(id) {
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('Taskul nu există sau nu ai acces la el.', 404);
    return delay(structuredClone(task));
  },
};
