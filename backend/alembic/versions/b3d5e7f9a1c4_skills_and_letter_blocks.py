"""Skills I have + letter pieces (spec 047 C)

Revision ID: b3d5e7f9a1c4
Revises: f1b2c3d4e5f7
Create Date: 2026-11-30

- skill_inventory: the user's answer for a skill a posting asked for (have,
  some, no), one row per user and skill, so it is asked only once.
- letter_blocks: the user's own cover-letter pieces (hooks, stories with
  skill tags, closes) the letter builder puts together.
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "b3d5e7f9a1c4"
down_revision = "f1b2c3d4e5f7"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def _times(*, created: bool) -> list[sa.Column]:
    cols = [
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        )
    ]
    if created:
        cols.insert(
            0,
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
        )
    return cols


def _user() -> sa.Column:
    return sa.Column(
        "user_id", _UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "skill_inventory",
        sa.Column("id", _UUID, primary_key=True),
        _user(),
        sa.Column("skill", sa.String(40), nullable=False),
        sa.Column("level", sa.String(10), nullable=False),
        *_times(created=False),
        sa.UniqueConstraint("user_id", "skill", name="uq_skill_inventory_user_skill"),
    )
    op.create_index("ix_skill_inventory_user_id", "skill_inventory", ["user_id"])

    op.create_table(
        "letter_blocks",
        sa.Column("id", _UUID, primary_key=True),
        _user(),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("title", sa.String(80), nullable=False, server_default=""),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        *_times(created=True),
    )
    op.create_index("ix_letter_blocks_user_id", "letter_blocks", ["user_id"])

    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE skill_inventory ENABLE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE letter_blocks ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_letter_blocks_user_id", table_name="letter_blocks")
    op.drop_table("letter_blocks")
    op.drop_index("ix_skill_inventory_user_id", table_name="skill_inventory")
    op.drop_table("skill_inventory")
