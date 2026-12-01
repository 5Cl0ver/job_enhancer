"""Job bots experience + morning summary (spec 046 E)

Revision ID: c5e7a9b1d3f6
Revises: b3d5e7f9a1c4
Create Date: 2026-11-30

- bots.rules: rules the user added from the Filtered-out bin or a skip
  suggestion (excluded words, skipped companies, dismissed suggestions).
- scout_findings.skip_reason: why the user skipped a job (a reason chip).
- notify_prefs: when and how the morning summary goes out, per user.
- push_subscriptions: each device that said yes to web push.
Additive.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "c5e7a9b1d3f6"
down_revision = "b3d5e7f9a1c4"
branch_labels = None
depends_on = None

_UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column("bots", sa.Column("rules", sa.JSON(), nullable=True))
    op.add_column(
        "scout_findings", sa.Column("skip_reason", sa.String(20), nullable=True)
    )
    op.create_table(
        "notify_prefs",
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("digest_time", sa.String(5), nullable=False, server_default="08:00"),
        sa.Column("tz", sa.String(64), nullable=False, server_default="UTC"),
        sa.Column("push_on", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("email_on", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("last_sent_on", sa.Date(), nullable=True),
        sa.Column("last_sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_table(
        "push_subscriptions",
        sa.Column("id", _UUID, primary_key=True),
        sa.Column(
            "user_id",
            _UUID,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh", sa.String(200), nullable=False),
        sa.Column("auth", sa.String(100), nullable=False),
        sa.Column("label", sa.String(60), nullable=True),
        sa.Column("failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("last_ok_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
    )
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"])
    if op.get_bind().dialect.name == "postgresql":
        # Owner-only data, like every other table (Supabase RLS on, no policy:
        # only the server's own role reads it).
        op.execute("ALTER TABLE notify_prefs ENABLE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_push_subscriptions_user_id", table_name="push_subscriptions")
    op.drop_table("push_subscriptions")
    op.drop_table("notify_prefs")
    with op.batch_alter_table("scout_findings") as batch:
        batch.drop_column("skip_reason")
    with op.batch_alter_table("bots") as batch:
        batch.drop_column("rules")
