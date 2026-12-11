"""Pydantic schemas for the email auto-status feature.

Request/response shapes for connecting an inbox and reviewing detected updates.
The stored secret (app-password) is write-only: it comes IN on connect and is
never part of any response model.
"""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

from app.schemas.job_link import UnlinkUndo


class ProviderInfoOut(BaseModel):
    """How to connect one email provider: a row of the connect picker, with
    its own numbered steps (``services/email_providers.py`` is the list)."""

    provider: str
    name: str  # shown in the picker ("Gmail")
    label: str  # the same; kept for older clients
    connect_method: str  # app_password | oauth | forward | not_yet
    imap_host: str
    imap_port: int
    guide: str
    order: int
    steps: list[str]
    app_password_url: str | None = None
    link_text: str | None = None
    note: str | None = None
    login_help: str | None = None
    needs_host: bool = False


class EmailConnectRequest(BaseModel):
    """Connect (or reconnect) a mailbox with an app-password over IMAP."""

    email_address: EmailStr
    app_password: str = Field(min_length=1, max_length=255)
    # Optional overrides for a generic/unknown IMAP host. When omitted we use the
    # detected provider preset.
    imap_host: str | None = Field(default=None, max_length=255)
    imap_port: int | None = Field(default=None, ge=1, le=65535)
    # The provider picked in the connect picker ("gmail"), for an address on
    # its own domain. A known domain (hotmail.com…) still decides.
    provider: str | None = Field(default=None, max_length=32)


class EmailAccountOut(BaseModel):
    """A connected mailbox — never includes the secret."""

    id: uuid.UUID
    email_address: str
    provider: str
    auth_type: str
    imap_host: str
    imap_port: int
    status: str
    last_error: str | None = None
    last_scan_at: datetime | None = None
    auto_move: bool = True
    created_at: datetime

    model_config = {"from_attributes": True}


class EmailSettingsRequest(BaseModel):
    """Email Updates settings the user can change."""

    auto_move: bool


class DetectedEventOut(BaseModel):
    """A pending (or reviewed) inbox-derived pipeline update."""

    id: uuid.UUID
    # None only for a needs_review item whose job the user hasn't chosen yet.
    saved_job_id: uuid.UUID | None = None
    job_listing_id: uuid.UUID | None = None  # link target: /jobs/:id in the app
    event_type: str
    target_stage: str | None = None
    from_addr: str
    subject: str
    status: str
    # The email in the user's webmail: the exact message when it can be named,
    # else a search for it.
    mail_link: str | None = None
    # Always a search, for when the exact link doesn't open the message.
    mail_search_link: str | None = None
    # When the email was sent; None for emails recorded before this was kept.
    email_date: datetime | None = None
    # The target stage was deleted: approving can't move the card.
    stage_missing: bool = False
    # How the job was chosen (job_url, job_id, known_sender, company_title,
    # company_date), or why it needs review (several_roles, title_only, …).
    # Stored with the event, so it survives the scan.
    match_evidence: str | None = None
    # needs_review only: why ("unsure" = unclear what the email says; else the
    # matcher's reason) and the saved jobs it could be about.
    review_reason: str | None = None
    candidates: list["MatchCandidateOut"] = []
    folder: str | None = None  # inbox / spam folder it was found in
    # How the Email Updates page groups it: important | confirmation |
    # question | unsaved (important, job not saved) | contact | hidden.
    category: str = "important"
    # The chosen job's names, for a plain sentence ("Acme rejected your …").
    company: str | None = None
    title: str | None = None
    # Where the saved job's card is now ("Interested"), so the page can say
    # what a click would change. None for unsaved jobs or a card with no stage.
    current_stage: str | None = None
    # Where the card was before this update moved it ("Applied"), and when it
    # moved, so the Inbox can say "Moved Applied → Interview at 9:14 AM".
    previous_stage: str | None = None
    applied_at: datetime | None = None
    # noted: when the user saw it (null = new); skipped: why it isn't on a job
    # (spec 027).
    seen_at: datetime | None = None
    skip_reason: str | None = None
    # The email check that found it (spec 058); None for older rows.
    scan_run_id: uuid.UUID | None = None
    # When it was cleared from New (null = New; spec 058 E2).
    cleared_at: datetime | None = None
    # Undo only: the job had moved on since, so it was left where it is.
    moved_since: bool = False
    created_at: datetime
    # Only on "Not this job" / "Wrong job": what its Undo sends back.
    unlink_undo: UnlinkUndo | None = None
    # "forward": the user forwarded this email to the app (spec 070); its
    # created_at is when it was received. "imap": found in the inbox.
    source: Literal["imap", "forward"] = "imap"

    model_config = {"from_attributes": True}


class MatchCandidateOut(BaseModel):
    """A saved job a needs-review email could be about."""

    company: str
    title: str
    job_listing_id: uuid.UUID | None = None
    saved_job_id: uuid.UUID | None = None  # what a one-click resolve sends


class JobEmailLatestOut(BaseModel):
    """The email that best explains where a saved job's card sits: the newest
    one that moved it, else the newest one about it."""

    saved_job_id: uuid.UUID
    event_id: uuid.UUID
    event_type: str
    status: str
    target_stage: str | None = None
    email_date: datetime | None = None
    created_at: datetime
    # The email in the user's webmail, for when it can't be shown in the app.
    mail_link: str | None = None
    mail_search_link: str | None = None
    # How many emails explain the job's stage (moved it, or wait on the user).
    count: int
    # When the email check that found it started (null for older rows).
    scan_started_at: datetime | None = None


class EmailMessageOut(BaseModel):
    """One detected email, fetched read-only on demand — plain text only."""

    subject: str
    from_addr: str
    date: datetime | None = None
    text: str
    mail_link: str | None = None  # the exact message when possible, else a search
    mail_search_link: str | None = None  # always a search


class TrackEventRequest(BaseModel):
    """Add the job an unsaved update is about to the user's tracker."""

    company: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=500)


class ResolveEventRequest(BaseModel):
    """The user's answer to a needs-review item."""

    saved_job_id: uuid.UUID
    # Required for an unsure email: what it actually says.
    event_type: str | None = Field(
        default=None, pattern="^(applied|interview|assessment|offer|rejected)$"
    )


class JobEmailsSeenIn(BaseModel):
    """The user opened this job: its new emails are seen (spec 027)."""

    job_listing_id: uuid.UUID


class PutOnRequest(BaseModel):
    """Which saved job an email is really about, or None for none of them."""

    saved_job_id: uuid.UUID | None = None


class PutOnUndoRequest(BaseModel):
    """The email as it was before "Wrong job? Change", to put it back."""

    status: str
    saved_job_id: uuid.UUID | None = None
    skip_reason: str | None = None
    match_evidence: str | None = None
    seen_at: datetime | None = None
    cleared_at: datetime | None = None


class KeepEventRequest(BaseModel):
    """ "This is about my job": put a looked-at email on a saved job."""

    saved_job_id: uuid.UUID


class UnseenOut(BaseModel):
    """A saved job with new emails, for the board's dot (spec 027)."""

    saved_job_id: uuid.UUID
    count: int


class ScanStartIn(BaseModel):
    """ "Check email" (scan) or "Look further back" (look_back, spec 058)."""

    kind: Literal["scan", "look_back"] = "scan"
    days: int = Field(30, ge=1, le=45)  # look_back only


class ScanRunOut(BaseModel):
    """One email check the server runs by itself (spec 058). Counts only."""

    id: uuid.UUID
    kind: str  # scan | look_back
    state: str  # queued | running | done | stopped | failed
    started_at: datetime
    heartbeat_at: datetime | None = None
    finished_at: datetime | None = None
    passes: int = 0
    read_count: int = 0
    found: int = 0
    moved: int = 0
    # restarting | rate_limited | connection_lost | login_failed | too_long | error
    stop_reason: str | None = None
    error_text: str | None = None
    window_days: int | None = None
    # Waiting for the app to come back from a restart; it carries on by itself.
    paused: bool = False
    # The mail server asked us to wait until then (the account's backoff).
    wait_until: datetime | None = None

    model_config = {"from_attributes": True}


class UpdateGroupScan(BaseModel):
    """The email check a group of updates came from."""

    id: uuid.UUID
    kind: str  # scan | look_back
    started_at: datetime
    # How the check went, for its heading in the Inbox ("Read 120 emails ·
    # 3 about your jobs · moved 1 job").
    state: str | None = None
    finished_at: datetime | None = None
    read_count: int = 0
    found: int = 0
    moved: int = 0


class UpdateGroupJob(BaseModel):
    """The saved job a group of updates is about."""

    saved_job_id: uuid.UUID
    job_listing_id: uuid.UUID | None = None
    company: str | None = None
    title: str | None = None


class UpdateGroupOut(BaseModel):
    """One group on the Email updates page (spec 058 E2): what one check found
    ("scan"), what's about one saved job ("job"), what came before checks were
    kept ("earlier"), or what's on no saved job ("no_job")."""

    key: str
    # "forwarded": emails the user forwarded to the app (spec 070).
    kind: Literal["scan", "job", "earlier", "no_job", "forwarded"]
    scan: UpdateGroupScan | None = None
    job: UpdateGroupJob | None = None
    # Updates in the group that count toward New (the folded "Other emails"
    # don't).
    count: int
    events: list[DetectedEventOut]


class EmailUpdatesOut(BaseModel):
    """Email updates, New or Done, grouped. ``new_count`` is the one count
    the badges show."""

    state: Literal["new", "done"]
    group: Literal["scan", "job"]
    new_count: int
    groups: list[UpdateGroupOut]
    # More emails past this page ("Show more" asks with next_offset).
    has_more: bool = False
    next_offset: int | None = None
    # Months with updates in this tab ("2026-11"), newest first (first page
    # only), for "Jump to month".
    months: list[str] = []


class ClearUpdatesIn(BaseModel):
    """What to clear from New (or move back to New): exactly one of a list of
    ids, one check's updates (``earlier``: those from before checks were
    kept), or one saved job's updates."""

    ids: list[uuid.UUID] | None = Field(default=None, max_length=1000)
    scan_run_id: uuid.UUID | None = None
    earlier: bool = False
    saved_job_id: uuid.UUID | None = None


class ClearUpdatesOut(BaseModel):
    changed: int
    new_count: int
    # Picked, but still waiting for the user's answer: left under Needs you.
    skipped: int = 0


class EmailForwardOut(BaseModel):
    """Forward your job emails (spec 070): the user's private address and
    what last came to it. ``address`` is None until the user asks for one."""

    enabled: bool = True
    address: str | None = None
    last_received_at: datetime | None = None
    # update | nothing_new | duplicate | no_text | confirmation
    last_result: str | None = None
    received_count: int = 0
    # Used only while no inbox is connected (else the inbox's switch decides).
    auto_move: bool = True
    inbox_connected: bool = False
    # A mail service asked to confirm the address (Gmail, Yahoo forwarding).
    confirm_code: str | None = None
    confirm_link: str | None = None
    confirm_from: str | None = None
    confirm_at: datetime | None = None


class EmailForwardSettings(BaseModel):
    auto_move: bool


class InboundOut(BaseModel):
    """What became of one received email (for the mail service's logs)."""

    result: str
    stored: int = 0
    moved: int = 0
