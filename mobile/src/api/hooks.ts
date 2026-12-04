import { useQuery } from '@tanstack/react-query';

import { api, type TaskView } from './client';

export const queryKeys = {
  tasks: (view: TaskView) => ['tasks', view] as const,
  task: (id: string) => ['task', id] as const,
};

export function useTasks(view: TaskView = 'mine') {
  return useQuery({ queryKey: queryKeys.tasks(view), queryFn: () => api.listTasks(view) });
}

export function useTask(id: string) {
  return useQuery({ queryKey: queryKeys.task(id), queryFn: () => api.getTask(id) });
}
