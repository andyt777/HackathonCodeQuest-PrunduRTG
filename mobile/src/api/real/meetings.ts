/**
 * Ședințe (Scrib) on the REAL server: create, upload ~30 s audio chunks (transcribed by the
 * server as they arrive; the audio is discarded), end, and review the task suggestions.
 *
 * Approving a suggestion creates the task HERE, on the phone, encrypted end to end like any
 * other task, then tells the server which task it became (`task_id`):
 *   - subtask of the task the meeting is about → `POST /tasks/{parent}/subtasks`, delegated now;
 *   - otherwise → a task in the leader's Dosar (delegation to a person arrives with E4).
 */
import { encryptNewTask, selfRecipient, type TaskDto } from '@/account/flows.ts';
import { fetchRecipient } from '@/account/groups';
import { apiFetch } from '@/api/authClient';
import type { ApiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { ChunkResult, MeetingDetail, MeetingPerson, MeetingSuggestion, MeetingSummary } from '@/api/types';
import { useSession } from '@/store/session';

// Scrib transcribes each chunk before answering: give it time.
const CHUNK_TIMEOUT_MS = 90_000;
const END_TIMEOUT_MS = 120_000;

type PersonDto = { id: string; name: string; type: string };
type MeetingDto = {
  id: string;
  title: string;
  status: string;
  organizer: PersonDto;
  is_organizer: boolean;
  participants: PersonDto[];
  chunk_count: number;
  recorded_ms: number;
  suggestions: { pending: number; approved: number; rejected: number };
  ai_from_cache: boolean;
  created_at: string;
  ended_at: string | null;
};
type MeetingDetailDto = MeetingDto & {
  transcript: { seq: number; start_ms: number; text: string; from_cache: boolean }[];
  summary: string | null;
  decisions: string[];
};
type ChunkDto = { seq: number; duration_ms: number; chunk_count: number; recorded_ms: number; text: string; from_cache: boolean };
type SuggestionDto = {
  id: string;
  position: number;
  status: 'pending' | 'approved' | 'rejected';
  title: string;
  description: string;
  responsible: string | null;
  assignee: PersonDto | null;
  deadline: string | null;
  minute: number | null;
  quote: string;
  quote_verified: boolean;
  task_id: string | null;
};

const person = (p: PersonDto): MeetingPerson => ({ id: p.id, name: p.name, type: p.type === 'agent' ? 'agent' : 'human' });

const toSummary = (m: MeetingDto): MeetingSummary => ({
  id: m.id,
  title: m.title,
  status: m.status,
  organizer: person(m.organizer),
  isOrganizer: m.is_organizer,
  participants: m.participants.map(person),
  chunkCount: m.chunk_count,
  recordedMs: m.recorded_ms,
  suggestions: m.suggestions,
  aiFromCache: m.ai_from_cache,
  createdAt: m.created_at,
  endedAt: m.ended_at,
});

const toDetail = (m: MeetingDetailDto): MeetingDetail => ({
  ...toSummary(m),
  transcript: m.transcript.map((l) => ({ seq: l.seq, startMs: l.start_ms, text: l.text, fromCache: l.from_cache })),
  summary: m.summary,
  decisions: m.decisions,
});

const toSuggestion = (s: SuggestionDto): MeetingSuggestion => ({
  id: s.id,
  position: s.position,
  status: s.status,
  title: s.title,
  description: s.description,
  responsible: s.responsible,
  assignee: s.assignee ? person(s.assignee) : null,
  deadline: s.deadline,
  minute: s.minute,
  quote: s.quote,
  quoteVerified: s.quote_verified,
  taskId: s.task_id,
});

function me() {
  const { identity, userId } = useSession.getState();
  if (!identity || !userId) throw new ApiError('Sesiune expirată. Autentifică-te din nou.', 401);
  return { identity, userId };
}

/** The recorded file as a multipart part: a {uri,name,type} object on native, a Blob on web. */
async function audioPart(uri: string, mime: string, seq: number): Promise<Blob | { uri: string; name: string; type: string }> {
  const ext = mime === 'audio/webm' ? 'webm' : 'm4a';
  if (uri.startsWith('blob:') || uri.startsWith('data:')) return (await fetch(uri)).blob();
  return { uri, name: `chunk-${seq}.${ext}`, type: mime };
}

export const meetingMethods: Pick<
  ApiClient,
  | 'listMeetings'
  | 'getMeeting'
  | 'createMeeting'
  | 'uploadMeetingChunk'
  | 'endMeeting'
  | 'listMeetingSuggestions'
  | 'approveMeetingSuggestion'
  | 'rejectMeetingSuggestion'
> = {
  async listMeetings() {
    return (await apiFetch<MeetingDto[]>('/meetings')).map(toSummary);
  },

  async getMeeting(id) {
    return toDetail(await apiFetch<MeetingDetailDto>(`/meetings/${id}`));
  },

  async createMeeting({ title, participantIds }) {
    const m = await apiFetch<MeetingDto>('/meetings', {
      method: 'POST',
      body: { title: title.trim(), participant_ids: participantIds },
    });
    return toSummary(m);
  },

  async uploadMeetingChunk(id, { seq, durationMs, uri, mime }) {
    const form = new FormData();
    form.append('seq', String(seq));
    form.append('duration_ms', String(Math.max(1, Math.round(durationMs))));
    // React Native's FormData accepts the {uri,name,type} file descriptor.
    form.append('audio', (await audioPart(uri, mime, seq)) as unknown as Blob);
    const c = await apiFetch<ChunkDto>(`/meetings/${id}/chunks`, { method: 'POST', body: form, timeoutMs: CHUNK_TIMEOUT_MS });
    const out: ChunkResult = {
      seq: c.seq,
      durationMs: c.duration_ms,
      chunkCount: c.chunk_count,
      recordedMs: c.recorded_ms,
      text: c.text,
      fromCache: c.from_cache,
    };
    return out;
  },

  async endMeeting(id) {
    return toDetail(await apiFetch<MeetingDetailDto>(`/meetings/${id}/end`, { method: 'POST', timeoutMs: END_TIMEOUT_MS }));
  },

  async listMeetingSuggestions(id) {
    return (await apiFetch<SuggestionDto[]>(`/meetings/${id}/suggestions`)).map(toSuggestion);
  },

  async approveMeetingSuggestion(meetingId, suggestionId, a) {
    const { identity, userId } = me();
    const title = a.title.trim();
    if (!title) throw new ApiError('Scrie un titlu pentru task.', 422);
    let taskId: string;
    if (a.target.kind === 'subtask') {
      if (!a.assigneeId) throw new ApiError('Alege cine primește subtaskul.', 422);
      const parent = await apiFetch<TaskDto>(`/tasks/${a.target.parentId}`);
      // Fresh key, wrapped only for the leader and the executor (same as Împarte).
      const payload = encryptNewTask(userId, [selfRecipient(identity, userId), await fetchRecipient(a.assigneeId)], {
        title,
        description: a.description,
        classification: parent.classification,
        priority: parent.priority,
        deadline: a.deadline ?? parent.deadline ?? null,
      });
      await apiFetch(`/tasks/${a.target.parentId}/subtasks`, { method: 'POST', body: { ...payload, assignee_id: a.assigneeId } });
      taskId = payload.id;
    } else {
      const payload = encryptNewTask(userId, [selfRecipient(identity, userId)], {
        title,
        description: a.description,
        classification: 'confidential',
        priority: 'normala',
        deadline: a.deadline,
      });
      await apiFetch('/tasks', { method: 'POST', body: payload });
      taskId = payload.id;
    }
    const s = await apiFetch<SuggestionDto>(`/meetings/${meetingId}/suggestions/${suggestionId}/approve`, {
      method: 'POST',
      body: { title, description: a.description, assignee_id: a.assigneeId, deadline: a.deadline, task_id: taskId },
    });
    return toSuggestion(s);
  },

  async rejectMeetingSuggestion(meetingId, suggestionId) {
    return toSuggestion(
      await apiFetch<SuggestionDto>(`/meetings/${meetingId}/suggestions/${suggestionId}/reject`, { method: 'POST' }),
    );
  },
};
