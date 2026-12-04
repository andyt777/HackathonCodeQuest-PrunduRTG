"""Domain events: the single meeting point between tasks/delegation and notifications/realtime.

Producers (tasks, delegation, devices, skills) call `emit(...)`. Consumers register handlers:

    from app.core import events

    @events.in_transaction
    async def store_notifications(session, event):   # runs INSIDE the action's transaction:
        ...                                           # rows are saved together with the action, or not at all

    @events.after_commit
    async def push_websocket(event):                  # runs only once the action is committed
        ...

Event payloads never contain task content in clear – only ids, roles and metadata.
Event types (spec §16): task.assigned, task.delegated, task.accepted, task.refused, task.submitted,
task.approved, task.completed, task.parent_completed, task.cancelled, task.withdrawn, task.rekeyed,
task.escalated, task.deadline_warning, task.unblocked, skill.changed, device.revoked.
"""

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import event as sa_event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

log = logging.getLogger("reteaua.events")

_PENDING = "reteaua_pending_events"


@dataclass(frozen=True)
class Event:
    type: str
    task_id: uuid.UUID | None = None
    actor_id: uuid.UUID | None = None
    # Who the event concerns (e.g. the new assignee, the owner of a revoked device).
    target_ids: tuple[uuid.UUID, ...] = ()
    data: dict[str, Any] = field(default_factory=dict)
    at: datetime = field(default_factory=lambda: datetime.now(UTC))
    id: uuid.UUID = field(default_factory=uuid.uuid4)


InTxHandler = Callable[[AsyncSession, Event], Awaitable[None]]
AfterCommitHandler = Callable[[Event], Coroutine[Any, Any, None]]

_in_tx: list[InTxHandler] = []
_after: list[AfterCommitHandler] = []


def in_transaction(handler: InTxHandler) -> InTxHandler:
    _in_tx.append(handler)
    return handler


def after_commit(handler: AfterCommitHandler) -> AfterCommitHandler:
    _after.append(handler)
    return handler


def clear_handlers() -> None:
    """Tests only."""
    _in_tx.clear()
    _after.clear()


async def emit(
    session: AsyncSession,
    type: str,
    *,
    task_id: uuid.UUID | None = None,
    actor_id: uuid.UUID | None = None,
    target_ids: list[uuid.UUID] | tuple[uuid.UUID, ...] = (),
    **data: Any,
) -> Event:
    ev = Event(type=type, task_id=task_id, actor_id=actor_id, target_ids=tuple(target_ids), data=data)
    for handler in list(_in_tx):
        await handler(session, ev)
    session.sync_session.info.setdefault(_PENDING, []).append(ev)
    return ev


@sa_event.listens_for(Session, "after_commit")
def _dispatch_after_commit(sync_session: Session) -> None:
    pending: list[Event] = sync_session.info.pop(_PENDING, [])
    if not pending or not _after:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    for ev in pending:
        for handler in list(_after):
            task = loop.create_task(handler(ev))
            task.add_done_callback(_log_failure)


@sa_event.listens_for(Session, "after_rollback")
def _drop_on_rollback(sync_session: Session) -> None:
    sync_session.info.pop(_PENDING, None)


def _log_failure(task: "asyncio.Task[None]") -> None:
    if not task.cancelled() and task.exception() is not None:
        log.error("after-commit event handler failed", exc_info=task.exception())
