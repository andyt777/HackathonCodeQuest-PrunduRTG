"""tasks (ciphertext only) and task_key_envelopes

Revision ID: 0003_tasks_envelopes
Revises: 0002_auth_audit
Create Date: 2026-12-04

The restricted application role gets privileges on these tables automatically through
the ALTER DEFAULT PRIVILEGES set in 0002.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_tasks_envelopes"
down_revision: str | None = "0002_auth_audit"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("parent_id", sa.Uuid(), sa.ForeignKey("tasks.id", ondelete="CASCADE")),
        sa.Column("creator_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("status", sa.String(15), nullable=False),
        sa.Column("priority", sa.String(10), nullable=False),
        sa.Column("deadline", sa.DateTime(timezone=True)),
        sa.Column("classification", sa.String(15), nullable=False),
        sa.Column("delegation_count", sa.Integer(), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("is_canary", sa.Boolean(), nullable=False),
        sa.Column("source", sa.String(12), nullable=False),
        sa.Column("encrypted_title", sa.LargeBinary(), nullable=False),
        sa.Column("encrypted_description", sa.LargeBinary(), nullable=False),
        sa.Column("encrypted_result", sa.LargeBinary()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True)),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "status IN ('nou', 'acceptat', 'in_lucru', 'in_revizuire', 'finalizat', 'refuzat', 'anulat')",
            name="ck_tasks_status",
        ),
        sa.CheckConstraint("priority IN ('scazuta', 'normala', 'ridicata', 'urgenta')", name="ck_tasks_priority"),
        sa.CheckConstraint(
            "classification IN ('nesecret', 'confidential', 'secret')", name="ck_tasks_classification"
        ),
    )
    op.create_index("ix_tasks_parent_id", "tasks", ["parent_id"])
    op.create_index("ix_tasks_creator_id", "tasks", ["creator_id"])

    op.create_table(
        "task_key_envelopes",
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("ephemeral_pub", sa.LargeBinary(), nullable=False),
        sa.Column("mlkem_ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("task_id", "user_id", "key_version"),
    )
    op.create_index("ix_task_key_envelopes_user_id", "task_key_envelopes", ["user_id"])


def downgrade() -> None:
    op.drop_table("task_key_envelopes")
    op.drop_table("tasks")
