"""Smart boost's second look on bot results (spec 049 J)

Revision ID: e7f8a9b0c1d3
Revises: d7e9f1a3b5c8
Create Date: 2026-12-01

- scout_findings.ai_note: the AI's short note on a top result, shown as the
  AI's.
- scout_findings.ai_nudge: -1..+1, moves the result in the order only; the
  rule score never changes.
Additive, nullable.
"""

import sqlalchemy as sa

from alembic import op

revision = "e7f8a9b0c1d3"
down_revision = "d7e9f1a3b5c8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scout_findings", sa.Column("ai_note", sa.String(300)))
    op.add_column("scout_findings", sa.Column("ai_nudge", sa.SmallInteger()))


def downgrade() -> None:
    with op.batch_alter_table("scout_findings") as batch:
        batch.drop_column("ai_nudge")
        batch.drop_column("ai_note")
