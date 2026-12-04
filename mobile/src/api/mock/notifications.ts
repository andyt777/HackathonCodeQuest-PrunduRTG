/**
 * Mock of the notifications service (spec §8): the `notifications` table + the WS push.
 * Every event creates one row per recipient with a message adapted to that recipient's role.
 * Bodies are generic (no task content in clear); the app decrypts the title from taskId.
 */
import type { AppEvent, AppNotification, NotificationType, TaskSummary, UserSummary } from '../types';
import { tasks, users } from './data';

type Stored = AppNotification & { recipientId: string; showReceipts: boolean };

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const first = (u: UserSummary) => u.name.split(' ')[0];
const join = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} și ${names.at(-1)}`;

let seq = 0;
let rows: Stored[] = [];
const listeners = new Set<(e: AppEvent) => void>();
let currentId = () => users.ana.id;

export function bindCurrentUser(getter: () => string) {
  currentId = getter;
}

type Recipient = { user: UserSummary; body: string; type?: NotificationType; showReceipts?: boolean };

/** Create one notification per (human) recipient and push it live to the signed-in user. */
export function notify(
  event: { type: NotificationType; taskId: string | null; actor: UserSummary | null; sealVerified?: boolean },
  recipients: Recipient[],
  at = new Date().toISOString(),
  readFor: string[] = [],
) {
  const eventId = `ev-${++seq}`;
  const seen = new Set<string>();
  for (const r of recipients) {
    if (r.user.type === 'agent' || seen.has(r.user.id)) continue;
    seen.add(r.user.id);
    const row: Stored = {
      id: `n-${++seq}`,
      eventId,
      type: r.type ?? event.type,
      taskId: event.taskId,
      actor: event.actor,
      body: r.body,
      createdAt: at,
      readAt: readFor.includes(r.user.id) ? at : null,
      sealVerified: !!event.sealVerified,
      recipientId: r.user.id,
      showReceipts: !!r.showReceipts,
    };
    rows = [row, ...rows];
    if (row.recipientId === currentId()) {
      const { recipientId: _r, showReceipts: _s, ...notification } = row;
      listeners.forEach((l) => l({ type: 'notification.new', notification }));
    }
  }
}

export function listFor(userId: string): AppNotification[] {
  return rows
    .filter((r) => r.recipientId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ recipientId: _r, showReceipts, ...n }) => ({
      ...n,
      receipts: showReceipts
        ? rows
            .filter((o) => o.eventId === n.eventId && o.recipientId !== userId)
            .map((o) => ({ user: userById(o.recipientId), readAt: o.readAt }))
        : undefined,
    }));
}

export function markRead(userId: string, id?: string) {
  const now = new Date().toISOString();
  rows = rows.map((r) => (r.recipientId === userId && (!id || r.id === id) && !r.readAt ? { ...r, readAt: now } : r));
}

export function subscribe(listener: (e: AppEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function userById(id: string): UserSummary {
  return Object.values(users).find((u) => u.id === id) ?? users.ana;
}

const live = (t: TaskSummary) => t.chain.filter((n) => n.status !== 'refused' && n.status !== 'withdrawn');

/** Who delegated to `userId` on this task. */
export function delegatorOf(t: TaskSummary, userId: string) {
  const node = [...live(t)].reverse().find((n) => n.user.id === userId);
  return node?.delegatedById ? userById(node.delegatedById) : null;
}

/**
 * "Taskul e finalizat" to everyone in the chain, adapted to each role (§8):
 * executors → "Taskul tău a fost aprobat"; delegators → "Taskul delegat de tine lui X e finalizat"
 * (with read receipts); the group leader → generic.
 */
export function notifyCompleted(t: TaskSummary, actor: UserSummary) {
  const people = live(t);
  const recipients: Recipient[] = [];
  for (const n of people) {
    const delegatedTo = people.filter((x) => x.delegatedById === n.user.id).map((x) => x.user);
    if (!delegatedTo.length && n.delegatedById) {
      recipients.push({ user: n.user, type: 'task.approved', body: `Taskul tău a fost aprobat de ${first(actor)}` });
    } else if (delegatedTo.length) {
      recipients.push({
        user: n.user,
        type: 'task.completed',
        body: `Taskul delegat de tine lui ${join(delegatedTo.map(first))} e finalizat`,
        showReceipts: true,
      });
    }
  }
  recipients.push({ user: users.ana, type: 'task.completed', body: 'Un task din grupul tău e finalizat' });
  notify({ type: 'task.completed', taskId: t.id, actor, sealVerified: true }, recipients);
}

/** Parent closed automatically: everyone in the parent's chain and in every subtask's chain. */
export function notifyParentClosed(parent: TaskSummary) {
  const subs = tasks.filter((x) => x.parentId === parent.id);
  const everyone = [...live(parent), ...subs.flatMap(live)].map((n) => n.user);
  notify(
    { type: 'task.parent_completed', taskId: parent.id, actor: null, sealVerified: true },
    everyone.map((user) => ({
      user,
      body: 'Taskul principal s-a închis automat · toate subtaskurile sunt finalizate',
      showReceipts: user.id === parent.creatorId,
    })),
  );
}

/** Synthetic history so every persona has something in the notification centre. */
export function seedNotifications() {
  rows = [];
  const { ana, mihai, ioana, maria } = users;
  notify(
    { type: 'task.accepted', taskId: 't-main', actor: ana },
    [{ user: maria, body: 'Ana a acceptat taskul delegat de tine' }],
    ago(70 * HOUR),
    [maria.id],
  );
  notify(
    { type: 'task.completed', taskId: 't-sub-4', actor: ana, sealVerified: true },
    [
      { user: ana, body: 'Taskul delegat de tine lui Mihai e finalizat', showReceipts: true },
      { user: mihai, body: 'Taskul delegat de tine lui Ioana e finalizat', showReceipts: true },
      { user: ioana, type: 'task.approved', body: 'Taskul tău a fost aprobat de Ana' },
    ],
    ago(26 * HOUR),
    [ana.id, ioana.id],
  );
  notify(
    { type: 'task.accepted', taskId: 't-sub-2', actor: ioana },
    [{ user: mihai, body: 'Ioana a acceptat taskul delegat de tine' }],
    ago(20 * HOUR),
    [mihai.id],
  );
  notify(
    { type: 'task.submitted', taskId: 't-sub-1', actor: mihai },
    [{ user: ana, body: 'Mihai a trimis rezultatul la revizuire' }],
    ago(3 * HOUR),
  );
  notify(
    { type: 'task.assigned', taskId: 't-sub-3', actor: ana },
    [{ user: mihai, body: 'Ai primit un task nou de la Ana' }],
    ago(5 * HOUR),
  );
  notify(
    { type: 'task.deadline_warning', taskId: 't-sub-3', actor: null },
    [
      { user: mihai, body: 'Termen depășit · taskul așteaptă să-l accepți' },
      { user: ana, body: 'Un task delegat de tine a depășit termenul' },
    ],
    ago(1 * HOUR),
  );
}
