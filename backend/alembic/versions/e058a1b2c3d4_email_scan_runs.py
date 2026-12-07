"""Email checks the server finishes by itself (spec 058 E1)

Revision ID: e058a1b2c3d4
Revises: f7a1c3e5b9d2
Create Date: 2026-12-07

- email_scan_runs: one "Check email" / "Look further back" run, its state,
  heartbeat, claim token (which server works it), counts and (look-back
  only) its own cursors. A partial unique
  index allows one queued/running run per account.
- detected_events.scan_run_id: the run that found the email (nullable,
  ON DELETE SET NULL).
- email_accounts.rules_version: the sorting rules the inbox was last read
  with (nullable).
Additive; downgrade drops all three.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "e058a1b2c3d4"
down_revision = "f7a1c3e5b9d2"
branch_labels = None
depends_on = None

_ACTIVE = sa.text("state IN ('queued', 'running')")


def upgrade() -> None:
    op.create_table(
        "email_scan_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "account_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("email_accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("state", sa.String(20), nullable=False),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("passes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("read_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("found", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("moved", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("stop_reason", sa.String(30), nullable=True),
        sa.Column("error_text", sa.Text(), nullable=True),
        sa.Column("window_days", sa.Integer(), nullable=True),
        sa.Column("cursor", sa.JSON(), nullable=True),
        sa.Column("claim_token", sa.String(32), nullable=True),
    )
    op.create_index(
        "uq_email_scan_runs_one_active",
        "email_scan_runs",
        ["account_id"],
        unique=True,
        postgresql_where=_ACTIVE,
        sqlite_where=_ACTIVE,
    )
    op.create_index(
        "ix_email_scan_runs_account_started",
        "email_scan_runs",
        ["account_id", "started_at"],
    )
    with op.batch_alter_table("detected_events") as batch:
        batch.add_column(
            sa.Column("scan_run_id", postgresql.UUID(as_uuid=True), nullable=True)
        )
        batch.create_foreign_key(
            "fk_detected_events_scan_run",
            "email_scan_runs",
            ["scan_run_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.add_column(
        "email_accounts", sa.Column("rules_version", sa.Integer(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("email_accounts", "rules_version")
    with op.batch_alter_table("detected_events") as batch:
        batch.drop_constraint("fk_detected_events_scan_run", type_="foreignkey")
        batch.drop_column("scan_run_id")
    op.drop_index("ix_email_scan_runs_account_started", table_name="email_scan_runs")
    op.drop_index("uq_email_scan_runs_one_active", table_name="email_scan_runs")
    op.drop_table("email_scan_runs")
