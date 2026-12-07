"""The profile's phone type (spec 056)

Revision ID: f7a1c3e5b9d2
Revises: c2d3e4f5a6b7
Create Date: 2026-12-07

- application_profiles.phone_type: "mobile" | "home" | "work", what Job
  Catcher picks in a "Phone Device Type" list. Null: mobile (as before).
Additive and nullable; downgrade drops the column.
"""

import sqlalchemy as sa

from alembic import op

revision = "f7a1c3e5b9d2"
down_revision = "c2d3e4f5a6b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "application_profiles", sa.Column("phone_type", sa.String(10), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("application_profiles", "phone_type")
