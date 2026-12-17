"""Work experience (spec 085 part C): answers kept per past job

Revision ID: i085c1a2b3c4
Revises: h084a1b2c3d4
Create Date: 2026-12-16

- work_follow_ups: one row per (user, past job): "Reason for leaving",
  "Supervisor", "Supervisor's phone" and "May we contact?" as the user
  answered them once, for that job only. Deleted with the account (CASCADE).

Only schema: one new table. No data is written, and no old table is changed
or emptied.

Note: chained after h084a1b2c3d4 (084, the profile matcher); if another
migration lands on it first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "i085c1a2b3c4"
down_revision = "h084a1b2c3d4"
branch_labels = None
depends_on = None

_TABLE = "work_follow_ups"


def upgrade() -> None:
    op.create_table(
        _TABLE,
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("job_key", sa.String(255), nullable=False),
        sa.Column("job_label", sa.String(300), nullable=False, server_default=""),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("user_id", "job_key", name="uq_work_follow_ups_user_job"),
    )
    op.create_index("ix_work_follow_ups_user_id", _TABLE, ["user_id"])

    # Supabase: every table in public gets row-level security (no policies:
    # only the backend's own role reads it).
    if op.get_bind().dialect.name == "postgresql":
        op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_work_follow_ups_user_id", table_name=_TABLE)
    op.drop_table(_TABLE)
