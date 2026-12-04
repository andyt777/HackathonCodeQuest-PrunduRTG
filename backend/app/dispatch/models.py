"""Dispatcher proposals (spec §7 "Dispecerul"): one recommendation per task sent in a „letter”."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.users.models import utcnow


class DispatchProposal(Base):
    __tablename__ = "dispatch_proposals"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved', 'rejected')", name="ck_dispatch_proposals_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    # The leader/manager who sent the letter and decides on the proposal.
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    best_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Deterministic snapshot of the ranking at proposal time (best, alternatives, ineligible, weights).
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # Automatic mode: the leader's phone applies it without asking (non-secret tasks, clear winner).
    auto: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(10), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
