"""Email updates as New and Done, grouped by check or by job (spec 058 E2).

Every detected email is New until the user clears it (``cleared_at``), or
handles it (applying, linking, dismissing… clear it too). Done keeps the last
30 days on the page, each with "Move back to New". Nothing is deleted here.

Grouping and ordering are pure functions (:func:`group_by_scan`,
:func:`group_by_job`), so the page's layout is tested without a database.
The one New count (:func:`count_new`) drives the badges, the Inbox's
"Needs you" and Today: only what waits on the user (:data:`NEEDS_STATUSES`).
What the app did by itself and the low-value emails folded under "Other
emails" are on the page but not counted. "Clear" never parks an update still
waiting for an answer (:data:`WAITING_STATUSES`).
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.detected_event import (
    STATUS_AUTO_APPLIED,
    STATUS_CONTACT,
    STATUS_HIDDEN,
    STATUS_NOTED,
    STATUS_PENDING,
    STATUS_REVIEW,
    STATUS_SKIPPED,
    STATUS_UNSAVED,
    DetectedEvent,
)
from app.models.email_scan_run import EmailScanRun

# Recruiter messages, unclear emails and job-looking ones not put on a job:
# kept, but folded into one "Other emails (n)" line per group, and not counted.
OTHER_STATUSES = (STATUS_CONTACT, STATUS_HIDDEN, STATUS_SKIPPED)
# Waiting for the user's answer: "Clear" leaves these under Needs you.
WAITING_STATUSES = (STATUS_PENDING, STATUS_REVIEW, STATUS_UNSAVED)
# The Inbox's "Needs you" (and the one count): what waits on an answer, plus
# new emails kept on a job ("Got it"). The frontend's inboxSection agrees.
NEEDS_STATUSES = (*WAITING_STATUSES, STATUS_NOTED)
# How long Done keeps an update on the page.
DONE_DAYS = 30
# "Other emails" clear themselves after this long, so New can't grow forever.
OTHER_NEW_DAYS = 14
# The page loads this many updates at a time ("Show more" for the rest).
PAGE_SIZE = 200

STATE_NEW, STATE_DONE = "new", "done"
# The group of emails the user forwarded to the app (spec 070).
FORWARDED = "forwarded"
GROUP_SCAN, GROUP_JOB = "scan", "job"


def is_other(status: str) -> bool:
    return status in OTHER_STATUSES


# Inside a group: what waits on the user first, then what the app moved by
# itself, then the rest; newest first within each.
_RANK = {
    STATUS_REVIEW: 0,
    STATUS_UNSAVED: 0,
    STATUS_PENDING: 0,
    STATUS_AUTO_APPLIED: 1,
}


def _sent(ev: DetectedEvent) -> datetime:
    when = ev.email_date or ev.created_at
    return when if when.tzinfo else when.replace(tzinfo=UTC)


def order_rows(rows: Iterable[DetectedEvent]) -> list[DetectedEvent]:
    by_new = sorted(rows, key=_sent, reverse=True)
    return sorted(by_new, key=lambda e: (is_other(e.status), _RANK.get(e.status, 2)))


@dataclass
class Group:
    key: str
    kind: str  # scan | job | earlier | no_job
    events: list[DetectedEvent] = field(default_factory=list)
    run: EmailScanRun | None = None
    saved_job_id: uuid.UUID | None = None

    @property
    def count(self) -> int:
        """What in this group needs the user (adds up to :func:`count_new`)."""
        return sum(e.status in NEEDS_STATUSES for e in self.events)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def group_by_scan(
    rows: Iterable[DetectedEvent], runs: dict[uuid.UUID, EmailScanRun]
) -> list[Group]:
    """One group per check, newest check first; emails the user forwarded
    (spec 070) under one "Forwarded" group, placed by the newest one; rows
    from before checks were kept (or whose check is gone) last, under
    "Earlier"."""
    groups: dict[str, Group] = {}
    for ev in rows:
        run = runs.get(ev.scan_run_id) if ev.scan_run_id else None
        if ev.email_forward_id is not None:
            key, kind = FORWARDED, FORWARDED
        else:
            key = str(run.id) if run else "earlier"
            kind = "scan" if run else "earlier"
        if key not in groups:
            groups[key] = Group(key, kind, run=run if kind == "scan" else None)
        groups[key].events.append(ev)

    def when(g: Group) -> float:
        if g.run is not None:
            return _aware(g.run.started_at).timestamp()
        return max(_aware(e.created_at).timestamp() for e in g.events)

    out = sorted(groups.values(), key=lambda g: (g.kind == "earlier", -when(g)))
    for g in out:
        g.events = order_rows(g.events)
    return out


def group_by_job(rows: Iterable[DetectedEvent]) -> list[Group]:
    """One group per saved job, the job with the newest email first; emails
    on no saved job last, under one group."""
    groups: dict[str, Group] = {}
    for ev in rows:
        key = str(ev.saved_job_id) if ev.saved_job_id else "no_job"
        if key not in groups:
            groups[key] = Group(
                key,
                "job" if ev.saved_job_id else "no_job",
                saved_job_id=ev.saved_job_id,
            )
        groups[key].events.append(ev)
    for g in groups.values():
        g.events = order_rows(g.events)
    return sorted(
        groups.values(),
        key=lambda g: (g.kind == "no_job", -max(map(_sent, g.events)).timestamp()),
    )


def _state_where(user_id: uuid.UUID, state: str, now: datetime) -> tuple:
    if state == STATE_NEW:
        return (DetectedEvent.user_id == user_id, DetectedEvent.cleared_at.is_(None))
    return (
        DetectedEvent.user_id == user_id,
        DetectedEvent.cleared_at >= now - timedelta(days=DONE_DAYS),
    )


async def count_new(db: AsyncSession, user_id: uuid.UUID) -> int:
    """The one count: the badges, the Inbox's "Needs you" and Today. A move
    the app made by itself is on the page, but doesn't need the user."""
    return (
        await db.scalar(
            select(func.count())
            .select_from(DetectedEvent)
            .where(
                *_state_where(user_id, STATE_NEW, datetime.now(tz=UTC)),
                DetectedEvent.status.in_(NEEDS_STATUSES),
            )
        )
        or 0
    )


async def clear_old_other(db: AsyncSession, user_id: uuid.UUID) -> int:
    """Recruiter, unclear and looked-at emails still New after two weeks
    move to Done by themselves (nothing is deleted)."""
    now = datetime.now(tz=UTC)
    res = await db.execute(
        update(DetectedEvent)
        .where(
            DetectedEvent.user_id == user_id,
            DetectedEvent.cleared_at.is_(None),
            DetectedEvent.status.in_(OTHER_STATUSES),
            DetectedEvent.created_at < now - timedelta(days=OTHER_NEW_DAYS),
        )
        .values(cleared_at=now)
        .execution_options(synchronize_session=False)
    )
    return res.rowcount or 0


def _when_col(by: str):
    """The date the page sorts by: when the email came, or when the app found
    it."""
    if by == "found":
        return DetectedEvent.created_at
    return func.coalesce(DetectedEvent.email_date, DetectedEvent.created_at)


async def list_updates(
    db: AsyncSession,
    user_id: uuid.UUID,
    state: str,
    group: str,
    offset: int = 0,
    limit: int | None = None,
    sort: str = "newest",
    by: str = "email",
) -> tuple[list[Group], bool]:
    """One page of updates in date order (newest or oldest first, by when
    the email came or when the app found it), grouped; and whether there are
    more after it."""
    limit = limit or PAGE_SIZE
    when = _when_col(by)
    rows = list(
        await db.scalars(
            select(DetectedEvent)
            .where(*_state_where(user_id, state, datetime.now(tz=UTC)))
            .order_by(when.asc() if sort == "oldest" else when.desc(), DetectedEvent.id)
            .offset(offset)
            .limit(limit + 1)
        )
    )
    more = len(rows) > limit
    rows = rows[:limit]
    if group == GROUP_JOB:
        return group_by_job(rows), more
    run_ids = {e.scan_run_id for e in rows if e.scan_run_id}
    runs = (
        {
            r.id: r
            for r in await db.scalars(
                select(EmailScanRun).where(
                    EmailScanRun.id.in_(run_ids), EmailScanRun.user_id == user_id
                )
            )
        }
        if run_ids
        else {}
    )
    return group_by_scan(rows, runs), more


def _picked(
    user_id: uuid.UUID,
    ids: list[uuid.UUID] | None,
    scan_run_id: uuid.UUID | None,
    earlier: bool,
    saved_job_id: uuid.UUID | None,
) -> tuple:
    chosen = [
        ids is not None,
        scan_run_id is not None,
        earlier,
        saved_job_id is not None,
    ]
    if sum(chosen) != 1:
        raise HTTPException(
            status_code=422,
            detail="Say which updates: ids, a check, earlier, or a job.",
        )
    if ids is not None:
        where = DetectedEvent.id.in_(ids)
    elif scan_run_id is not None:
        where = DetectedEvent.scan_run_id == scan_run_id
    elif earlier:
        where = DetectedEvent.scan_run_id.is_(None)
    else:
        where = DetectedEvent.saved_job_id == saved_job_id
    return (DetectedEvent.user_id == user_id, where)


async def clear(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    ids: list[uuid.UUID] | None = None,
    scan_run_id: uuid.UUID | None = None,
    earlier: bool = False,
    saved_job_id: uuid.UUID | None = None,
) -> tuple[int, int]:
    """Move the chosen New updates to Done. Their status (and any card) is
    left as it is; only what's still New changes. An update still waiting
    for the user's answer stays under Needs you. Returns (cleared, skipped):
    how many moved to Done, and how many still need the user."""
    picked = _picked(user_id, ids, scan_run_id, earlier, saved_job_id)
    skipped = (
        await db.scalar(
            select(func.count())
            .select_from(DetectedEvent)
            .where(
                *picked,
                DetectedEvent.cleared_at.is_(None),
                DetectedEvent.status.in_(WAITING_STATUSES),
            )
        )
        or 0
    )
    res = await db.execute(
        update(DetectedEvent)
        .where(
            *picked,
            DetectedEvent.cleared_at.is_(None),
            DetectedEvent.status.not_in(WAITING_STATUSES),
        )
        .values(cleared_at=datetime.now(tz=UTC))
        .execution_options(synchronize_session=False)
    )
    return res.rowcount or 0, skipped


async def move_back(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    ids: list[uuid.UUID] | None = None,
    scan_run_id: uuid.UUID | None = None,
    earlier: bool = False,
    saved_job_id: uuid.UUID | None = None,
) -> int:
    """Move the chosen Done updates back to New. A whole check, job or
    "Earlier" only brings back what Done shows (its 30 days)."""
    since = datetime.now(tz=UTC) - timedelta(days=DONE_DAYS)
    in_done = (
        DetectedEvent.cleared_at.is_not(None)
        if ids is not None
        else DetectedEvent.cleared_at >= since
    )
    res = await db.execute(
        update(DetectedEvent)
        .where(*_picked(user_id, ids, scan_run_id, earlier, saved_job_id), in_done)
        .values(cleared_at=None)
        .execution_options(synchronize_session=False)
    )
    return res.rowcount or 0


async def months(
    db: AsyncSession, user_id: uuid.UUID, state: str, by: str = "email"
) -> list[str]:
    """The months ("2026-11", UTC) that have updates in this tab, newest
    first, for "Jump to month"."""
    seen: set[str] = set()
    for when in await db.scalars(
        select(_when_col(by)).where(*_state_where(user_id, state, datetime.now(tz=UTC)))
    ):
        seen.add(f"{when:%Y-%m}")
    return sorted(seen, reverse=True)
