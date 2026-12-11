"""Shared meaning votes (072 D4)

Revision ID: e072d4a1b2c3
Revises: e071a1b2c3d4
Create Date: 2026-12-11

- meaning_votes: one person's word on which profile answer a question asks
  for, as hashes and ids only (system, label_sha, options_sha, kind, meaning,
  polarity ±1). Unique per (user, system, label_sha, options_sha, meaning);
  deleted with the account.

Note: other features add migrations in parallel (072 D2a adds a column to
fill_box_outcomes); if one lands on e071a1b2c3d4 first, re-point
``down_revision`` at the new head.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "e072d4a1b2c3"
down_revision = "e071a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "meaning_votes",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("system", sa.String(32), nullable=False),
        sa.Column("label_sha", sa.String(64), nullable=False),
        sa.Column("options_sha", sa.String(64), nullable=False, server_default=""),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("meaning", sa.String(40), nullable=False),
        sa.Column("polarity", sa.SmallInteger(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint(
            "user_id",
            "system",
            "label_sha",
            "options_sha",
            "meaning",
            name="uq_meaning_votes_user_question_meaning",
        ),
    )
    op.create_index("ix_meaning_votes_user_id", "meaning_votes", ["user_id"])
    op.create_index(
        "ix_meaning_votes_question", "meaning_votes", ["label_sha", "options_sha"]
    )
    # Supabase: every table in public gets row-level security (no policies:
    # only the backend's own role reads it).
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE meaning_votes ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_meaning_votes_question", table_name="meaning_votes")
    op.drop_index("ix_meaning_votes_user_id", table_name="meaning_votes")
    op.drop_table("meaning_votes")
