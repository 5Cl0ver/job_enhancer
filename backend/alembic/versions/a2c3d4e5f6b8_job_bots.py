"""Job bots: the engine's tables (spec 046 B)

Revision ID: a2c3d4e5f6b8
Revises: f1b2c3d4e5f7
Create Date: 2026-11-30

- bots: a saved hunting setup (résumé type, titles, place, pay, sources,
  limits, schedule).
- scout_drops: every job a bot run left out, with its reason (kept 90 days).
- site_health: per user and site, whether the bot can read it now.
- company_feeds: companies' public job lists on their applicant systems.
- bot_work_orders: board searches handed to Job Catcher (one row each).
- uq_scout_runs_one_bot_run: one running run per bot (partial unique index).
- scout_runs.driver ('claude' default | 'bot') + bot_id: bot runs are Scout
  runs, so they show in Scout's history and results.
- scout_findings.score_parts + flags: a bot's rule score and soft notes.
- resume_tracks.level_words: the type's own "too senior" / "fine" words.
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "a2c3d4e5f6b8"
down_revision = "f1b2c3d4e5f7"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)
_TABLES = ("bots", "scout_drops", "site_health", "company_feeds", "bot_work_orders")
_ONE_RUN = "driver = 'bot' AND status = 'running'"


def _user():
    return sa.Column(
        "user_id", _UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )


def _ts(name: str, *, now: bool = False) -> sa.Column:
    if now:
        return sa.Column(
            name,
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        )
    return sa.Column(name, sa.DateTime(timezone=True), nullable=True)


def upgrade() -> None:
    op.create_table(
        "bots",
        sa.Column("id", _UUID, primary_key=True),
        _user(),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column(
            "resume_track_id",
            _UUID,
            sa.ForeignKey("resume_tracks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("titles", sa.JSON(), nullable=False),
        sa.Column("place", sa.JSON(), nullable=True),
        sa.Column("radius", sa.Integer(), nullable=True),
        sa.Column("radius_unit", sa.String(2), nullable=False, server_default="mi"),
        sa.Column("remote", sa.String(4), nullable=False, server_default="any"),
        sa.Column("min_pay", sa.JSON(), nullable=True),
        sa.Column(
            "posted_within_days", sa.Integer(), nullable=False, server_default="7"
        ),
        sa.Column("sources", sa.JSON(), nullable=False),
        sa.Column("limits", sa.JSON(), nullable=False),
        sa.Column("schedule", sa.JSON(), nullable=False),
        sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.false()),
        _ts("last_scheduled_for"),
        _ts("last_run_at"),
        _ts("created_at", now=True),
        _ts("updated_at", now=True),
    )
    op.create_index("ix_bots_user_id", "bots", ["user_id"])

    op.create_table(
        "scout_drops",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "run_id",
            _UUID,
            sa.ForeignKey("scout_runs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _user(),
        sa.Column("source", sa.String(20), nullable=False),
        sa.Column("stage", sa.String(10), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("detail", sa.JSON(), nullable=True),
        sa.Column("title", sa.String(500), nullable=False, server_default=""),
        sa.Column("company", sa.String(255), nullable=False, server_default=""),
        sa.Column("place", sa.String(255), nullable=True),
        sa.Column("pay_text", sa.String(120), nullable=True),
        sa.Column("url", sa.String(2000), nullable=True),
        _ts("created_at", now=True),
    )
    op.create_index("ix_scout_drops_user_id", "scout_drops", ["user_id"])
    op.create_index("ix_scout_drops_run_reason", "scout_drops", ["run_id", "reason"])

    op.create_table(
        "site_health",
        sa.Column("id", _UUID, primary_key=True),
        _user(),
        sa.Column("site", sa.String(30), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="ok"),
        _ts("last_ok_at"),
        _ts("last_problem_at"),
        sa.Column("problem", sa.String(200), nullable=True),
        sa.Column("failures_in_row", sa.Integer(), nullable=False, server_default="0"),
        _ts("waiting_since"),
        sa.UniqueConstraint("user_id", "site", name="uq_site_health_user_site"),
    )
    op.create_index("ix_site_health_user_id", "site_health", ["user_id"])

    op.create_table(
        "company_feeds",
        sa.Column("id", _UUID, primary_key=True),
        _user(),
        sa.Column("company", sa.String(255), nullable=False),
        sa.Column("ats", sa.String(20), nullable=False),
        sa.Column("board", sa.String(255), nullable=False),
        sa.Column("found_from", sa.String(20), nullable=False),
        _ts("last_fetched_at"),
        sa.Column("last_status", sa.String(20), nullable=True),
        _ts("created_at", now=True),
        sa.UniqueConstraint("user_id", "ats", "board", name="uq_company_feed_board"),
    )
    op.create_index("ix_company_feeds_user_id", "company_feeds", ["user_id"])

    with op.batch_alter_table("scout_runs") as batch:
        batch.add_column(
            sa.Column("driver", sa.String(10), nullable=False, server_default="claude")
        )
        batch.add_column(sa.Column("bot_id", _UUID, nullable=True))
        batch.create_foreign_key(
            "fk_scout_runs_bot_id", "bots", ["bot_id"], ["id"], ondelete="SET NULL"
        )
        batch.create_index("ix_scout_runs_bot_id", ["bot_id"])
    # One running run per bot, held by the database.
    op.create_index(
        "uq_scout_runs_one_bot_run",
        "scout_runs",
        ["bot_id"],
        unique=True,
        postgresql_where=sa.text(_ONE_RUN),
        sqlite_where=sa.text(_ONE_RUN),
    )

    op.create_table(
        "bot_work_orders",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "run_id",
            _UUID,
            sa.ForeignKey("scout_runs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _user(),
        sa.Column("site", sa.String(20), nullable=False),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("search_url", sa.String(2000), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="queued"),
        sa.Column("why", sa.String(200), nullable=True),
        sa.Column("limits", sa.JSON(), nullable=False),
        sa.Column("counts", sa.JSON(), nullable=False),
        _ts("polled_at"),
        _ts("created_at", now=True),
        _ts("updated_at", now=True),
    )
    op.create_index("ix_bot_work_orders_run_id", "bot_work_orders", ["run_id"])
    op.create_index("ix_bot_work_orders_user_id", "bot_work_orders", ["user_id"])

    with op.batch_alter_table("scout_findings") as batch:
        batch.add_column(sa.Column("score_parts", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("flags", sa.JSON(), nullable=True))
    with op.batch_alter_table("resume_tracks") as batch:
        batch.add_column(sa.Column("level_words", sa.JSON(), nullable=True))

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    with op.batch_alter_table("resume_tracks") as batch:
        batch.drop_column("level_words")
    with op.batch_alter_table("scout_findings") as batch:
        batch.drop_column("flags")
        batch.drop_column("score_parts")
    op.drop_index("ix_bot_work_orders_user_id", table_name="bot_work_orders")
    op.drop_index("ix_bot_work_orders_run_id", table_name="bot_work_orders")
    op.drop_table("bot_work_orders")
    op.drop_index("uq_scout_runs_one_bot_run", table_name="scout_runs")
    with op.batch_alter_table("scout_runs") as batch:
        batch.drop_index("ix_scout_runs_bot_id")
        batch.drop_constraint("fk_scout_runs_bot_id", type_="foreignkey")
        batch.drop_column("bot_id")
        batch.drop_column("driver")
    op.drop_index("ix_company_feeds_user_id", table_name="company_feeds")
    op.drop_table("company_feeds")
    op.drop_index("ix_site_health_user_id", table_name="site_health")
    op.drop_table("site_health")
    op.drop_index("ix_scout_drops_run_reason", table_name="scout_drops")
    op.drop_index("ix_scout_drops_user_id", table_name="scout_drops")
    op.drop_table("scout_drops")
    op.drop_index("ix_bots_user_id", table_name="bots")
    op.drop_table("bots")
