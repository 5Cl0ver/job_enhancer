"""DetectedEvent ORM model — one inbox-derived pipeline update, pending review.

Every time a scan reads an email and confidently classifies + matches it to a
saved job, it records a row here instead of moving the card immediately. That
gives us the two things the feature promised: a **review step** (the user
approves or dismisses each) and an **audit trail with undo** (``previous_stage_id``
remembers where the card was, so an applied move can always be reversed).

Duplicates are blocked two ways. The physical key
``(email_account_id, folder, uidvalidity, message_uid)`` is unique: an IMAP UID
only identifies a message within one folder and one UIDVALIDITY. The logical key
``(email_account_id, logical_key)`` is unique too: it follows the *message*, so
mail that moves between inbox and spam (and gets a new UID) can't be detected
twice. Rows from before folders were tracked have ``uidvalidity`` NULL and are
adopted by the next scan that reaches them (see ``email_scan``).

A forwarded email (spec 070) has ``email_forward_id`` instead of an inbox,
folder ``FORWARDED`` and no UIDVALIDITY; ``(email_forward_id, logical_key)``
is unique, so a provider's retry or a second forward is stored once.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

# status lifecycle
STATUS_PENDING = "pending"  # detected, awaiting the user's review
STATUS_APPLIED = "applied"  # user approved → card was moved
STATUS_DISMISSED = "dismissed"  # user said "not this" → ignored
STATUS_AUTO_APPLIED = "auto_applied"  # moved by the scan itself (sure match)
# The scan couldn't tell which saved job (or what the email says): kept until
# the user picks the job / type or dismisses it. Never moves a card by itself.
STATUS_REVIEW = "needs_review"
# Low-value: unclear emails and confirmations we can't tie to one job. Kept
# (so they're never re-detected) but out of the way; never a question.
STATUS_HIDDEN = "hidden"
# An important update (interview, assessment, offer, rejection) about a job the
# user hasn't saved. Never moves a card; the user can add the job or dismiss it.
STATUS_UNSAVED = "unsaved"
# A recruiter reaching out. Kept, out of the way; never moves a card.
STATUS_CONTACT = "contact"
# Clearly about a saved job, but its card needs no move (already there or
# further along, or a reminder). Kept on the job and shown as new (spec 027):
# never thrown away. Never moves a card.
STATUS_NOTED = "noted"
# Job-looking but not put on a job (a job alert, no saved job, unclear): kept
# 30 days under "Looked at, not shown", so nothing disappears silently.
STATUS_SKIPPED = "skipped"
OPEN_STATUSES = (
    STATUS_PENDING,
    STATUS_REVIEW,
    STATUS_HIDDEN,
    STATUS_UNSAVED,
    STATUS_CONTACT,
)
APPROVED_STATUSES = (STATUS_APPLIED, STATUS_AUTO_APPLIED)


class DetectedEvent(Base):
    __tablename__ = "detected_events"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Where the email came from: a connected inbox (IMAP), or the user's
    # forwarding address (spec 070). Exactly one is set.
    email_account_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("email_accounts.id", ondelete="CASCADE"),
        nullable=True,
    )
    email_forward_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("email_forwards.id", ondelete="CASCADE"),
        nullable=True,
    )
    # The saved job this email is about (matcher's pick). NULL only for a
    # needs_review item whose job the user hasn't chosen yet. CASCADE: if the job
    # is deleted, its detected events go too.
    saved_job_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("saved_jobs.id", ondelete="CASCADE"),
        nullable=True,
    )
    # Classifier output: applied | interview | assessment | offer | rejected |
    # recruiter | unsure.
    event_type: Mapped[str] = mapped_column(String(20), nullable=False)
    # Stage name we'd move the card to (NULL for a recruiter contact = no move).
    target_stage: Mapped[str | None] = mapped_column(String(50))

    # Enough of the email to show the user what we acted on (never the body).
    from_addr: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    subject: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    # Where the email lives: folder + UIDVALIDITY + UID is the physical key.
    folder: Mapped[str] = mapped_column(
        String(255), nullable=False, default="INBOX", server_default="INBOX"
    )
    uidvalidity: Mapped[int | None] = mapped_column(BigInteger)
    message_uid: Mapped[str] = mapped_column(String(255), nullable=False)
    # Stable identity across folders: "emailid:<Yahoo EMAILID>", or
    # "mid:<hash of Message-ID + content>"; NULL when the email has no usable ID
    # (such emails never collapse together).
    logical_key: Mapped[str | None] = mapped_column(String(255))
    # Which evidence chose the job (job_url, known_sender, company_title, …), or
    # why it needs review (several_roles, title_only, unsure, no_match, …).
    match_evidence: Mapped[str | None] = mapped_column(String(40))
    # needs_review: the saved jobs it could be about (ids as strings).
    review_candidates: Mapped[list | None] = mapped_column(JSON)
    # Saved-job ids the user said this email is NOT about ("Wrong job"): it is
    # never placed on them again, nor are later emails from the same sender or
    # company (services/job_links).
    not_jobs: Mapped[list | None] = mapped_column(JSON)
    # unsaved / contact: the company and role, read from the email itself.
    job_company: Mapped[str | None] = mapped_column(String(255))
    job_title: Mapped[str | None] = mapped_column(String(255))
    # noted: when the user saw it (opened its job); null = new (spec 027).
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # skipped: why it wasn't put on a job (job_alert, digest, no_saved_job).
    skip_reason: Mapped[str | None] = mapped_column(String(30))

    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=STATUS_PENDING
    )
    # Where the card was BEFORE we moved it — the undo target. NULL if it had no
    # stage yet.
    previous_stage_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("pipeline_stages.id", ondelete="SET NULL"),
    )
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # What Undo puts back (spec 066): the update's status before the user
    # approved or answered it ("pending" / "needs_review", with the question's
    # own type and stage) and the job's applied date before the move
    # ("job_applied_at", ISO). NULL for rows from before this was kept.
    before_move: Mapped[dict | None] = mapped_column(JSON)
    # The email's own date (its Date header). Null for emails recorded before
    # this column existed; ``created_at`` is when a scan found the email.
    email_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The "Check email" run that found it (spec 058); null for older rows.
    scan_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("email_scan_runs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # When the user cleared it from New on the Email updates page (spec 058):
    # null = New, set = Done. Handling an update (apply, link, dismiss, …)
    # clears it too; nothing is deleted.
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "email_account_id",
            "folder",
            "uidvalidity",
            "message_uid",
            name="uq_detected_event_location",
        ),
        UniqueConstraint(
            "email_account_id", "logical_key", name="uq_detected_event_logical"
        ),
        # A forwarded email has no folder or UID: its identity is its key.
        UniqueConstraint(
            "email_forward_id", "logical_key", name="uq_detected_event_forward"
        ),
        Index("ix_detected_events_user_status", "user_id", "status"),
        Index("ix_detected_events_user_cleared", "user_id", "cleared_at"),
    )

    # Set (not stored) when Undo left the job alone because it had moved on
    # since, so the page can say so.
    moved_since = False

    @property
    def source(self) -> str:
        """ "forward" for an email the user forwarded, else "imap"."""
        return "forward" if self.email_forward_id is not None else "imap"

    def __repr__(self) -> str:
        return (
            f"<DetectedEvent {self.event_type} job={self.saved_job_id} {self.status}>"
        )
