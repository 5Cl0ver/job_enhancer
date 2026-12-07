"""Email updates: New and Done (spec 058 E2)

Revision ID: e058b2c3d4e5
Revises: e058a1b2c3d4
Create Date: 2026-12-07

- detected_events.cleared_at: when the user cleared the update from New (it
  is then under Done). Null = New. Nothing is ever deleted by clearing.
- Backfill, so the page starts with only what still matters as New:
  - a noted email the user already saw: cleared when they saw it;
  - dismissed, applied, auto-moved, looked-at (skipped): cleared as of when it
    was applied, else found (handled long ago);
  - recruiter (contact) and unclear (hidden) emails, confirmations (pending or
    noted "applied") and noted emails older than 7 days: cleared NOW, so they
    sit under Done (its "Earlier" group) for 30 days where the user can still
    find them and move any back.
  New keeps questions (needs_review), unsure jobs (unsaved), and pending or
  recent noted interview / assessment / offer / rejection emails.
Nothing is deleted. Additive; downgrade drops the column.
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
    postgres = op.get_context().dialect.name == "postgresql"
    now = "now()" if postgres else "CURRENT_TIMESTAMP"
    week_ago = "now() - interval '7 days'" if postgres else "datetime('now', '-7 days')"
    op.execute(
        "UPDATE detected_events SET cleared_at = seen_at"
        " WHERE status = 'noted' AND seen_at IS NOT NULL"
    )
    op.execute(
        "UPDATE detected_events SET cleared_at = COALESCE(applied_at, created_at)"
        " WHERE status IN ('dismissed', 'applied', 'auto_applied', 'skipped')"
    )
    op.execute(
        f"UPDATE detected_events SET cleared_at = {now}"
        " WHERE cleared_at IS NULL AND ("
        " status IN ('contact', 'hidden')"
        " OR (status IN ('pending', 'noted') AND event_type = 'applied')"
        f" OR (status = 'noted' AND created_at < {week_ago}))"
    )
    op.create_index(
        "ix_detected_events_user_cleared", "detected_events", ["user_id", "cleared_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_detected_events_user_cleared", table_name="detected_events")
    with op.batch_alter_table("detected_events") as batch:
        batch.drop_column("cleared_at")
