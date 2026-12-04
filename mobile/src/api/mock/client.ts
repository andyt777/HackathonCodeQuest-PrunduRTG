import type { ApiClient } from '../client';
import { ApiError } from '../errors';
import type { DispatchProposal } from '../types';
import { proposalInputs, tasks, users } from './data';
import { propose } from './dispatcher';

/** Simulated network latency, so loading states (skeletons) are exercised. */
const LATENCY_MS = 400;
const delay = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), LATENCY_MS));

/** The mock "signed-in" user. Ana (leader) is the main demo persona. */
export const MOCK_ME = users.ana;

/** In-memory proposal state, so approve/reject survive refetches during a demo session. */
let proposals: DispatchProposal[] = proposalInputs.map((p) => propose(p.id, p.task));

/** Dev helper: put every proposal back to pending (used by the empty state's reset button). */
export function resetMockProposals() {
  proposals = proposalInputs.map((p) => propose(p.id, p.task));
}

function setStatus(id: string, status: DispatchProposal['status']) {
  const p = proposals.find((x) => x.id === id);
  if (!p) throw new ApiError('Propunerea nu mai există.', 404);
  if (p.status !== 'pending') throw new ApiError('Propunerea a fost deja decisă.', 409);
  p.status = status;
}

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

  async listProposals() {
    return delay(structuredClone(proposals.filter((p) => p.status === 'pending')));
  },

  async approveProposal(id) {
    setStatus(id, 'approved');
    return delay(undefined);
  },

  async rejectProposal(id) {
    setStatus(id, 'rejected');
    return delay(undefined);
  },
};
