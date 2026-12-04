/**
 * Live events from the REAL server: one shared WebSocket to /ws for all subscribers
 * (docs/CONTRACT_API.md §5).
 *
 * - Authenticates with the first message ({type: 'auth', token}); the token never goes in the URL.
 * - Reconnects with exponential backoff (1 s → 30 s) and, after a reconnect, asks
 *   GET /notifications?since=… for what it missed while offline.
 * - device.revoked / an ended session: lets apiFetch handle it (it signs out and wipes the phone).
 * - An expired access token: refreshes it once, then reconnects.
 */
import { apiFetch, refreshAccessToken } from '@/api/authClient';
import type { AppEvent, AppNotification, NotificationType, UserSummary } from '@/api/types';
import { API_URL } from '@/config';
import { useSession } from '@/store/session';

type PersonDto = { id: string; name: string; type: string; role: string; clearance: string };

export type NotificationDto = {
  id: string;
  event_id: string;
  type: string;
  task_id: string | null;
  actor: PersonDto | null;
  body: string;
  created_at: string;
  read_at: string | null;
  seal_verified: boolean;
  receipts: { user: PersonDto; read_at: string | null }[] | null;
};

type ServerMessage =
  | { type: 'ready'; unread: number }
  | { type: 'notification.new'; notification: NotificationDto }
  | { type: 'notification.receipt'; event_id: string; user_id: string; read_at: string }
  | { type: 'device.revoked'; device_id: string; message: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong' };

/** Types the app has an icon and label for (components/notifications/meta.ts). */
const KNOWN: ReadonlySet<string> = new Set<NotificationType>([
  'task.assigned',
  'task.accepted',
  'task.refused',
  'task.submitted',
  'task.approved',
  'task.completed',
  'task.parent_completed',
  'task.deadline_warning',
  'device.revoked',
  'sentinel.alert',
]);

const WS_UNAUTHORIZED = 4401;
const PING_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;
const MAX_REPLAYED = 5;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? '')).toUpperCase();
}

function person(u: PersonDto): UserSummary {
  return {
    id: u.id,
    type: u.type as UserSummary['type'],
    name: u.name,
    initials: initials(u.name),
    role: u.role as UserSummary['role'],
    clearance: u.clearance as UserSummary['clearance'],
  };
}

/** Server DTO → the app's type. Unknown types are dropped (the screens have no icon for them). */
export function toNotification(n: NotificationDto): AppNotification | null {
  if (!KNOWN.has(n.type)) return null;
  return {
    id: n.id,
    eventId: n.event_id,
    type: n.type as NotificationType,
    taskId: n.task_id,
    actor: n.actor ? person(n.actor) : null,
    body: n.body,
    createdAt: n.created_at,
    readAt: n.read_at,
    sealVerified: n.seal_verified,
    receipts: n.receipts ? n.receipts.map((r) => ({ user: person(r.user), readAt: r.read_at })) : undefined,
  };
}

export function toNotifications(rows: NotificationDto[]): AppNotification[] {
  return rows.map(toNotification).filter((n): n is AppNotification => n !== null);
}

const listeners = new Set<(event: AppEvent) => void>();
let socket: WebSocket | null = null;
let ping: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let backoff = 1_000;
let refreshedOnce = false;
/** Set when the session ended: no reconnects until a new subscriber arrives after sign-in. */
let halted = false;
/** created_at of the newest notification seen live: the reconnect asks for what came after it. */
let newestSeen: string | null = null;

function emit(notification: AppNotification) {
  if (!newestSeen || notification.createdAt > newestSeen) newestSeen = notification.createdAt;
  listeners.forEach((l) => l({ type: 'notification.new', notification }));
}

async function replayMissed() {
  const since = newestSeen ? `?since=${encodeURIComponent(newestSeen)}` : '?limit=1';
  try {
    const missed = toNotifications(await apiFetch<NotificationDto[]>(`/notifications${since}`));
    if (!newestSeen) {
      // First connection: nothing to replay, just remember where the history ends.
      newestSeen = missed[0]?.createdAt ?? new Date(0).toISOString();
      return;
    }
    missed.slice(0, MAX_REPLAYED).reverse().forEach(emit);
  } catch {
    // The notification centre still loads the full list on its own.
  }
}

/** Ended session (revoked device, suspended account): any authenticated request makes apiFetch
 * sign out with the right message and wipe the local keys. */
function endSession() {
  halted = true;
  stop();
  apiFetch('/users/me').catch(() => undefined);
}

function handle(raw: string) {
  let msg: ServerMessage;
  try {
    msg = JSON.parse(raw) as ServerMessage;
  } catch {
    return;
  }
  switch (msg.type) {
    case 'ready':
      backoff = 1_000;
      refreshedOnce = false;
      void replayMissed();
      break;
    case 'notification.new': {
      const n = toNotification(msg.notification);
      if (n) emit(n);
      break;
    }
    case 'device.revoked':
      endSession();
      break;
    case 'error':
      if (msg.code === 'token_invalid' && !refreshedOnce) {
        refreshedOnce = true;
        refreshAccessToken().then(() => reconnectSoon(0), () => endSession());
      } else if (msg.code !== 'token_invalid') {
        endSession();
      }
      break;
    default:
      break;
  }
}

function connect() {
  const token = useSession.getState().accessToken;
  if (!token || socket || halted || listeners.size === 0) return;
  const ws = new WebSocket(`${API_URL.replace(/^http/, 'ws').replace(/\/+$/, '')}/ws`);
  socket = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'auth', token: useSession.getState().accessToken }));
    ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), PING_MS);
  };
  ws.onmessage = (e) => handle(typeof e.data === 'string' ? e.data : '');
  ws.onclose = (e) => {
    if (ping) clearInterval(ping);
    ping = null;
    if (socket === ws) socket = null;
    // 4401 after an error message is handled in handle(); otherwise try again later.
    if (e.code !== WS_UNAUTHORIZED) reconnectSoon(backoff);
  };
  ws.onerror = () => undefined; // onclose follows and schedules the retry
}

function reconnectSoon(delay: number) {
  if (retry || halted || listeners.size === 0) return;
  retry = setTimeout(() => {
    retry = null;
    connect();
  }, delay);
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
}

function stop() {
  if (retry) clearTimeout(retry);
  retry = null;
  if (ping) clearInterval(ping);
  ping = null;
  const ws = socket;
  socket = null;
  ws?.close();
}

/** Live events for the signed-in user. The socket opens with the first subscriber and closes
 * with the last one. */
export function subscribe(listener: (event: AppEvent) => void): () => void {
  if (listeners.size === 0) halted = false;
  listeners.add(listener);
  connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop();
      newestSeen = null;
    }
  };
}
