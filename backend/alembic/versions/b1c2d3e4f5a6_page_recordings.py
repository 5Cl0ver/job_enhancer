"""Saved test pages (spec 053)

Revision ID: b1c2d3e4f5a6
Revises: f8a9b0c1d2e4
Create Date: 2026-12-04

- page_recordings: real application pages recorded by Job Catcher's "Save
  this page for testing" (personal details already replaced), gzip bytes,
  owner-only to read.
Additive; downgrade drops the table.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "b1c2d3e4f5a6"
down_revision = "f8a9b0c1d2e4"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "page_recordings",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column("user_id", _UUID, sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("place", sa.String(300), nullable=False, server_default=""),
        sa.Column("job_catcher", sa.String(80), nullable=False, server_default=""),
        sa.Column("frames", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("boxes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("replaced", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("raw_size", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_page_recordings_user_id", "page_recordings", ["user_id"])
    op.create_index("ix_page_recordings_created_at", "page_recordings", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_page_recordings_created_at", table_name="page_recordings")
    op.drop_index("ix_page_recordings_user_id", table_name="page_recordings")
    op.drop_table("page_recordings")
