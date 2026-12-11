"""Where it's been: stage history (spec 070 A)

Revision ID: e070a1b2c3d4
Revises: e070b1c2d3e4
Create Date: 2026-12-10

- stage_changes: one row per real stage move of a saved job (and a first
  "Saved" row), with the stage names copied so a renamed or deleted stage
  still reads, what moved it (source) and why (detail). Additive; older jobs
  simply have no history until they next move.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "e070a1b2c3d4"
down_revision = "e070b1c2d3e4"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "stage_changes",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "saved_job_id",
            _UUID,
            sa.ForeignKey("saved_jobs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "from_stage_id",
            _UUID,
            sa.ForeignKey("pipeline_stages.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "to_stage_id",
            _UUID,
            sa.ForeignKey("pipeline_stages.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("from_name", sa.String(100), nullable=True),
        sa.Column("to_name", sa.String(100), nullable=True),
        sa.Column("source", sa.String(20), nullable=False),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_stage_changes_job_at", "stage_changes", ["saved_job_id", "at"])

    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE stage_changes ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_stage_changes_job_at", table_name="stage_changes")
    op.drop_table("stage_changes")
