"""Job bots: the Local companies cache (spec 046 D)

Revision ID: b3d4e5f6a7c9
Revises: b3d5e7f9a1c4
Create Date: 2026-11-30

- bot_local_cache: public answers a "Local companies" run reads (a place's
  map point, businesses near it per category, search results), kept a week
  as OpenStreetMap's usage policy asks. Keyed by place and category, never
  by user.
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "b3d4e5f6a7c9"
down_revision = "b3d5e7f9a1c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "bot_local_cache",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("key", sa.String(255), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column(
            "fetched_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("kind", "key", name="uq_bot_local_cache_kind_key"),
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE bot_local_cache ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("bot_local_cache")
