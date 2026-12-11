"""Screenshots on Report a problem (spec 070 C)

Revision ID: e070c1d2e3f4
Revises: d066a1b2c3d4
Create Date: 2026-12-10

- bug_report_shots.reporter_id: who sent the screenshot with their Report a
  problem, so only they (and the owner) can open it again; NULL for the
  owner's own. Gone with the account (ON DELETE CASCADE). Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "e070c1d2e3f4"
down_revision = "d066a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("bug_report_shots") as batch:
        batch.add_column(
            sa.Column("reporter_id", postgresql.UUID(as_uuid=True), nullable=True)
        )
        batch.create_index("ix_bug_report_shots_reporter_id", ["reporter_id"])
        batch.create_foreign_key(
            "fk_bug_report_shots_reporter_id_users",
            "users",
            ["reporter_id"],
            ["id"],
            ondelete="CASCADE",
        )


def downgrade() -> None:
    with op.batch_alter_table("bug_report_shots") as batch:
        batch.drop_constraint(
            "fk_bug_report_shots_reporter_id_users", type_="foreignkey"
        )
        batch.drop_index("ix_bug_report_shots_reporter_id")
        batch.drop_column("reporter_id")
