"""Answer once (spec 086 A): one nullable column and one new table

Revision ID: j086a1b2c3d4
Revises: i085d1a2b3c4
Create Date: 2026-12-17

- profile_wordings.choices: the choices as that site showed them (nullable
  JSON). Every old row reads null.
- profile_meaning_pairs: whether a new question means the same as one of
  the user's past answers (``same`` / ``different``) and who said so
  (``ai`` / ``you``). Never a value. Deleted with the account (CASCADE).

Only schema: no data is written, and no old row is changed or emptied.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "j086a1b2c3d4"
down_revision = "i085d1a2b3c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("profile_wordings") as batch:
        batch.add_column(sa.Column("choices", sa.JSON(), nullable=True))
    op.create_table(
        "profile_meaning_pairs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("cleaned_question", sa.String(255), nullable=False),
        sa.Column("question", sa.String(500), nullable=False, server_default=""),
        sa.Column("field_key", sa.String(80), nullable=False),
        sa.Column("verdict", sa.String(10), nullable=False),
        sa.Column("by", sa.String(4), nullable=False),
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
        sa.UniqueConstraint(
            "user_id",
            "cleaned_question",
            "field_key",
            name="uq_profile_meaning_pairs",
        ),
        sa.CheckConstraint(
            "verdict in ('same','different')", name="ck_profile_meaning_pairs_verdict"
        ),
        sa.CheckConstraint("by in ('ai','you')", name="ck_profile_meaning_pairs_by"),
    )
    op.create_index(
        "ix_profile_meaning_pairs_user_id", "profile_meaning_pairs", ["user_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_profile_meaning_pairs_user_id", "profile_meaning_pairs")
    op.drop_table("profile_meaning_pairs")
    with op.batch_alter_table("profile_wordings") as batch:
        batch.drop_column("choices")
