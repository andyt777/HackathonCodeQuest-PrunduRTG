"""Meetings recorded on the phone and processed by Scrib (spec §11, §15).

Only metadata is stored in clear (who, when, status, counts). Transcripts, the summary,
decisions and every suggestion live in *_sealed columns (AES-256-GCM, see crypto/at_rest).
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
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.users.models import utcnow

MEETING_STATUSES = ("recording", "ended")
SUGGESTION_STATUSES = ("pending", "approved", "rejected")


class Meeting(Base):
    __tablename__ = "meetings"
    __table_args__ = (CheckConstraint("status IN ('recording', 'ended')", name="ck_meetings_status"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # Plain uuid (no FK yet): the groups table arrives with E3.
    group_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    organizer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="recording")
    # JSON {title, transcript, summary, decisions}, sealed. Title is set at creation.
    content_sealed: Mapped[bytes | None] = mapped_column(LargeBinary)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    recorded_ms: Mapped[int] = mapped_column(Integer, default=0)
    ai_from_cache: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class MeetingParticipant(Base):
    __tablename__ = "meeting_participants"

    meeting_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("meetings.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)


class MeetingChunk(Base):
    """One ~30 s piece of audio, already transcribed. The audio itself is never stored."""

    __tablename__ = "meeting_chunks"
    __table_args__ = (UniqueConstraint("meeting_id", "seq", name="uq_meeting_chunks_seq"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    meeting_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("meetings.id", ondelete="CASCADE"), index=True)
    seq: Mapped[int] = mapped_column(Integer)
    duration_ms: Mapped[int] = mapped_column(Integer)
    transcript_sealed: Mapped[bytes] = mapped_column(LargeBinary)
    from_cache: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MeetingSuggestion(Base):
    __tablename__ = "meeting_suggestions"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved', 'rejected')", name="ck_meeting_suggestions_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    meeting_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("meetings.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    # JSON {title, description, responsible, deadline, minute, quote, quote_verified}, sealed.
    payload_sealed: Mapped[bytes] = mapped_column(LargeBinary)
    # Metadata in clear, like the delegation chain: who it is meant for.
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(10), default="pending")
    decided_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Encrypted task created on the phone from this suggestion (tasks arrive with E3).
    task_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
