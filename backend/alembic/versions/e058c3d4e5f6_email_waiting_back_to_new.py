"""Email updates: waiting updates back in New (spec 058 E2 fix)

Revision ID: e058c3d4e5f6
Revises: a9c2e4f6b8d1
Create Date: 2026-12-07

The first New/Done backfill (e058b2c3d4e5) put pending confirmations
("move to Applied?") under Done, though they still wait for the user's
click. This moves those back to New: only pending "applied" updates on a
saved job whose card is not yet at that stage or later (a card already
there or further needs no click). Nothing else is touched; nothing deleted.
Data only; downgrade leaves the rows as they are.
"""

from alembic import op

revision = "e058c3d4e5f6"
down_revision = "a9c2e4f6b8d1"
branch_labels = None
depends_on = None

# The card's stage order (-1: not on the board yet) is below the stage the
# email would move it to.
WAITING = """
detected_events.status = 'pending'
AND detected_events.event_type = 'applied'
AND detected_events.cleared_at IS NOT NULL
AND detected_events.saved_job_id IS NOT NULL
AND EXISTS (
    SELECT 1 FROM pipeline_stages target
    WHERE target.user_id = detected_events.user_id
      AND target.name = detected_events.target_stage
      AND target.sort_order > COALESCE((
          SELECT card.sort_order FROM saved_jobs job
          JOIN pipeline_stages card ON card.id = job.pipeline_stage_id
          WHERE job.id = detected_events.saved_job_id
      ), -1)
)
"""


def upgrade() -> None:
    op.execute(f"UPDATE detected_events SET cleared_at = NULL WHERE {WAITING}")


def downgrade() -> None:
    pass
