"""Tasks and their per-participant key envelopes.

The server stores only ciphertext for task content. Each encrypted column holds
nonce(12) || ciphertext || tag(16) produced by AES-256-GCM on the phone.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    PrimaryKeyConstraint,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.users.models import utcnow

TASK_STATUSES = ("nou", "acceptat", "in_lucru", "in_revizuire", "finalizat", "refuzat", "anulat")
PRIORITIES = ("scazuta", "normala", "ridicata", "urgenta")
CLASSIFICATIONS = ("nesecret", "confidential", "secret")
CLASSIFICATION_RANK = {c: i for i, c in enumerate(CLASSIFICATIONS)}


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint(
            "status IN ('nou', 'acceptat', 'in_lucru', 'in_revizuire', 'finalizat', 'refuzat', 'anulat')",
            name="ck_tasks_status",
        ),
        CheckConstraint("priority IN ('scazuta', 'normala', 'ridicata', 'urgenta')", name="ck_tasks_priority"),
        CheckConstraint(
            "classification IN ('nesecret', 'confidential', 'secret')", name="ck_tasks_classification"
        ),
    )

    # Generated on the phone: the id is part of the AES-GCM associated data, so it must
    # be known before encryption.
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    creator_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)

    # Metadata in clear (needed by the server for rules, sorting, notifications) – spec §5.
    status: Mapped[str] = mapped_column(String(15), default="nou")
    priority: Mapped[str] = mapped_column(String(10), default="normala")
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    classification: Mapped[str] = mapped_column(String(15), default="nesecret")
    delegation_count: Mapped[int] = mapped_column(Integer, default=0)
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    is_canary: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(12), default="manual")

    # Ciphertext only.
    encrypted_title: Mapped[bytes] = mapped_column(LargeBinary)
    encrypted_description: Mapped[bytes] = mapped_column(LargeBinary)
    encrypted_result: Mapped[bytes | None] = mapped_column(LargeBinary)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TaskKeyEnvelope(Base):
    """task_key wrapped for one participant (hybrid ECDH P-256 + ML-KEM-768, see mobile/src/crypto).

    Having an envelope == being in the "circle of those who know" for that key version.
    """

    __tablename__ = "task_key_envelopes"
    __table_args__ = (PrimaryKeyConstraint("task_id", "user_id", "key_version"),)

    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    key_version: Mapped[int] = mapped_column(Integer)
    ephemeral_pub: Mapped[bytes] = mapped_column(LargeBinary)
    mlkem_ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
