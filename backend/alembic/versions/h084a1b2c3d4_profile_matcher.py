"""Profile matcher (spec 084, step two): shadow reports and the fill
record's field and layer

Revision ID: h084a1b2c3d4
Revises: g083a1b2c3d4
Create Date: 2026-12-16

- profile_matcher_shadow: one row per page Job Catcher filled in shadow
  mode (research D42): per box the legacy key, the new field, decision,
  layer, score and whether they agree. Never a value. Deleted with the
  account (CASCADE); rows older than 30 days go with the daily job
  profile_matcher_shadow_purge.
- fill_box_outcomes.field_key / match_layer: the catalog field (or the word
  "custom") and the match layer the new path filled a box from. Both
  nullable: every old row and every legacy-path record stays valid.

Only schema: no data is written, and no old table is changed or emptied.

Note: chained after g083a1b2c3d4 (083, the profile store); if another
migration lands on it first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "h084a1b2c3d4"
down_revision = "g083a1b2c3d4"
branch_labels = None
depends_on = None

_TABLE = "profile_matcher_shadow"


def upgrade() -> None:
    op.create_table(
        _TABLE,
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("system", sa.String(24), nullable=False),
        sa.Column("host", sa.String(255), nullable=False),
        sa.Column("extension_version", sa.String(16), nullable=False),
        sa.Column("boxes", sa.JSON(), nullable=False),
        sa.Column("boxes_seen", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("boxes_agree", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_profile_matcher_shadow_user_id", _TABLE, ["user_id"])
    op.create_index("ix_profile_matcher_shadow_created_at", _TABLE, ["created_at"])

    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.add_column(sa.Column("field_key", sa.String(80), nullable=True))
        batch.add_column(sa.Column("match_layer", sa.String(20), nullable=True))

    # Supabase: every table in public gets row-level security (no policies:
    # only the backend's own role reads it).
    if op.get_bind().dialect.name == "postgresql":
        op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    with op.batch_alter_table("fill_box_outcomes") as batch:
        batch.drop_column("match_layer")
        batch.drop_column("field_key")
    op.drop_index("ix_profile_matcher_shadow_created_at", table_name=_TABLE)
    op.drop_index("ix_profile_matcher_shadow_user_id", table_name=_TABLE)
    op.drop_table(_TABLE)
