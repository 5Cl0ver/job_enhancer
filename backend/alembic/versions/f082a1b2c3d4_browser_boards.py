"""Job boards in your browser (spec 082 A)

Revision ID: f082a1b2c3d4
Revises: e072d4a1b2c3
Create Date: 2026-12-13

- users.browser_boards: the account switch for Indeed, ZipRecruiter and
  LinkedIn through Job Catcher. Off for everyone, existing accounts included
  (owner's decision); bots keep their own board choices.
- users.browser_boards_notice: the one-time note "Job boards in your browser
  are now off". Backfilled true for accounts with a bot that had a board on.
- Open board work orders (queued, working, waiting) end as skipped, "Job
  boards in your browser are off", so the bot sweep finishes their runs.

Note: chained after e072d4a1b2c3 (072 D4, meaning_votes); if another
migration lands on it first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa

from alembic import op

revision = "f082a1b2c3d4"
down_revision = "e072d4a1b2c3"
branch_labels = None
depends_on = None

_BOARDS = ("indeed", "ziprecruiter", "linkedin")


def _board_on(dialect: str) -> str:
    if dialect == "postgresql":
        return " OR ".join(f"(sources->>'{b}') = 'true'" for b in _BOARDS)
    return " OR ".join(f"json_extract(sources, '$.{b}') = 1" for b in _BOARDS)


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(
            sa.Column(
                "browser_boards",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch.add_column(
            sa.Column(
                "browser_boards_notice",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
    dialect = op.get_context().dialect.name
    true = "true" if dialect == "postgresql" else "1"
    op.execute(
        f"UPDATE users SET browser_boards_notice = {true} WHERE id IN "
        f"(SELECT user_id FROM bots WHERE {_board_on(dialect)})"
    )
    boards = ", ".join(f"'{b}'" for b in _BOARDS)
    op.execute(
        "UPDATE bot_work_orders SET status = 'skipped', "
        "why = 'Job boards in your browser are off' "
        f"WHERE site IN ({boards}) AND status IN ('queued', 'working', 'waiting')"
    )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("browser_boards_notice")
        batch.drop_column("browser_boards")
