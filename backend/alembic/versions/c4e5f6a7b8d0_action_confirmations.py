"""Assistant: confirmations for AI-asked actions (spec 048 A)

Revision ID: c4e5f6a7b8d0
Revises: c5e7a9b1d3f6
Create Date: 2026-11-30

- action_confirmations: an action a connected AI asked for that needs the
  user's OK in the app (mark applied, add or change a fact): pending until
  the user confirms or declines, expired after 30 minutes, done once it ran.
  Kept as the audit log. Small payload (ids and short text, no secrets).
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "c4e5f6a7b8d0"
down_revision = "c5e7a9b1d3f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "action_confirmations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("payload_hash", sa.String(64), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("via", sa.String(10), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_action_confirmations_user_id", "action_confirmations", ["user_id"]
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE action_confirmations ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_action_confirmations_user_id", table_name="action_confirmations")
    op.drop_table("action_confirmations")
