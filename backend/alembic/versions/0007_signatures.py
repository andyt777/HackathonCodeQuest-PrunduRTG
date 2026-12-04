"""Ed25519 signatures on actions and on task content

Revision ID: 0007_signatures
Revises: 0006_delegation_skills_dispatch
Create Date: 2026-12-04
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_signatures"
down_revision: str | None = "0006_delegation_skills_dispatch"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "signatures",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("resource_type", sa.String(32), nullable=False),
        sa.Column("resource_id", sa.String(64), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("signature", sa.LargeBinary(), nullable=False),
        sa.Column("payload_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_signatures_resource_id", "signatures", ["resource_id"])
    op.create_index("ix_signatures_user_id", "signatures", ["user_id"])

    op.add_column("tasks", sa.Column("content_signature", sa.LargeBinary()))
    op.add_column("tasks", sa.Column("content_signed_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.add_column("tasks", sa.Column("content_signed_action", sa.String(16)))


def downgrade() -> None:
    for col in ("content_signed_action", "content_signed_by", "content_signature"):
        op.drop_column("tasks", col)
    op.drop_table("signatures")
