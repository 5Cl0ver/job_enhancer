"""Smart boost: the optional AI layer (spec 049 I)

Revision ID: d6e7f8a9b0c2
Revises: c4e5f6a7b8d0
Create Date: 2026-12-01

- users.smart_boost (off by default) + users.smart_boost_consented_at: the
  person's own switch, and when they agreed to what is sent to NVIDIA.
- ai_cache: Smart boost answers kept 7 days, keyed on a hash of the helper
  and its PII-stripped input (no user id).
Additive.
"""

import sqlalchemy as sa

from alembic import op

revision = "d6e7f8a9b0c2"
down_revision = "c4e5f6a7b8d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "smart_boost", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column(
        "users",
        sa.Column("smart_boost_consented_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "ai_cache",
        sa.Column(
            "id",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            primary_key=True,
            autoincrement=True,
        ),
        sa.Column("helper", sa.String(32), nullable=False),
        sa.Column("model", sa.String(128), nullable=False),
        sa.Column("input_hash", sa.String(64), nullable=False),
        sa.Column("output", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("helper", "input_hash", name="uq_ai_cache_helper_input"),
    )
    op.create_index("ix_ai_cache_expires_at", "ai_cache", ["expires_at"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE ai_cache ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_ai_cache_expires_at", table_name="ai_cache")
    op.drop_table("ai_cache")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("smart_boost_consented_at")
        batch.drop_column("smart_boost")
