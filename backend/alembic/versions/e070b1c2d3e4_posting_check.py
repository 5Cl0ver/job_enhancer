"""Is the posting still open? (spec 070 B)

Revision ID: e070b1c2d3e4
Revises: e070c1d2e3f4
Create Date: 2026-12-10

- saved_jobs.posting_status: "open" | "closed" | "unknown", from the last
  check of the job's apply link; NULL = never checked.
- saved_jobs.posting_checked_at: when that check ran.
- saved_jobs.posting_closed_reason: what the check saw (a status code, the
  site's own words, or its job API's answer).

Kept on the saved job, not the shared listing: the link checked is the one
the user opens (their own or a learned company link may differ from the
listing's), and one user's check never hides a listing from anyone else.
Additive; NULL for every existing row.

NOTE: three other branches add migrations at the same time; at merge this
may need its ``down_revision`` pointed at the new single head.
"""

import sqlalchemy as sa

from alembic import op

revision = "e070b1c2d3e4"
down_revision = "e070c1d2e3f4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "saved_jobs", sa.Column("posting_status", sa.String(10), nullable=True)
    )
    op.add_column(
        "saved_jobs",
        sa.Column("posting_checked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "saved_jobs", sa.Column("posting_closed_reason", sa.String(300), nullable=True)
    )


def downgrade() -> None:
    with op.batch_alter_table("saved_jobs") as batch:
        batch.drop_column("posting_closed_reason")
        batch.drop_column("posting_checked_at")
        batch.drop_column("posting_status")
