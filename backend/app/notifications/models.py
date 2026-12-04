"""Stored notifications: one row per (event, recipient).

The body is generic text adapted to the recipient's role (names of colleagues, never task
content). Users who are offline find them here when they reconnect (spec §8).
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.users.models import utcnow

# Kept in sync with NotificationType in mobile/src/api/types.ts: the app has an icon for each.
NOTIFICATION_TYPES = (
    "task.assigned",
    "task.accepted",
    "task.refused",
    "task.submitted",
    "task.approved",
    "task.completed",
    "task.parent_completed",
    "task.deadline_warning",
    "device.revoked",
    "sentinel.alert",
)


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # Rows created by the same event share event_id (read receipts are computed across them).
    event_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    type: Mapped[str] = mapped_column(String(40))
    task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    body: Mapped[str] = mapped_column(String(200))
    seal_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    # True on the delegator's copy: they see who of the other recipients has read it.
    show_receipts: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
