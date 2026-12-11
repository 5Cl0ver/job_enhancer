"""Forward your job emails (spec 070)

Revision ID: e070f0a1b2c3
Revises: d066a1b2c3d4
Create Date: 2026-12-10

- email_forwards: new, one private forwarding address per user (a random,
  rotatable token), when the last email came and what became of it.
- detected_events: email_account_id becomes nullable and a new
  email_forward_id says the update came from a forwarded email; unique
  (email_forward_id, logical_key) stores each forwarded email once.

Downgrade deletes the forwarded updates (they have no inbox to point at)
before email_account_id is NOT NULL again.

Note: other features add migrations in parallel; if another one lands on
d066a1b2c3d4 first, re-point ``down_revision`` at the new head.
"""

import sqlalchemy as sa

from alembic import op

revision = "e070f0a1b2c3"
down_revision = "d066a1b2c3d4"
branch_labels = None
depends_on = None

_FK = "fk_detected_events_email_forward_id"


def _dialect() -> str:
    # Works offline too (``--sql``), unlike op.get_bind().
    return op.get_context().dialect.name


def upgrade() -> None:
    op.create_table(
        "email_forwards",
        sa.Column("id", sa.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            sa.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("token", sa.String(32), nullable=False, unique=True),
        sa.Column("auto_move", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("last_received_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_result", sa.String(20), nullable=True),
        sa.Column("received_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("confirm_code", sa.String(40), nullable=True),
        sa.Column("confirm_link", sa.String(500), nullable=True),
        sa.Column("confirm_from", sa.String(255), nullable=True),
        sa.Column("confirm_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    # Deny-all to the public/anon role, like every other table; the backend's
    # role bypasses it. Skipped on SQLite (tests).
    if _dialect() == "postgresql":
        op.execute("ALTER TABLE email_forwards ENABLE ROW LEVEL SECURITY")

    with op.batch_alter_table("detected_events") as batch:
        batch.alter_column(
            "email_account_id", existing_type=sa.UUID(as_uuid=True), nullable=True
        )
        batch.add_column(
            sa.Column("email_forward_id", sa.UUID(as_uuid=True), nullable=True)
        )
        batch.create_foreign_key(
            _FK, "email_forwards", ["email_forward_id"], ["id"], ondelete="CASCADE"
        )
        batch.create_unique_constraint(
            "uq_detected_event_forward", ["email_forward_id", "logical_key"]
        )


def downgrade() -> None:
    op.execute("DELETE FROM detected_events WHERE email_account_id IS NULL")
    with op.batch_alter_table("detected_events") as batch:
        batch.drop_constraint("uq_detected_event_forward", type_="unique")
        batch.drop_constraint(_FK, type_="foreignkey")
        batch.drop_column("email_forward_id")
        batch.alter_column(
            "email_account_id", existing_type=sa.UUID(as_uuid=True), nullable=False
        )
    op.drop_table("email_forwards")
