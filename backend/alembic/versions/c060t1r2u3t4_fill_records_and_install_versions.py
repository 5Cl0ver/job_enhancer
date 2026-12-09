"""Fill records and install version history (spec 060 C, "Truth")

Revision ID: c060t1r2u3t4
Revises: f060a1b2c3d4
Create Date: 2026-12-08

- fill_records: one row per Fill press of one step: which system, which
  Job Catcher version, and counts of what happened. Unique per
  (user, install, client record id), so a record sent twice is kept once.
- fill_box_outcomes: one row per box of a record: its meaning id, its kind,
  where the answer came from and what happened. Never a value, a label or a
  question.
- extension_install_versions: every version an install has run, with when it
  was first seen (extension_installs keeps only the current one).
Additive; self-contained (no data moved).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "c060t1r2u3t4"
down_revision = "f060a1b2c3d4"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)
_TABLES = ("fill_records", "fill_box_outcomes", "extension_install_versions")


def _count(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), nullable=False, server_default="0")


def upgrade() -> None:
    op.create_table(
        "fill_records",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("install_id", sa.String(64), nullable=False),
        sa.Column("client_record_id", sa.String(64), nullable=False),
        sa.Column("version", sa.String(32), nullable=False),
        sa.Column(
            "saved_job_id",
            _UUID,
            sa.ForeignKey("saved_jobs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "job_confidence", sa.String(16), nullable=False, server_default="none"
        ),
        sa.Column("system", sa.String(32), nullable=False),
        sa.Column("host", sa.String(255), nullable=False),
        _count("step_index"),
        sa.Column("step_kind", sa.String(16), nullable=False, server_default="other"),
        sa.Column("trigger", sa.String(16), nullable=False, server_default="press"),
        _count("duration_ms"),
        _count("boxes_seen"),
        _count("answer_known"),
        _count("verified"),
        _count("did_not_stick"),
        _count("invalid"),
        _count("left_for_user"),
        _count("left_unsure"),
        _count("changed_by_user"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint(
            "user_id",
            "install_id",
            "client_record_id",
            name="uq_fill_records_install_client",
        ),
    )
    op.create_index(
        "ix_fill_records_user_created", "fill_records", ["user_id", "created_at"]
    )

    op.create_table(
        "fill_box_outcomes",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "fill_record_id",
            _UUID,
            sa.ForeignKey("fill_records.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _count("position"),
        sa.Column("meaning", sa.String(40), nullable=False),
        sa.Column("widget", sa.String(16), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("outcome", sa.String(24), nullable=False),
        sa.Column("reason_code", sa.String(32), nullable=True),
    )
    op.create_index(
        "ix_fill_box_outcomes_record",
        "fill_box_outcomes",
        ["fill_record_id", "position"],
    )

    op.create_table(
        "extension_install_versions",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("install_id", sa.String(64), nullable=False),
        sa.Column("version", sa.String(32), nullable=False),
        sa.Column(
            "first_seen_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint(
            "user_id",
            "install_id",
            "version",
            name="uq_extension_install_versions_install_version",
        ),
    )
    op.create_index(
        "ix_extension_install_versions_user_id",
        "extension_install_versions",
        ["user_id"],
    )

    # Like every user table: only the backend's own connection reads these.
    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index(
        "ix_extension_install_versions_user_id",
        table_name="extension_install_versions",
    )
    op.drop_table("extension_install_versions")
    op.drop_index("ix_fill_box_outcomes_record", table_name="fill_box_outcomes")
    op.drop_table("fill_box_outcomes")
    op.drop_index("ix_fill_records_user_created", table_name="fill_records")
    op.drop_table("fill_records")
