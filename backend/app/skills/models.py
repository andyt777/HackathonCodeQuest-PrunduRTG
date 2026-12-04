"""Skills catalogue and per-user skill levels (spec §7 "Competențe")."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, PrimaryKeyConstraint, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.users.models import utcnow

# Demo catalogue (spec §7) + the agents' fixed skills (spec §7, "Agenții").
CATALOG = (
    "Contracte",
    "Litigii",
    "Achiziții",
    "Analiză financiară",
    "Redactare",
    "Baze de date",
    "Securitate IT",
    "Analiză documente",
    "Ședințe",
)


class Skill(Base):
    __tablename__ = "skills"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(60), unique=True)


class UserSkill(Base):
    __tablename__ = "user_skills"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", "skill_id"),
        CheckConstraint("level BETWEEN 1 AND 3", name="ck_user_skills_level"),
        CheckConstraint("status IN ('active', 'pending')", name="ck_user_skills_status"),
        CheckConstraint("source IN ('manual', 'cv', 'auto', 'self')", name="ck_user_skills_source"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    skill_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"))
    level: Mapped[int] = mapped_column(Integer, default=1)
    # Approved tasks in this category, and how many of them were approved without rework.
    evidence_count: Mapped[int] = mapped_column(Integer, default=0)
    first_time_approvals: Mapped[int] = mapped_column(Integer, default=0)
    # Outcomes since the last level change, newest last: "A" first-time approval,
    # "R" approved after rework, "X" refused or late. Drives the automatic adjustment.
    history: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(String(10), default="active")
    source: Mapped[str] = mapped_column(String(10), default="manual")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
