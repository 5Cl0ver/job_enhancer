"""Undo brings an email update back (spec 066)

Revision ID: d066a1b2c3d4
Revises: c060t1r2u3t4
Create Date: 2026-12-10

- detected_events.before_move: what Undo puts back (the update's status
  before the user approved or answered it, and the job's applied date
  before the move). Additive; NULL for older rows.
"""

import sqlalchemy as sa

from alembic import op

revision = "d066a1b2c3d4"
down_revision = "c060t1r2u3t4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("detected_events", sa.Column("before_move", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("detected_events") as batch:
        batch.drop_column("before_move")
