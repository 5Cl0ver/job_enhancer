"""Room for every needs-look mark (spec 090): profile_answers.needs_look 20 -> 32

Revision ID: m090a1b2c3d4
Revises: l088a1b2c3d4
Create Date: 2026-12-18

The store marks a sensitive answer saved without the user's tap
``needs_look = "unconfirmed_sensitive"`` (21 characters). The column was
``String(20)``, so on Postgres that write failed: a work-rights or citizenship
answer typed on a form answered 500 and took the rest of its batch with it
(SQLite, which the tests use, never checks a length). Found on the local
Postgres run of a normal account (spec 090).

Only the column's width grows. No row, table or other column changes, and
nothing is lost: every value that fit before still fits. On Postgres, a
wider varchar is a catalogue change only. The downgrade narrows it again,
and first clears a mark that would not fit back to null (the same "nothing
to look at" every such answer had before, since none could be saved).
"""

import sqlalchemy as sa

from alembic import op

revision = "m090a1b2c3d4"
down_revision = "l088a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("profile_answers") as batch:
        batch.alter_column(
            "needs_look",
            existing_type=sa.String(20),
            type_=sa.String(32),
            existing_nullable=True,
        )


def downgrade() -> None:
    op.execute(
        "UPDATE profile_answers SET needs_look = NULL WHERE length(needs_look) > 20"
    )
    with op.batch_alter_table("profile_answers") as batch:
        batch.alter_column(
            "needs_look",
            existing_type=sa.String(32),
            type_=sa.String(20),
            existing_nullable=True,
        )
