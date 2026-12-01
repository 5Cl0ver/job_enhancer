"""The score's version on bot results (spec 050 C)

Revision ID: f8a9b0c1d2e4
Revises: e7f8a9b0c1d3
Create Date: 2026-12-01

- scout_findings.score_version: the rule score's version a bot result was
  scored under; open results under an older one (or none) are scored again.
Additive, nullable.
"""

import sqlalchemy as sa

from alembic import op

revision = "f8a9b0c1d2e4"
down_revision = "e7f8a9b0c1d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scout_findings", sa.Column("score_version", sa.SmallInteger()))


def downgrade() -> None:
    with op.batch_alter_table("scout_findings") as batch:
        batch.drop_column("score_version")
