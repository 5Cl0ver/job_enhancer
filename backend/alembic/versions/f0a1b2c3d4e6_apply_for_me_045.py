"""Apply for me: runs the app drives, no AI (spec 045)

Revision ID: f0a1b2c3d4e6
Revises: e9f0a1b2c3d5
Create Date: 2026-11-30

- apply_runs.driver: "claude" (Apply with Claude, every run so far) or "app"
  (Apply for me). Not null, "claude" for every existing row.
- apply_runs.drive: an app run's own state (files, steps, final check).
  Nullable, null on Claude runs.
- saved_jobs.applied_receipt: how the app knows it was sent (time, the
  site's confirmation words, the run). Nullable.
- uq_apply_runs_one_open is rebuilt to count the two new open statuses
  "prepare" and "final_check" (one open run per user, held by the database).
Additive.
"""

import sqlalchemy as sa

from alembic import op

revision = "f0a1b2c3d4e6"
down_revision = "e9f0a1b2c3d5"
branch_labels = None
depends_on = None

# Frozen copies (a migration never changes with the app's code).
_OPEN_BEFORE = (
    "status IN ('waiting', 'reading', 'questions', 'writing', 'resume_review', "
    "'filling', 'needs_you', 'review', 'submitting')"
)
_OPEN = (
    "status IN ('waiting', 'reading', 'questions', 'writing', 'resume_review', "
    "'filling', 'needs_you', 'review', 'submitting', 'prepare', 'final_check')"
)


def _one_open(where: str) -> None:
    op.create_index(
        "uq_apply_runs_one_open",
        "apply_runs",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text(where),
        sqlite_where=sa.text(where),
    )


def upgrade() -> None:
    op.add_column(
        "apply_runs",
        sa.Column(
            "driver", sa.String(length=10), nullable=False, server_default="claude"
        ),
    )
    op.add_column("apply_runs", sa.Column("drive", sa.JSON(), nullable=True))
    op.add_column("saved_jobs", sa.Column("applied_receipt", sa.JSON(), nullable=True))
    op.drop_index("uq_apply_runs_one_open", table_name="apply_runs")
    _one_open(_OPEN)


def downgrade() -> None:
    # Every open app run ends as stopped: without the driver column it would
    # look like a Claude run (and one in a new status would break the old
    # index).
    op.execute(
        f"UPDATE apply_runs SET status = 'stopped' WHERE driver = 'app' AND {_OPEN}"
    )
    op.drop_index("uq_apply_runs_one_open", table_name="apply_runs")
    _one_open(_OPEN_BEFORE)
    with op.batch_alter_table("saved_jobs") as batch:
        batch.drop_column("applied_receipt")
    with op.batch_alter_table("apply_runs") as batch:
        batch.drop_column("drive")
        batch.drop_column("driver")
