"""More profile answers (spec 044)

Revision ID: e9f0a1b2c3d5
Revises: d8e9f0a1b2c4
Create Date: 2026-11-30

application_profiles gets the answers applications keep asking for:
- middle_name, preferred_name, preferred_last_name: one name rule, each name
  to its own box.
- email: the email applications get (null = the account's email).
- phone_country: the phone's country (ISO code, "US").
- start_date: a date ("2026-12-15") or words ("2 weeks after an offer").
- how_heard: the usual answer to "How did you hear about us?".
- over_18: 18 or older (Yes/No).
- sensitive_answers: demographics and text-message consent, each off until
  the user turns it on, with an ordered list of choices.
All nullable, null for every existing row. Additive.
"""

import sqlalchemy as sa

from alembic import op

revision = "e9f0a1b2c3d5"
down_revision = "d8e9f0a1b2c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("application_profiles") as batch:
        batch.add_column(sa.Column("middle_name", sa.String(length=100), nullable=True))
        batch.add_column(
            sa.Column("preferred_name", sa.String(length=100), nullable=True)
        )
        batch.add_column(
            sa.Column("preferred_last_name", sa.String(length=100), nullable=True)
        )
        batch.add_column(sa.Column("email", sa.String(length=320), nullable=True))
        batch.add_column(sa.Column("phone_country", sa.String(length=2), nullable=True))
        batch.add_column(sa.Column("start_date", sa.String(length=100), nullable=True))
        batch.add_column(sa.Column("how_heard", sa.String(length=100), nullable=True))
        batch.add_column(sa.Column("over_18", sa.Boolean(), nullable=True))
        batch.add_column(sa.Column("sensitive_answers", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("application_profiles") as batch:
        for name in (
            "sensitive_answers",
            "over_18",
            "how_heard",
            "start_date",
            "phone_country",
            "email",
            "preferred_last_name",
            "preferred_name",
            "middle_name",
        ):
            batch.drop_column(name)
