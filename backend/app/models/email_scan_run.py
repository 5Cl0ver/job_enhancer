"""EmailScanRun ORM model — one "Check email" (or "Look further back") run.

A run belongs to the server, not to the page that started it: the server
works through it in small steps, committing found emails and cursors after
each one, and saves a heartbeat. A restart leaves the run "running" with an
old heartbeat (or "queued" after a graceful stop); the next server picks it up
from its saved cursors (``services/email_scan_runs``).

Only one active run (queued or running) per account, enforced by a partial
unique index — a restart can't leave a ghost lock behind.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

KIND_SCAN = "scan"  # new mail since the last check (moves sure cards)
KIND_LOOK_BACK = "look_back"  # read a window again; never moves a card

STATE_QUEUED = "queued"  # waiting for a server to pick it up
STATE_RUNNING = "running"
STATE_DONE = "done"
STATE_STOPPED = "stopped"  # the mail server asked us to wait, or kept dropping
STATE_FAILED = "failed"
ACTIVE_STATES = (STATE_QUEUED, STATE_RUNNING)

_ACTIVE_SQL = text("state IN ('queued', 'running')")


class EmailScanRun(Base):
    __tablename__ = "email_scan_runs"
    __table_args__ = (
        Index(
            "uq_email_scan_runs_one_active",
            "account_id",
            unique=True,
            postgresql_where=_ACTIVE_SQL,
            sqlite_where=_ACTIVE_SQL,
        ),
        Index("ix_email_scan_runs_account_started", "account_id", "started_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("email_accounts.id", ondelete="CASCADE"),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default=KIND_SCAN)
    state: Mapped[str] = mapped_column(
        String(20), nullable=False, default=STATE_RUNNING
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # Saved after every step; old = the server that ran it is gone.
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    passes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    read_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    found: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    moved: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Why it stopped or paused: restarting | rate_limited | connection_lost |
    # login_failed | unreachable | too_long. Never personal data.
    stop_reason: Mapped[str | None] = mapped_column(String(30))
    error_text: Mapped[str | None] = mapped_column(Text)
    window_days: Mapped[int | None] = mapped_column(Integer)
    # look_back only: its own folder cursors (the account's are left alone).
    cursor: Mapped[dict | None] = mapped_column(JSON)
    # Which server works it: written when created or picked up. A server whose
    # claim was replaced (an old one during a deploy) stops at its next save.
    claim_token: Mapped[str | None] = mapped_column(String(32))

    def __repr__(self) -> str:
        return f"<EmailScanRun {self.kind} {self.state}>"
