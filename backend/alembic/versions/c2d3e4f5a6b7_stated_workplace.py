"""A page's own workplace field (spec 055)

Revision ID: c2d3e4f5a6b7
Revises: b1c2d3e4f5a6
Create Date: 2026-12-06

- job_listings.stated_workplace: "remote" | "hybrid" | "onsite" as the job
  page's own field said it ("Work Pattern: Hybrid", LinkedIn's "On-site"
  pill), read by Job Catcher. Null: the page didn't say (or saved before 055).
  The listing's ``workplace`` reading uses it (app/services/workplace.py).
Additive and nullable; downgrade drops the column.
"""

import sqlalchemy as sa

from alembic import op

revision = "c2d3e4f5a6b7"
down_revision = "b1c2d3e4f5a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "job_listings", sa.Column("stated_workplace", sa.String(10), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("job_listings", "stated_workplace")
