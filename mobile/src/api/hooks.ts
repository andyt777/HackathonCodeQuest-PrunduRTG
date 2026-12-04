import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, type TaskView } from './client';
import type { NewTaskInput } from './types';

export const queryKeys = {
  tasks: (view: TaskView) => ['tasks', view] as const,
  task: (id: string) => ['task', id] as const,
  proposals: ['proposals'] as const,
  folder: ['folder'] as const,
  parents: ['parents'] as const,
  me: ['me'] as const,
  team: ['team'] as const,
  teamWeb: ['teamWeb'] as const,
  circle: (id: string) => ['circle', id] as const,
  homeStats: ['homeStats'] as const,
  activity: ['activity'] as const,
  taskDetail: (id: string) => ['taskDetail', id] as const,
  notifications: ['notifications'] as const,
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
    meta: { log: (v: { id: string; decision: 'approve' | 'reject' }) => v.decision === 'approve' ? 'Propunere a Dispecerului aprobată · task delegat' : 'Propunere a Dispecerului respinsă' },
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      decision === 'approve' ? api.approveProposal(id) : api.rejectProposal(id),
    onSettled: () => invalidateDosar(qc),
  });
}

/** Everything the Dosar/Aprobări flow touches. */
function invalidateDosar(qc: ReturnType<typeof useQueryClient>) {
  for (const key of [queryKeys.proposals, queryKeys.folder, queryKeys.homeStats, queryKeys.teamWeb, queryKeys.activity]) {
    qc.invalidateQueries({ queryKey: key });
  }
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: () => api.getMe(), staleTime: Infinity });
}

export function useTeam() {
  return useQuery({ queryKey: queryKeys.team, queryFn: () => api.listTeam() });
}

export function useActivity() {
  return useQuery({ queryKey: queryKeys.activity, queryFn: () => api.listActivity(3) });
}

export function useHomeStats() {
  return useQuery({ queryKey: queryKeys.homeStats, queryFn: () => api.getHomeStats() });
}

export function useFolder() {
  return useQuery({ queryKey: queryKeys.folder, queryFn: () => api.listFolder() });
}

export function useParentOptions() {
  return useQuery({ queryKey: queryKeys.parents, queryFn: () => api.listParentOptions() });
}

export function useCreateFolderTask() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: () => 'Task nou creat și criptat pe telefon' },
    mutationFn: (input: NewTaskInput) => api.createFolderTask(input),
    onSuccess: () => invalidateDosar(qc),
  });
}

export function useSendToDispatcher() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: (ids: string[]) => `Plic trimis Dispecerului · ${ids.length} taskuri` },
    mutationFn: (taskIds: string[]) => api.sendToDispatcher(taskIds),
    onSuccess: () => invalidateDosar(qc),
  });
}

export function useTeamWeb() {
  return useQuery({ queryKey: queryKeys.teamWeb, queryFn: () => api.getTeamWeb() });
}

export function useTaskCircle(taskId: string | null) {
  return useQuery({
    queryKey: queryKeys.circle(taskId ?? ''),
    queryFn: () => api.getTaskCircle(taskId!),
    enabled: !!taskId,
  });
}

/** Drag a Dosar task onto a node of the web. */
export function useDelegateFolderTask() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: () => 'Task delegat direct din Pânză' },
    mutationFn: ({ taskId, userId }: { taskId: string; userId: string }) => api.delegateFolderTask(taskId, userId),
    onSuccess: () => invalidateDosar(qc),
  });
}

export function useTaskDetail(id: string) {
  return useQuery({ queryKey: queryKeys.taskDetail(id), queryFn: () => api.getTaskDetail(id) });
}

/** Accept / refuse / submit / approve / reject: everything that shows tasks is refreshed. */
export function useTaskAction() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: (v: { action: string }) => ({ accept: 'Task acceptat', refuse: 'Task refuzat (cu motiv)', submit: 'Task trimis la revizuire', approve: 'Task aprobat · cheia rotită', reject: 'Rezultat respins' } as Record<string, string>)[v.action] ?? v.action },
    mutationFn: ({ id, action, reason }: { id: string; action: Parameters<typeof api.performTaskAction>[1]; reason?: string }) =>
      api.performTaskAction(id, action, reason),
    onSuccess: () => {
      for (const key of [['taskDetail'], ['tasks'], ['task'], ['circle'], queryKeys.activity, queryKeys.teamWeb, queryKeys.notifications]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useNotifications() {
  return useQuery({ queryKey: queryKeys.notifications, queryFn: () => api.listNotifications() });
}

export function useUnreadCount() {
  return useNotifications().data?.filter((n) => !n.readAt).length ?? 0;
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => (id === 'all' ? api.markAllNotificationsRead() : api.markNotificationRead(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.notifications }),
  });
}

export function useSuggestAssignees(parentId: string, category: string) {
  return useQuery({
    queryKey: ['suggest', parentId, category],
    queryFn: () => api.suggestAssignees(parentId, category),
    staleTime: 60_000,
  });
}

export function useSplitTask() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: (v: { items: unknown[] }) => `Task împărțit în ${v.items.length} subtaskuri delegate` },
    mutationFn: ({ parentId, items }: { parentId: string; items: Parameters<typeof api.splitTask>[1] }) =>
      api.splitTask(parentId, items),
    onSuccess: () => {
      for (const key of [['taskDetail'], ['tasks'], ['task'], ['circle'], queryKeys.activity, queryKeys.teamWeb, queryKeys.notifications]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

// --- Ședințe -------------------------------------------------------------------------------

export function useMeetings() {
  return useQuery({ queryKey: ['meetings'], queryFn: () => api.listMeetings() });
}

export function useMeeting(id: string | null) {
  return useQuery({ queryKey: ['meeting', id], queryFn: () => api.getMeeting(id!), enabled: !!id });
}

export function useMeetingSuggestions(id: string | null) {
  return useQuery({ queryKey: ['meetingSuggestions', id], queryFn: () => api.listMeetingSuggestions(id!), enabled: !!id });
}

/** Approve / reject a Scrib suggestion; an approval creates a task, so task screens refresh too. */
export function useDecideSuggestion(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: (v: { kind: 'approve' | 'reject' }) => v.kind === 'approve' ? 'Sugestie Scrib aprobată · task creat' : 'Sugestie Scrib respinsă' },
    mutationFn: (
      d:
        | { kind: 'approve'; id: string; approval: Parameters<typeof api.approveMeetingSuggestion>[2] }
        | { kind: 'reject'; id: string },
    ) =>
      d.kind === 'approve'
        ? api.approveMeetingSuggestion(meetingId, d.id, d.approval)
        : api.rejectMeetingSuggestion(meetingId, d.id),
    onSuccess: () => {
      for (const key of [['meetingSuggestions', meetingId], ['meetings'], ['tasks'], ['taskDetail'], queryKeys.folder, queryKeys.homeStats]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useDelegationCandidates(taskId: string) {
  return useQuery({ queryKey: ['candidates', taskId], queryFn: () => api.getDelegationCandidates(taskId) });
}

export function useDelegateTask(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: () => 'Task delegat · cheia împachetată pentru destinatar' },
    mutationFn: ({ userId, note }: { userId: string; note: string }) => api.delegateTask(taskId, userId, note),
    onSuccess: () => {
      for (const key of [['candidates', taskId], ['taskDetail'], ['tasks'], ['task'], ['circle'], queryKeys.teamWeb, queryKeys.activity]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useDevices() {
  return useQuery({ queryKey: ['devices'], queryFn: () => api.listDevices() });
}

export function useRevokeDevice() {
  const qc = useQueryClient();
  return useMutation({
    meta: { log: () => 'Dispozitiv revocat' },
    mutationFn: (id: string) => api.revokeDevice(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['devices'] }),
  });
}

export function useGroupList() {
  return useQuery({ queryKey: ['groups'], queryFn: () => api.listGroups() });
}

export function useDirectory() {
  return useQuery({ queryKey: ['directory'], queryFn: () => api.listDirectory() });
}

/** Any change to a team changes who can be delegated to: tasks, web and team views refresh too. */
function useGroupMutation<V>(fn: (v: V) => Promise<unknown>, log: (v: V) => string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { log },
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useCreateGroup() {
  return useGroupMutation(
    (v: { name: string; leaderId: string; memberIds: string[] }) => api.createGroup(v.name, v.leaderId, v.memberIds),
    (v) => `Grup creat: ${v.name}`,
  );
}

export function useAddGroupMember() {
  return useGroupMutation(
    (v: { groupId: string; userId: string; name: string }) => api.addGroupMember(v.groupId, v.userId),
    (v) => `Adăugat în grup: ${v.name}`,
  );
}

export function useRemoveGroupMember() {
  return useGroupMutation(
    (v: { groupId: string; userId: string; name: string }) => api.removeGroupMember(v.groupId, v.userId),
    (v) => `Scos din grup: ${v.name}`,
  );
}
