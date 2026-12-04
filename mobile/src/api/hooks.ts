import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, type TaskView } from './client';

export const queryKeys = {
  tasks: (view: TaskView) => ['tasks', view] as const,
  task: (id: string) => ['task', id] as const,
  proposals: ['proposals'] as const,
};

export function useTasks(view: TaskView = 'mine') {
  return useQuery({ queryKey: queryKeys.tasks(view), queryFn: () => api.listTasks(view) });
}

export function useTask(id: string) {
  return useQuery({ queryKey: queryKeys.task(id), queryFn: () => api.getTask(id) });
}

export function useProposals() {
  return useQuery({ queryKey: queryKeys.proposals, queryFn: () => api.listProposals() });
}

/** Approve (= delegate) or reject a Dispatcher proposal. */
export function useDecideProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      decision === 'approve' ? api.approveProposal(id) : api.rejectProposal(id),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.proposals }),
  });
}
