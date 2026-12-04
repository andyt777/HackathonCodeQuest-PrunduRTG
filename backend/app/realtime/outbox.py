"""Transactional outbox for live pushes.

Code inside a transaction queues messages on the session; they reach the hub only after the
transaction commits (a rolled-back action never pushes a notification that does not exist).
"""

import uuid
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.realtime.hub import hub

_KEY = "realtime_outbox"


def publish_after_commit(session: AsyncSession | Session, user_id: uuid.UUID, message: dict[str, Any]) -> None:
    session.info.setdefault(_KEY, []).append(("user", user_id, message, None))


def close_device_after_commit(
    session: AsyncSession | Session, device_id: uuid.UUID, message: dict[str, Any], code: int
) -> None:
    session.info.setdefault(_KEY, []).append(("device", device_id, message, code))


@event.listens_for(Session, "after_commit")
def _deliver(session: Session) -> None:
    for kind, target, message, code in session.info.pop(_KEY, ()):
        if kind == "user":
            hub.publish(target, message)
        else:
            hub.close_device(target, message, code)


@event.listens_for(Session, "after_rollback")
def _discard(session: Session) -> None:
    session.info.pop(_KEY, None)
