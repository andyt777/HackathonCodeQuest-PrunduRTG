"""Notifications (spec §8): who is told what, stored per recipient and pushed live after commit.

The other modules never call this one: they emit domain events (app/core/events.py) and
app/notifications/listeners.py turns them into rows here (inside the action's transaction)
and into WebSocket pushes (after the commit). Bodies are generic: names of colleagues and
what happened, never task content – the phone decrypts the title from task_id.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import event as sa_event
from sqlalchemy import exists, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.auth.models import Device
from app.core import events
from app.core.config import get_settings
from app.groups.models import Group
from app.notifications.models import NOTIFICATION_TYPES, Notification
from app.notifications.schemas import NotificationOut, PersonOut, ReceiptOut
from app.realtime.outbox import publish_after_commit
from app.tasks.models import Task, TaskAssignment
from app.tasks.participants import ChainRole, participants
from app.users.models import User

# Assignments of people who currently hold the work.
LIVE = ("pending", "accepted")
# Assignments that are part of the delegation chain: also those passed on further down
# ("delegated"); refused / withdrawn ones are not.
CHAIN = ("pending", "accepted", "delegated")
# Statuses in which the executor still has to act before the deadline.
WORKING = ("nou", "acceptat", "in_lucru")
# WebSocket close code for an authentication failure (4000-4999 are application codes).
WS_UNAUTHORIZED = 4401


# Live messages prepared inside a transaction, keyed by domain event id; the after-commit
# listener sends them, a rollback discards them.
_staged: dict[uuid.UUID, list[tuple[str, uuid.UUID, dict, int | None]]] = {}
_STAGED_KEY = "notifications_staged_events"


def _stage(session: AsyncSession, event_id: uuid.UUID, kind: str, target: uuid.UUID, message: dict, code: int | None = None) -> None:
    if event_id not in _staged:
        session.info.setdefault(_STAGED_KEY, []).append(event_id)
    _staged.setdefault(event_id, []).append((kind, target, message, code))


def take_staged(event_id: uuid.UUID) -> list[tuple[str, uuid.UUID, dict, int | None]]:
    return _staged.pop(event_id, [])


@sa_event.listens_for(Session, "after_rollback")
def _discard_staged(session: Session) -> None:
    for event_id in session.info.pop(_STAGED_KEY, ()):
        _staged.pop(event_id, None)


@sa_event.listens_for(Session, "after_commit")
def _forget_committed(session: Session) -> None:
    # The events layer delivers them; only the bookkeeping of this session is dropped here.
    session.info.pop(_STAGED_KEY, None)


@dataclass
class Recipient:
    user_id: uuid.UUID
    type: str
    body: str
    show_receipts: bool = False
    already_read: bool = False


def _now() -> datetime:
    return datetime.now(UTC)


def first_name(name: str) -> str:
    return name.split()[0] if name.strip() else name


def join_names(names: list[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} și {names[-1]}"


def person(user: User) -> PersonOut:
    return PersonOut(id=user.id, name=user.name, type=user.type, role=user.role, clearance=user.clearance)


async def _users(session: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, User]:
    if not ids:
        return {}
    return {u.id: u for u in (await session.scalars(select(User).where(User.id.in_(ids)))).all()}


async def _assignments(session: AsyncSession, task_id: uuid.UUID, statuses=LIVE) -> list[TaskAssignment]:
    return list(
        (
            await session.scalars(
                select(TaskAssignment)
                .where(TaskAssignment.task_id == task_id, TaskAssignment.status.in_(statuses))
                .order_by(TaskAssignment.created_at)
            )
        ).all()
    )


async def _leader(session: AsyncSession, task: Task) -> uuid.UUID | None:
    if task.group_id is None:
        return None
    return await session.scalar(select(Group.leader_id).where(Group.id == task.group_id))


async def _chain_people(session: AsyncSession, task: Task) -> list[uuid.UUID]:
    """Everyone in the task's chain: creator, every delegator, every executor, the group leader
    (the shared definition in app/tasks/participants.py)."""
    return list(await participants(session, task))


# --- Recipients per event ------------------------------------------------------------------------

async def _delegators_of(session: AsyncSession, task: Task, assignee_id: uuid.UUID, statuses) -> list[uuid.UUID]:
    rows = await _assignments(session, task.id, statuses)
    return list(dict.fromkeys(a.delegated_by for a in rows if a.assignee_user_id == assignee_id))


async def _completion(session: AsyncSession, task: Task, actor: User | None) -> list[Recipient]:
    """The whole chain, each with the message for their role (spec §8)."""
    roles = await participants(session, task)
    chain = await _assignments(session, task.id, CHAIN)
    delegated_to: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for a in chain:
        if a.assignee_user_id != a.delegated_by and a.assignee_user_id not in delegated_to[a.delegated_by]:
            delegated_to[a.delegated_by].append(a.assignee_user_id)
    executors = {u for u, r in roles.items() if ChainRole.EXECUTOR in r}
    leaders = {u for u, r in roles.items() if ChainRole.LEADER in r}
    people = list(roles)
    users = await _users(session, set(people))
    by = f" de {first_name(actor.name)}" if actor else ""

    out = []
    for uid in people:
        if delegated_to[uid]:
            names = join_names([first_name(users[x].name) for x in delegated_to[uid] if x in users])
            r = Recipient(uid, "task.completed", f"Taskul delegat de tine lui {names} e finalizat", show_receipts=True)
        elif uid in executors:
            mine = actor is not None and actor.id == uid
            r = Recipient(uid, "task.approved", "Taskul tău e finalizat" if mine else f"Taskul tău a fost aprobat{by}")
        elif uid in leaders:
            r = Recipient(uid, "task.completed", "Un task din grupul tău e finalizat")
        else:
            r = Recipient(uid, "task.completed", "Taskul e finalizat")
        # The approver gets their copy already read: it carries the read receipts, not news.
        r.already_read = actor is not None and actor.id == uid
        out.append(r)
    return out


async def _parent_completed(session: AsyncSession, parent: Task) -> list[Recipient]:
    children = (
        await session.scalars(select(Task).where(Task.parent_id == parent.id, Task.status != "anulat"))
    ).all()
    people = await _chain_people(session, parent)
    for child in children:
        people += await _chain_people(session, child)
    body = "Taskul principal s-a închis automat · toate subtaskurile sunt finalizate"
    return [
        Recipient(uid, "task.parent_completed", body, show_receipts=uid == parent.creator_id)
        for uid in dict.fromkeys(people)
    ]


async def _deadline(session: AsyncSession, task: Task, now: datetime) -> list[Recipient]:
    overdue = task.deadline is not None and task.deadline <= now
    chain = await _assignments(session, task.id)
    executors = list(dict.fromkeys(a.assignee_user_id for a in chain))
    delegators = list(dict.fromkeys(a.delegated_by for a in chain if a.delegated_by != a.assignee_user_id))
    hours = get_settings().deadline_warning_hours
    mine = "Termen depășit · taskul tău e întârziat" if overdue else f"Termenul taskului tău e în mai puțin de {hours} de ore"
    theirs = "Un task delegat de tine a depășit termenul" if overdue else "Un task delegat de tine are termenul în pericol"
    return [Recipient(u, "task.deadline_warning", mine) for u in executors] + [
        Recipient(u, "task.deadline_warning", theirs) for u in delegators
    ]


async def _recipients(
    session: AsyncSession, event: str, task: Task, actor: User | None, target_id: uuid.UUID | None
) -> list[Recipient]:
    who = first_name(actor.name) if actor else "Sistemul"
    if event == "task.assigned":
        if target_id is None:
            raise ValueError("task.assigned needs target_id (the new executor)")
        return [Recipient(target_id, event, f"Ai primit un task nou de la {who}" if actor else "Ai primit un task nou")]
    if event == "task.accepted":
        return [
            Recipient(u, event, f"{who} a acceptat taskul delegat de tine")
            for u in await _delegators_of(session, task, actor.id, ("accepted",))
        ]
    if event == "task.refused":
        return [
            Recipient(u, event, f"{who} a refuzat taskul delegat de tine")
            for u in await _delegators_of(session, task, actor.id, ("refused",))
        ]
    if event == "task.submitted":
        ids = await _delegators_of(session, task, actor.id, LIVE)
        leader = await _leader(session, task)
        if leader:
            ids.append(leader)
        return [Recipient(u, event, f"{who} a trimis rezultatul la revizuire") for u in dict.fromkeys(ids)]
    if event in ("task.completed", "task.approved"):
        return await _completion(session, task, actor)
    if event == "task.parent_completed":
        return await _parent_completed(session, task)
    if event == "task.deadline_warning":
        return await _deadline(session, task, _now())
    raise ValueError(f"unknown task event: {event}")


# --- Storing and pushing --------------------------------------------------------------------------

async def _store(
    session: AsyncSession,
    recipients: list[Recipient],
    *,
    task_id: uuid.UUID | None,
    actor: User | None,
    seal_verified: bool,
    event_id: uuid.UUID,
) -> list[Notification]:
    """One row per human, active recipient (first entry per person wins); stage a push of the
    unread ones for after the commit."""
    users = await _users(session, {r.user_id for r in recipients})
    chosen: dict[uuid.UUID, Recipient] = {}
    for r in recipients:
        u = users.get(r.user_id)
        if u is not None and u.type == "human" and u.status == "active" and r.user_id not in chosen:
            chosen[r.user_id] = r
    if not chosen:
        return []

    now = _now()
    rows = [
        Notification(
            id=uuid.uuid4(), event_id=event_id, user_id=r.user_id, type=r.type, task_id=task_id,
            actor_id=actor.id if actor else None, body=r.body, seal_verified=seal_verified,
            show_receipts=r.show_receipts, created_at=now, read_at=now if r.already_read else None,
        )
        for r in chosen.values()
    ]
    session.add_all(rows)
    await session.flush()

    actor_out = person(actor) if actor else None
    for row in rows:
        if row.read_at is not None:
            continue
        receipts = (
            [ReceiptOut(user=person(users[o.user_id]), read_at=o.read_at) for o in rows if o is not row]
            if row.show_receipts
            else None
        )
        out = _out(row, actor_out, receipts)
        _stage(session, event_id, "user", row.user_id, {"type": "notification.new", "notification": out.model_dump(mode="json")})
    return rows


def _out(row: Notification, actor: PersonOut | None, receipts: list[ReceiptOut] | None) -> NotificationOut:
    return NotificationOut(
        id=row.id, event_id=row.event_id, type=row.type, task_id=row.task_id, actor=actor, body=row.body,
        created_at=row.created_at, read_at=row.read_at, seal_verified=row.seal_verified, receipts=receipts,
    )


async def notify_task(
    session: AsyncSession,
    event: str,
    task: Task,
    actor: User | None,
    *,
    event_id: uuid.UUID,
    target_id: uuid.UUID | None = None,
    seal_verified: bool = False,
) -> list[Notification]:
    """Rows for one task event (inside the action's transaction, before commit).

    event: task.assigned (target_id = new executor), task.accepted, task.refused, task.submitted,
    task.completed, task.parent_completed, task.deadline_warning.
    seal_verified: the action's Ed25519 signature was verified on the server.
    """
    await session.flush()  # recipients are computed from the state this transaction produced
    recipients = await _recipients(session, event, task, actor, target_id)
    # Nobody is told about their own action – except the approver's receipt-carrying copy.
    recipients = [r for r in recipients if actor is None or r.user_id != actor.id or r.already_read]
    assert all(r.type in NOTIFICATION_TYPES for r in recipients)
    return await _store(
        session, recipients, task_id=task.id, actor=actor, seal_verified=seal_verified, event_id=event_id
    )


async def device_revoked(session: AsyncSession, device: Device, actor: User, *, event_id: uuid.UUID) -> None:
    """Tell the owner (all their devices) and cut the revoked device's live connection."""
    own = actor.id == device.user_id
    body = (
        f"Ai revocat dispozitivul „{device.name}”" if own
        else f"Dispozitivul „{device.name}” a fost revocat de {first_name(actor.name)}"
    )
    await _store(
        session, [Recipient(device.user_id, "device.revoked", body, already_read=own)],
        task_id=None, actor=actor, seal_verified=False, event_id=event_id,
    )
    _stage(
        session, event_id, "device", device.id,
        {"type": "device.revoked", "device_id": str(device.id), "message": "Acces revocat de liderul grupului."},
        WS_UNAUTHORIZED,
    )


async def alert(
    session: AsyncSession, user_ids: list[uuid.UUID], body: str, *, event_id: uuid.UUID, task_id: uuid.UUID | None = None
) -> None:
    """Santinela alerts (sentinel.alert) to the given people, e.g. managers."""
    await _store(
        session, [Recipient(u, "sentinel.alert", body) for u in user_ids], task_id=task_id, actor=None,
        seal_verified=False, event_id=event_id,
    )


# --- Deadlines ------------------------------------------------------------------------------------

async def warn_deadlines(session: AsyncSession, now: datetime | None = None) -> int:
    """Warn once per task whose deadline is less than DEADLINE_WARNING_HOURS away (or already
    past) while the executor still has work to do. Returns the number of tasks warned about."""
    now = now or _now()
    hours = get_settings().deadline_warning_hours
    already = exists().where(Notification.task_id == Task.id, Notification.type == "task.deadline_warning")
    tasks = (
        await session.scalars(
            select(Task).where(
                Task.deadline.is_not(None), Task.deadline <= now + timedelta(hours=hours),
                Task.status.in_(WORKING), Task.is_canary.is_(False), ~already,
            ).with_for_update(skip_locked=True)
        )
    ).all()
    for task in tasks:
        await events.emit(session, "task.deadline_warning", task_id=task.id)
    await session.commit()
    return len(tasks)


# --- Reading --------------------------------------------------------------------------------------

async def list_for(
    session: AsyncSession, user_id: uuid.UUID, since: datetime | None = None, limit: int = 100
) -> list[NotificationOut]:
    query = select(Notification).where(Notification.user_id == user_id)
    if since is not None:
        query = query.where(Notification.created_at > since)
    rows = (await session.scalars(query.order_by(Notification.created_at.desc()).limit(limit))).all()

    events = {r.event_id for r in rows if r.show_receipts}
    others: dict[uuid.UUID, list[Notification]] = defaultdict(list)
    if events:
        for o in (await session.scalars(select(Notification).where(Notification.event_id.in_(events)))).all():
            if o.user_id != user_id:
                others[o.event_id].append(o)
    users = await _users(
        session, {r.actor_id for r in rows if r.actor_id} | {o.user_id for v in others.values() for o in v}
    )
    out = []
    for r in rows:
        actor = users.get(r.actor_id) if r.actor_id else None
        receipts = (
            [ReceiptOut(user=person(users[o.user_id]), read_at=o.read_at) for o in others[r.event_id] if o.user_id in users]
            if r.show_receipts
            else None
        )
        out.append(_out(r, person(actor) if actor else None, receipts))
    return out


async def _push_receipts(session: AsyncSession, read: list[Notification]) -> None:
    """Live read receipts: tell the holders of `receipts` on the same events."""
    if not read:
        return
    holders = (
        await session.scalars(
            select(Notification).where(
                Notification.event_id.in_({r.event_id for r in read}), Notification.show_receipts.is_(True)
            )
        )
    ).all()
    for r in read:
        for h in holders:
            if h.event_id == r.event_id and h.user_id != r.user_id:
                publish_after_commit(
                    session, h.user_id,
                    {"type": "notification.receipt", "event_id": str(r.event_id), "user_id": str(r.user_id),
                     "read_at": r.read_at.isoformat()},
                )


async def mark_read(session: AsyncSession, row: Notification) -> None:
    if row.read_at is None:
        row.read_at = _now()
        await _push_receipts(session, [row])
    await session.commit()


async def mark_all_read(session: AsyncSession, user_id: uuid.UUID) -> int:
    now = _now()
    rows = (
        await session.execute(
            update(Notification)
            .where(Notification.user_id == user_id, Notification.read_at.is_(None))
            .values(read_at=now)
            .returning(Notification.id, Notification.event_id, Notification.user_id)
            .execution_options(synchronize_session=False)
        )
    ).all()
    read = [Notification(id=i, event_id=e, user_id=u, read_at=now) for i, e, u in rows]
    await _push_receipts(session, read)
    await session.commit()
    return len(rows)


async def unread_count(session: AsyncSession, user_id: uuid.UUID) -> int:
    return await session.scalar(
        select(func.count()).select_from(Notification).where(
            Notification.user_id == user_id, Notification.read_at.is_(None)
        )
    ) or 0
