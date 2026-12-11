"""Fills that stick: which rung wrote each box (071 A)

Revision ID: e071a1b2c3d4
Revises: e070f0a1b2c3
Create Date: 2026-12-11

- fill_box_outcomes: new nullable ``method`` (set | typed | repicked), the rung
  of Job Catcher's write ladder that put the answer in. A fixed word, never a
  value; boxes kept before it say none.

Note: other features add migrations in parallel; if another one lands on
e070f0a1b2c3 first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa

from alembic import op

revision = "e071a1b2c3d4"
down_revision = "e070f0a1b2c3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.add_column(sa.Column("method", sa.String(16), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.drop_column("method")
