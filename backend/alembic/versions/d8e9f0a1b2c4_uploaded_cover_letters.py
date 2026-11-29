"""A cover letter uploaded as a file (spec 042)

Revision ID: d8e9f0a1b2c4
Revises: c7d8e9f0a1b3
Create Date: 2026-11-28

- generated_documents.file_data / file_name / file_mime: the user's own
  cover letter file (PDF or Word), kept and attached as it is. Null for
  every existing row (written letters, their PDF drawn on demand).
Additive.
"""

import sqlalchemy as sa

from alembic import op

revision = "d8e9f0a1b2c4"
down_revision = "c7d8e9f0a1b3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("generated_documents") as batch:
        batch.add_column(sa.Column("file_data", sa.LargeBinary(), nullable=True))
        batch.add_column(sa.Column("file_name", sa.String(length=255), nullable=True))
        batch.add_column(sa.Column("file_mime", sa.String(length=100), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("generated_documents") as batch:
        batch.drop_column("file_mime")
        batch.drop_column("file_name")
        batch.drop_column("file_data")
