"""Shared know-how consent and echo (spec 085-D): two nullable columns

Revision ID: i085d1a2b3c4
Revises: h084a1b2c3d4
Create Date: 2026-12-16

- fill_records.shared: whether the person shared ("Help others fill
  faster" in Job Catcher's Settings) when the record was made. Only True
  feeds shared know-how (services/fill_know_how.py); every old row reads
  null and never counts.
- fill_box_outcomes.hinted: the box was typed first because a shared
  know-how hint said so. Such a box never counts for the hint (its own
  echo); every old row reads null.

Only schema: no data is written, and no old row is changed or emptied.

Note: chained after h084a1b2c3d4 (084, the profile matcher); if another
migration lands on it first (085 C's i085c1a2b3c4), re-point
``down_revision`` at the new head.
"""

import sqlalchemy as sa

from alembic import op

revision = "i085d1a2b3c4"
down_revision = "h084a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("fill_records") as batch:
        batch.add_column(sa.Column("shared", sa.Boolean(), nullable=True))
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.add_column(sa.Column("hinted", sa.Boolean(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.drop_column("hinted")
    with op.batch_alter_table("fill_records") as batch:
        batch.drop_column("shared")
