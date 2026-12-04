/**
 * API client facade. Screens only talk to `api`, never to fetch directly, so the
 * mock implementation can be swapped for the real HTTP client (E1+) in one place.
 */
import { API_MODE } from '@/config';

import { mockClient } from './mock/client';
import { realClient } from './real/client';
import type {
  ActivityItem,
  ChunkResult,
  MeetingDetail,
  MeetingSuggestion,
  MeetingSummary,
  SuggestionApproval,
  AppEvent,
  AppNotification,
  DelegationOptions,
  DeviceInfo,
  GroupInfo,
  DispatchCandidate,
  DispatchProposal,
  FolderTask,
  HomeStats,
  NewTaskInput,
  ParentOption,
  SplitItem,
  TaskAction,
  TaskActionResult,
  TaskCircle,
  TaskDetail,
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
  /** Full detail: decrypted content, chain, circle, subtasks and the actions the viewer may take. */
  getTaskDetail(id: string): Promise<TaskDetail>;
  /** Accept / refuse (reason required) / submit / approve / reject. Approving the last subtask closes the parent. */
  performTaskAction(id: string, action: Exclude<TaskAction, 'delegate' | 'split'>, reason?: string): Promise<TaskActionResult>;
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
  listNotifications(): Promise<AppNotification[]>;
  markNotificationRead(id: string): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  /** Live events for the signed-in user (WS /ws on the real server). Returns an unsubscribe function. */
  subscribe(listener: (event: AppEvent) => void): () => void;
  /** Dispatcher candidates for a would-be subtask (deterministic score, best first). */
  suggestAssignees(parentId: string, category: string): Promise<DispatchCandidate[]>;
  /** Create the subtasks and delegate each to its assignee (signed + biometric in E7). */
  splitTask(parentId: string, items: SplitItem[]): Promise<{ created: number }>;
  // Ședințe (Scrib): record in ~30 s chunks, transcribed as they arrive; suggestions at the end.
  listMeetings(): Promise<MeetingSummary[]>;
  getMeeting(id: string): Promise<MeetingDetail>;
  createMeeting(input: { title: string; participantIds: string[] }): Promise<MeetingSummary>;
  /** `uri` = the recorded file (native) or a blob URL (web). */
  uploadMeetingChunk(id: string, chunk: { seq: number; durationMs: number; uri: string; mime: string }): Promise<ChunkResult>;
  endMeeting(id: string): Promise<MeetingDetail>;
  listMeetingSuggestions(id: string): Promise<MeetingSuggestion[]>;
  /** Creates the encrypted task on the phone (subtask delegated now, or into the Dosar), then approves. */
  approveMeetingSuggestion(meetingId: string, suggestionId: string, approval: SuggestionApproval): Promise<MeetingSuggestion>;
  rejectMeetingSuggestion(meetingId: string, suggestionId: string): Promise<MeetingSuggestion>;
  /** Manager: every group; others: the groups they belong to. */
  listGroups(): Promise<GroupInfo[]>;
  /** Everyone active (people and agents), to pick leaders and members. */
  listDirectory(): Promise<UserSummary[]>;
  /** Manager only. The leader gets the leader role. */
  createGroup(name: string, leaderId: string, memberIds: string[]): Promise<GroupInfo>;
  /** Manager, or the group's leader (members and agents only). */
  addGroupMember(groupId: string, userId: string): Promise<GroupInfo>;
  removeGroupMember(groupId: string, userId: string): Promise<void>;
  /** Own devices; a manager sees every device. */
  listDevices(): Promise<DeviceInfo[]>;
  /** Manager, or the leader for his group's members: the phone loses its keys and data. */
  revokeDevice(id: string): Promise<DeviceInfo>;
  /** Who the task can go to (rules applied by the server), best first. */
  getDelegationCandidates(taskId: string): Promise<DelegationOptions>;
  /** Delegate: max 3 per task, never to someone who already received it, clearance checked (§7). */
  delegateTask(taskId: string, userId: string, note: string): Promise<{ message: string }>;
  /** Seal the letter: the Dispatcher proposes an assignee for each task (→ Aprobări). */
  sendToDispatcher(taskIds: string[]): Promise<{ proposals: number }>;
}

export { ApiError } from './errors';

// Real server by default; EXPO_PUBLIC_API_MODE=mock keeps the synthetic data for UI work.
export const api: ApiClient = API_MODE === 'mock' ? mockClient : realClient;
