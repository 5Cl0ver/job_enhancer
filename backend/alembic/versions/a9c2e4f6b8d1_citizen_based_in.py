"""Citizenship and where the user lives (spec 057)

Revision ID: a9c2e4f6b8d1
Revises: e058a1b2c3d4
Create Date: 2026-12-07

- application_profiles.citizen: a citizen of the profile's country
  (Yes / No / unanswered).
- application_profiles.based_in_country: lives in the profile's country
  (Yes / No / unanswered: the address's country says so).
Job Catcher answers "Are you a U.S. citizen?" and "Are you based in the
U.S.?" from them. Additive and nullable; downgrade drops both columns.
"""

import sqlalchemy as sa

from alembic import op

revision = "a9c2e4f6b8d1"
down_revision = "e058a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "application_profiles", sa.Column("citizen", sa.Boolean(), nullable=True)
    )
    op.add_column(
        "application_profiles",
        sa.Column("based_in_country", sa.Boolean(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("application_profiles", "based_in_country")
    op.drop_column("application_profiles", "citizen")
