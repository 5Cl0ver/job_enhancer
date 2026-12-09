"""Kept answers remember the choices they were chosen from (spec 060)

Revision ID: f060a1b2c3d4
Revises: e058c3d4e5f6
Create Date: 2026-12-08

custom_answers gains what lets an answer given on one application fill the
next one, whose choices are worded differently:

- options: the list the answer was chosen from (JSON list of strings; null
  for a typed answer or one kept before this).
- widget: the kind of box it was answered in ("select", "radio"…).
- host: the site it was answered on (shown in My answers).
- seen_count: how many times the same question was answered the same way.
Additive: every existing row keeps its answer; seen_count starts at 1.
"""

import sqlalchemy as sa

from alembic import op

revision = "f060a1b2c3d4"
down_revision = "e058c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("custom_answers", sa.Column("options", sa.JSON(), nullable=True))
    op.add_column("custom_answers", sa.Column("widget", sa.String(20), nullable=True))
    op.add_column("custom_answers", sa.Column("host", sa.String(255), nullable=True))
    op.add_column(
        "custom_answers",
        sa.Column("seen_count", sa.Integer(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    with op.batch_alter_table("custom_answers") as batch:
        batch.drop_column("seen_count")
        batch.drop_column("host")
        batch.drop_column("widget")
        batch.drop_column("options")
