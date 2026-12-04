"""groups, group_members, tasks.group_id, task_assignments

Revision ID: 0004_groups_assignments
Revises: 0003_tasks_envelopes
Create Date: 2026-12-04
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_groups_assignments"
down_revision: str | None = "0003_tasks_envelopes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "groups",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("leader_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("auto_assign", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_groups_leader_id", "groups", ["leader_id"])

    op.create_table(
        "group_members",
        sa.Column("group_id", sa.Uuid(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role_in_group", sa.String(10), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("group_id", "user_id"),
        sa.CheckConstraint("role_in_group IN ('leader', 'member')", name="ck_group_members_role"),
    )
    op.create_index("ix_group_members_user_id", "group_members", ["user_id"])

    op.add_column("tasks", sa.Column("group_id", sa.Uuid(), sa.ForeignKey("groups.id", ondelete="SET NULL")))
    op.create_index("ix_tasks_group_id", "tasks", ["group_id"])

    op.create_table(
        "task_assignments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("assignee_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("assignee_group_id", sa.Uuid(), sa.ForeignKey("groups.id", ondelete="SET NULL")),
        sa.Column("delegated_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("encrypted_handoff_note", sa.LargeBinary()),
        sa.Column("encrypted_refusal_reason", sa.LargeBinary()),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "status IN ('pending', 'accepted', 'refused', 'withdrawn')", name="ck_task_assignments_status"
        ),
    )
    op.create_index("ix_task_assignments_task_id", "task_assignments", ["task_id"])
    op.create_index("ix_task_assignments_assignee_user_id", "task_assignments", ["assignee_user_id"])


def downgrade() -> None:
    op.drop_table("task_assignments")
    op.drop_index("ix_tasks_group_id", "tasks")
    op.drop_column("tasks", "group_id")
    op.drop_table("group_members")
    op.drop_table("groups")
