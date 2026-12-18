"""Answer anywhere, learning (spec 087 PR 4, migration A): five columns and
two new tables

Revision ID: k087d4a5b6c7
Revises: j086a1b2c3d4
Create Date: 2026-12-17

- profile_meaning_pairs gains ``confirmations`` (int, 0), ``confirm_sites``
  (JSON, null: hashed company keys), ``soft``, ``card_only`` and
  ``from_ai`` (bool, false). Every old row reads the defaults.
- shared_meaning_pairs: two sanitized wordings and the counts of people who
  said same / not the same. No user id, no value.
- shared_meaning_pair_votes: one person's word on a shared pair, deleted
  with the account (CASCADE) and with its pair.

Only schema: no data is written, and no old row is changed or emptied.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "k087d4a5b6c7"
down_revision = "j086a1b2c3d4"
branch_labels = None
depends_on = None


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


def upgrade() -> None:
    with op.batch_alter_table("profile_meaning_pairs") as batch:
        batch.add_column(
            sa.Column("confirmations", sa.Integer(), nullable=False, server_default="0")
        )
        batch.add_column(sa.Column("confirm_sites", sa.JSON(), nullable=True))
        for name in ("soft", "card_only", "from_ai"):
            batch.add_column(
                sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false())
            )
    op.create_table(
        "shared_meaning_pairs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("cleaned_a", sa.String(255), nullable=False),
        sa.Column("cleaned_b", sa.String(255), nullable=False),
        sa.Column("users", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rejects", sa.Integer(), nullable=False, server_default="0"),
        *_stamps(),
        sa.UniqueConstraint("cleaned_a", "cleaned_b", name="uq_shared_meaning_pairs"),
    )
    op.create_table(
        "shared_meaning_pair_votes",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "pair_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("shared_meaning_pairs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("verdict", sa.String(10), nullable=False),
        *_stamps(),
        sa.UniqueConstraint("pair_id", "user_id", name="uq_shared_meaning_pair_votes"),
        sa.CheckConstraint(
            "verdict in ('same','different')",
            name="ck_shared_meaning_pair_votes_verdict",
        ),
    )
    op.create_index(
        "ix_shared_meaning_pair_votes_pair_id",
        "shared_meaning_pair_votes",
        ["pair_id"],
    )
    op.create_index(
        "ix_shared_meaning_pair_votes_user_id",
        "shared_meaning_pair_votes",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_shared_meaning_pair_votes_user_id", "shared_meaning_pair_votes")
    op.drop_index("ix_shared_meaning_pair_votes_pair_id", "shared_meaning_pair_votes")
    op.drop_table("shared_meaning_pair_votes")
    op.drop_table("shared_meaning_pairs")
    with op.batch_alter_table("profile_meaning_pairs") as batch:
        for name in ("from_ai", "card_only", "soft", "confirm_sites", "confirmations"):
            batch.drop_column(name)
