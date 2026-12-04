import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Identity, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

ACTOR_TYPES = ("human", "agent", "system", "dispatcher", "anonymous")
DECISIONS = ("allow", "deny", "info")


class AuditEvent(Base):
    """Append-only, hash-chained audit log (spec §9).

    hash = SHA-256(prev_hash || canonical_json(event without id and hash)).
    The application DB role has only INSERT/SELECT here, and a trigger rejects
    UPDATE/DELETE/TRUNCATE for everyone (see migration 0002).
    """

    __tablename__ = "audit_events"
    __table_args__ = (
        CheckConstraint(
            "actor_type IN ('human', 'agent', 'system', 'dispatcher', 'anonymous')",
            name="ck_audit_actor_type",
        ),
        CheckConstraint("decision IN ('allow', 'deny', 'info')", name="ck_audit_decision"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    actor_type: Mapped[str] = mapped_column(String(12))
    device_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    action: Mapped[str] = mapped_column(String(64), index=True)
    resource_type: Mapped[str | None] = mapped_column(String(32))
    resource_id: Mapped[str | None] = mapped_column(String(64))
    decision: Mapped[str] = mapped_column(String(5))
    reason: Mapped[str | None] = mapped_column(String(255))
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64), unique=True)
