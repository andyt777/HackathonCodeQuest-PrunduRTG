"""E4: skills catalogue, user skills, task categories/rework, 'delegated' assignments, dispatch proposals

Revision ID: 0006_delegation_skills_dispatch
Revises: 0005_meetings
Create Date: 2026-12-04
"""
import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006_delegation_skills_dispatch"
down_revision: str | None = "0005_meetings"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CATALOG = (
    "Contracte", "Litigii", "Achiziții", "Analiză financiară", "Redactare", "Baze de date",
    "Securitate IT", "Analiză documente", "Ședințe",
)


def upgrade() -> None:
    skills = op.create_table(
        "skills",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(60), nullable=False, unique=True),
    )
    op.bulk_insert(skills, [{"id": uuid.uuid4(), "name": n} for n in CATALOG])

    op.create_table(
        "user_skills",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("skill_id", sa.Uuid(), sa.ForeignKey("skills.id", ondelete="CASCADE"), nullable=False),
        sa.Column("level", sa.Integer(), nullable=False),
        sa.Column("evidence_count", sa.Integer(), nullable=False),
        sa.Column("first_time_approvals", sa.Integer(), nullable=False),
        sa.Column("history", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "skill_id"),
        sa.CheckConstraint("level BETWEEN 1 AND 3", name="ck_user_skills_level"),
        sa.CheckConstraint("status IN ('active', 'pending')", name="ck_user_skills_status"),
        sa.CheckConstraint("source IN ('manual', 'cv', 'auto', 'self')", name="ck_user_skills_source"),
    )
    op.create_index("ix_user_skills_user_id", "user_skills", ["user_id"])

    op.add_column("tasks", sa.Column("category_skill_id", sa.Uuid(), sa.ForeignKey("skills.id", ondelete="SET NULL")))
    op.add_column("tasks", sa.Column("rework_count", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("tasks", sa.Column("circle_closed", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("tasks", sa.Column("returned", sa.Boolean(), nullable=False, server_default=sa.false()))

    op.drop_constraint("ck_task_assignments_status", "task_assignments", type_="check")
    op.create_check_constraint(
        "ck_task_assignments_status", "task_assignments",
        "status IN ('pending', 'accepted', 'refused', 'withdrawn', 'delegated')",
    )
    op.add_column("task_assignments", sa.Column("delegation_batch", sa.Uuid()))
    op.create_index("ix_task_assignments_delegation_batch", "task_assignments", ["delegation_batch"])

    op.create_table(
        "dispatch_proposals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("best_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("auto", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("status IN ('pending', 'approved', 'rejected')", name="ck_dispatch_proposals_status"),
    )
    op.create_index("ix_dispatch_proposals_task_id", "dispatch_proposals", ["task_id"])
    op.create_index("ix_dispatch_proposals_created_by", "dispatch_proposals", ["created_by"])


def downgrade() -> None:
    op.drop_table("dispatch_proposals")
    op.drop_index("ix_task_assignments_delegation_batch", "task_assignments")
    op.drop_column("task_assignments", "delegation_batch")
    op.drop_constraint("ck_task_assignments_status", "task_assignments", type_="check")
    op.create_check_constraint(
        "ck_task_assignments_status", "task_assignments",
        "status IN ('pending', 'accepted', 'refused', 'withdrawn')",
    )
    for col in ("returned", "circle_closed", "rework_count", "category_skill_id"):
        op.drop_column("tasks", col)
    op.drop_table("user_skills")
    op.drop_table("skills")
