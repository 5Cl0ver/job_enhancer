"""AI page maps (spec 087 PR 6): one new table

Revision ID: k087f6a1b2c3
Revises: j086a1b2c3d4
Create Date: 2026-12-17

- fill_maps: what a box on a site asks for, as an AI page map read it, per
  user (a card until they confirm it) or shared (no user: a count of the
  people who agree, filled only after the owner promotes it). A hashed
  fingerprint and a field key, never a value or a page id. A user's rows
  are deleted with the account (CASCADE).

Only schema: no data is written, and no old row is changed or emptied.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "k087f6a1b2c3"
down_revision = "j086a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fill_maps",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("scope", sa.String(80), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("key", sa.String(40), nullable=False),
        sa.Column("widget", sa.String(24), nullable=False, server_default="unknown"),
        sa.Column("label", sa.String(300), nullable=False, server_default=""),
        sa.Column("confirmed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("rejected", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("promoted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("agree", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("fails", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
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
    )
    op.create_index("ix_fill_maps_user_id", "fill_maps", ["user_id"])
    op.create_index(
        "ix_fill_maps_scope_fingerprint", "fill_maps", ["scope", "fingerprint"]
    )
    op.create_index(
        "uq_fill_maps_mine",
        "fill_maps",
        ["user_id", "scope", "fingerprint"],
        unique=True,
        postgresql_where=sa.text("user_id IS NOT NULL"),
        sqlite_where=sa.text("user_id IS NOT NULL"),
    )
    op.create_index(
        "uq_fill_maps_shared",
        "fill_maps",
        ["scope", "fingerprint", "key"],
        unique=True,
        postgresql_where=sa.text("user_id IS NULL"),
        sqlite_where=sa.text("user_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_fill_maps_shared", "fill_maps")
    op.drop_index("uq_fill_maps_mine", "fill_maps")
    op.drop_index("ix_fill_maps_scope_fingerprint", "fill_maps")
    op.drop_index("ix_fill_maps_user_id", "fill_maps")
    op.drop_table("fill_maps")
