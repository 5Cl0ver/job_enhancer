"""Résumé pieces (spec 047 A)

Revision ID: f0a1b2c3d4e6
Revises: e9f0a1b2c3d5
Create Date: 2026-11-30

- resume_blocks: the master résumé as pieces (header, openers, job headers
  and bullets, skills rows, education, certifications, projects). Facts are
  locked; bullets carry skill tags; text_hash (of the text as read) lets a
  re-read keep the user's edits instead of adding copies, and is unique per
  user so two reads at once never store a copy. edited marks pieces the user
  changed; in_master is false for an edited piece whose line left the master
  (kept aside until the user removes it).
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "f0a1b2c3d4e6"
down_revision = "e9f0a1b2c3d5"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "resume_blocks",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "source_resume_id",
            _UUID,
            sa.ForeignKey("resumes.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("section", sa.String(80), nullable=False, server_default=""),
        sa.Column("prefix", sa.String(8), nullable=False, server_default=""),
        sa.Column("role_ref", sa.String(64), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("locked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("default_on", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("edited", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("in_master", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("text_hash", sa.String(64), nullable=False),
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
        sa.UniqueConstraint("user_id", "text_hash", name="uq_resume_blocks_user_hash"),
    )
    op.create_index("ix_resume_blocks_user_id", "resume_blocks", ["user_id"])

    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE resume_blocks ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_resume_blocks_user_id", table_name="resume_blocks")
    op.drop_table("resume_blocks")
