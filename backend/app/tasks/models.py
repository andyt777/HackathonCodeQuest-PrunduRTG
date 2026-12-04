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
    group_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("groups.id", ondelete="SET NULL"), index=True)

    # Metadata in clear (needed by the server for rules, sorting, notifications) – spec §5.
    status: Mapped[str] = mapped_column(String(15), default="nou")
    priority: Mapped[str] = mapped_column(String(10), default="normala")
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    classification: Mapped[str] = mapped_column(String(15), default="nesecret")
    delegation_count: Mapped[int] = mapped_column(Integer, default=0)
    key_version: Mapped[int] = mapped_column(Integer, default=1)
    is_canary: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(12), default="manual")
    # Skill category of the work (spec §7 "Competențe"); drives the Dispatcher and skill evidence.
    category_skill_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("skills.id", ondelete="SET NULL"))
    # Times the result was sent back for rework: 0 at approval = "approved first time".
    rework_count: Mapped[int] = mapped_column(Integer, default=0)
    # Set once the circle was closed (rekey after completion, spec §5).
    circle_closed: Mapped[bool] = mapped_column(Boolean, default=False)
    # Came back to the leader's Dosar after a Dispatcher proposal was rejected.
    returned: Mapped[bool] = mapped_column(Boolean, default=False)
    # Ed25519 signature over the current ciphertext ("task.create" or "task.rekey" message).
    content_signature: Mapped[bytes | None] = mapped_column(LargeBinary)
    content_signed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    content_signed_action: Mapped[str | None] = mapped_column(String(16))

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


# delegated: the assignee passed the task on (stays in the chain, no longer executes it).
ASSIGNMENT_STATUSES = ("pending", "accepted", "refused", "withdrawn", "delegated")


class TaskAssignment(Base):
    """Who executes a task. Created when a task is assigned (creation, subtasks) and,
    from E4, on every delegation (with delegated_by forming the delegation chain)."""

    __tablename__ = "task_assignments"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'accepted', 'refused', 'withdrawn', 'delegated')",
            name="ck_task_assignments_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    assignee_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    # Set when the assignment was made to a whole group (the user is that group's member/leader).
    assignee_group_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("groups.id", ondelete="SET NULL"))
    delegated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    encrypted_handoff_note: Mapped[bytes | None] = mapped_column(LargeBinary)
    # Refusal reason, encrypted on the phone with the task key (the server cannot read it).
    encrypted_refusal_reason: Mapped[bytes | None] = mapped_column(LargeBinary)
    status: Mapped[str] = mapped_column(String(10), default="pending")
    # All assignments created by ONE delegation share a batch id (NULL for the initial assignment
    # at creation). The counter is given back only when the whole batch is withdrawn.
    delegation_batch: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
