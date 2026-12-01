"""Bots learn from keeps and applies: shared title links (spec 049 G)

Revision ID: d5f6a7b8c9e1
Revises: c4e5f6a7b8d0
Create Date: 2026-12-01

- title_links: anonymous pairs of job titles (searched → kept) per field,
  with keep and apply counts and a 62-bit sketch of keyed hashes (a lower
  bound on distinct people). No user ids, no job text.
- scout_findings.linked: whether a find's keep / apply was counted into
  title_links (0 not yet, 1 keep, 3 keep and apply, 4 nothing to link).
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "d5f6a7b8c9e1"
down_revision = "c4e5f6a7b8d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "title_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("field", sa.String(80), nullable=False, server_default=""),
        sa.Column("title_a", sa.String(100), nullable=False),
        sa.Column("title_b", sa.String(100), nullable=False),
        sa.Column("keeps", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("applies", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("people_sketch", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("field", "title_a", "title_b", name="uq_title_links_pair"),
    )
    op.create_index("ix_title_links_title_b", "title_links", ["title_b"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE title_links ENABLE ROW LEVEL SECURITY")
    with op.batch_alter_table("scout_findings") as batch:
        batch.add_column(
            sa.Column("linked", sa.SmallInteger(), nullable=False, server_default="0")
        )


def downgrade() -> None:
    with op.batch_alter_table("scout_findings") as batch:
        batch.drop_column("linked")
    op.drop_index("ix_title_links_title_b", table_name="title_links")
    op.drop_table("title_links")
