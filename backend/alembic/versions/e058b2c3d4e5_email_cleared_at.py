"""Email updates: New and Done (spec 058 E2)

Revision ID: e058b2c3d4e5
Revises: e058a1b2c3d4
Create Date: 2026-12-07

- detected_events.cleared_at: when the user cleared the update from New (it
  is then under Done). Null = New. Nothing is ever deleted by clearing.
- Backfill: a noted email the user already saw is cleared when they saw it;
  a dismissed, applied, auto-moved or looked-at (skipped) one is cleared as of
  when it was applied, else found. Everything else stays New.
Additive; downgrade drops the column.
"""

import sqlalchemy as sa

from alembic import op

revision = "e058b2c3d4e5"
down_revision = "e058a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "detected_events",
        sa.Column("cleared_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        "UPDATE detected_events SET cleared_at = seen_at"
        " WHERE status = 'noted' AND seen_at IS NOT NULL"
    )
    op.execute(
        "UPDATE detected_events SET cleared_at = COALESCE(applied_at, created_at)"
        " WHERE status IN ('dismissed', 'applied', 'auto_applied', 'skipped')"
    )
    op.create_index(
        "ix_detected_events_user_cleared", "detected_events", ["user_id", "cleared_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_detected_events_user_cleared", table_name="detected_events")
    with op.batch_alter_table("detected_events") as batch:
        batch.drop_column("cleared_at")
