"""Career profile store (spec 083, step one)

Revision ID: g083a1b2c3d4
Revises: f082a1b2c3d4
Create Date: 2026-12-16

- profile_custom_fields: the user's own questions and essays that fit no
  catalog field (custom.<8 chars>), unique per user.
- profile_answers: one answer per field (scope "everywhere"), or per field
  and company (scope "job"). Partial unique indexes on both dialects.
- profile_answer_history: every earlier value of an answer.
- profile_wordings: the ways a form asked a field; user_id NULL = shared
  (holds no answer).
- profile_import_runs: each dry run, import and rollback, with a report that
  holds no values.
- users.profile_store_since: when the user's data moved (set by apply,
  cleared by rollback).
- taught_fields.field_key: which field a taught box fills.

Only schema: no data is written, and no old table is changed or emptied.
The import is app code (app/profile/migrate.py), research D16.

Note: chained after f082a1b2c3d4 (082 A, browser boards); if another
migration lands on it first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "g083a1b2c3d4"
down_revision = "f082a1b2c3d4"
branch_labels = None
depends_on = None

_TABLES = (
    "profile_custom_fields",
    "profile_answers",
    "profile_answer_history",
    "profile_wordings",
    "profile_import_runs",
)
_EVERYWHERE = "scope = 'everywhere'"
_JOB = "scope = 'job'"
_MINE = "user_id IS NOT NULL"
_SHARED = "user_id IS NULL"


def _uuid() -> postgresql.UUID:
    return postgresql.UUID(as_uuid=True)


def _user(nullable: bool = False) -> sa.Column:
    return sa.Column(
        "user_id",
        _uuid(),
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=nullable,
    )


def _stamps() -> list[sa.Column]:
    return [
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    ]


def _partial(name: str, table: str, cols: list[str], where: str) -> None:
    op.create_index(
        name,
        table,
        cols,
        unique=True,
        postgresql_where=sa.text(where),
        sqlite_where=sa.text(where),
    )


def upgrade() -> None:
    op.create_table(
        "profile_custom_fields",
        sa.Column("id", _uuid(), primary_key=True),
        _user(),
        sa.Column("key", sa.String(40), nullable=False),
        sa.Column("label", sa.String(500), nullable=False),
        sa.Column("type", sa.String(16), nullable=False),
        sa.Column("reuse", sa.String(10), nullable=False),
        sa.Column("sensitive", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("options", sa.JSON(), nullable=True),
        sa.Column("created_from", sa.String(10), nullable=False),
        sa.Column("merged_into", sa.String(80), nullable=True),
        *_stamps(),
        sa.UniqueConstraint("user_id", "key", name="uq_profile_custom_fields_key"),
    )
    op.create_index(
        "ix_profile_custom_fields_user_id", "profile_custom_fields", ["user_id"]
    )

    op.create_table(
        "profile_answers",
        sa.Column("id", _uuid(), primary_key=True),
        _user(),
        sa.Column("field_key", sa.String(80), nullable=False),
        sa.Column("scope", sa.String(10), nullable=False, server_default="everywhere"),
        sa.Column(
            "saved_job_id",
            _uuid(),
            sa.ForeignKey("saved_jobs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("company_key", sa.String(255), nullable=True),
        sa.Column("value", sa.JSON(), nullable=True),
        sa.Column("value_text", sa.Text(), nullable=True),
        sa.Column("source", sa.String(12), nullable=False),
        sa.Column("source_detail", sa.String(300), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("needs_look", sa.String(20), nullable=True),
        sa.Column("options", sa.JSON(), nullable=True),
        sa.Column("widget", sa.String(20), nullable=True),
        sa.Column("use_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("seen_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("forgotten_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("legacy_keys", sa.JSON(), nullable=False, server_default="[]"),
        *_stamps(),
        sa.CheckConstraint(
            "scope in ('everywhere','job')", name="ck_profile_answers_scope"
        ),
        sa.CheckConstraint(
            "scope = 'everywhere' OR company_key IS NOT NULL",
            name="ck_profile_answers_job_company",
        ),
    )
    _partial(
        "uq_profile_answers_everywhere",
        "profile_answers",
        ["user_id", "field_key"],
        _EVERYWHERE,
    )
    _partial(
        "uq_profile_answers_job",
        "profile_answers",
        ["user_id", "field_key", "company_key"],
        _JOB,
    )
    op.create_index(
        "ix_profile_answers_user_updated",
        "profile_answers",
        ["user_id", "updated_at"],
    )

    op.create_table(
        "profile_answer_history",
        sa.Column("id", _uuid(), primary_key=True),
        sa.Column(
            "answer_id",
            _uuid(),
            sa.ForeignKey("profile_answers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _user(),
        sa.Column("old_value", sa.JSON(), nullable=True),
        sa.Column("old_value_text", sa.Text(), nullable=True),
        sa.Column("old_source", sa.String(12), nullable=True),
        sa.Column("new_value", sa.JSON(), nullable=True),
        sa.Column("new_source", sa.String(12), nullable=True),
        sa.Column("changed_by", sa.String(12), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_profile_answer_history_answer_id", "profile_answer_history", ["answer_id"]
    )

    op.create_table(
        "profile_wordings",
        sa.Column("id", _uuid(), primary_key=True),
        _user(nullable=True),
        sa.Column("cleaned", sa.String(255), nullable=False),
        sa.Column("original", sa.String(500), nullable=False),
        sa.Column("field_key", sa.String(80), nullable=False),
        sa.Column("lang", sa.String(8), nullable=False, server_default="en"),
        sa.Column("linked_by", sa.String(10), nullable=False),
        sa.Column("from_form", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("sites_seen", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("times_seen", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("people", sa.Integer(), nullable=True),
        *_stamps(),
    )
    _partial(
        "uq_profile_wordings_user", "profile_wordings", ["user_id", "cleaned"], _MINE
    )
    _partial("uq_profile_wordings_shared", "profile_wordings", ["cleaned"], _SHARED)
    op.create_index("ix_profile_wordings_field_key", "profile_wordings", ["field_key"])

    op.create_table(
        "profile_import_runs",
        sa.Column("id", _uuid(), primary_key=True),
        _user(nullable=True),
        sa.Column("mode", sa.String(8), nullable=False),
        sa.Column("catalog_version", sa.Integer(), nullable=False),
        sa.Column("code_version", sa.String(40), nullable=False),
        sa.Column("counts", sa.JSON(), nullable=False),
        sa.Column("report", sa.JSON(), nullable=False),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
    )
    op.create_index(
        "ix_profile_import_runs_user_id", "profile_import_runs", ["user_id"]
    )

    with op.batch_alter_table("users") as batch:
        batch.add_column(
            sa.Column("profile_store_since", sa.DateTime(timezone=True), nullable=True)
        )
    with op.batch_alter_table("taught_fields") as batch:
        batch.add_column(sa.Column("field_key", sa.String(80), nullable=True))

    # Supabase: every table in public gets row-level security (no policies:
    # only the backend's own role reads it).
    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    with op.batch_alter_table("taught_fields") as batch:
        batch.drop_column("field_key")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("profile_store_since")
    op.drop_index("ix_profile_import_runs_user_id", table_name="profile_import_runs")
    op.drop_table("profile_import_runs")
    op.drop_index("ix_profile_wordings_field_key", table_name="profile_wordings")
    op.drop_index("uq_profile_wordings_shared", table_name="profile_wordings")
    op.drop_index("uq_profile_wordings_user", table_name="profile_wordings")
    op.drop_table("profile_wordings")
    op.drop_index(
        "ix_profile_answer_history_answer_id", table_name="profile_answer_history"
    )
    op.drop_table("profile_answer_history")
    op.drop_index("ix_profile_answers_user_updated", table_name="profile_answers")
    op.drop_index("uq_profile_answers_job", table_name="profile_answers")
    op.drop_index("uq_profile_answers_everywhere", table_name="profile_answers")
    op.drop_table("profile_answers")
    op.drop_index(
        "ix_profile_custom_fields_user_id", table_name="profile_custom_fields"
    )
    op.drop_table("profile_custom_fields")
