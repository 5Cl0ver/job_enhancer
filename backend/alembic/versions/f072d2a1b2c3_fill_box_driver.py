"""Widget drivers: which driver each box is (072 D2a)

Revision ID: f072d2a1b2c3
Revises: e071a1b2c3d4
Create Date: 2026-12-11

- fill_box_outcomes: new nullable ``driver`` (react_select | rc_select |
  workday_list | …), the widget driver Job Catcher worked a list with. A short
  id of Job Catcher's own, never a value; boxes kept before it say none.

Note: other 072 parts add migrations in parallel; if another one lands on
e071a1b2c3d4 first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa

from alembic import op

revision = "f072d2a1b2c3"
down_revision = "e071a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.add_column(sa.Column("driver", sa.String(24), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.drop_column("driver")
