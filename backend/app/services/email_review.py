"""Review actions for detected email events — resolve, approve, dismiss, undo.

The user-driven half of email auto-status. Detection only ever writes a PENDING
event; the actual card move happens *here*, when the user approves it — and is
reversed here when they undo. With auto-move on, a scan moves the cards it is
sure about here too (``auto_apply``); those stay visible, each with an undo.
A NEEDS_REVIEW item (unclear job, or unsure what the email says) waits until
the user picks the job — and, for an unsure email, the type — which turns it
into an ordinary pending update. Every action is
scoped to the owning user, and the event's ``status`` is left as the durable
record of what happened.
"""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import Row, and_, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.detected_event import (
    OPEN_STATUSES,
    STATUS_APPLIED,
    STATUS_AUTO_APPLIED,
    STATUS_CONTACT,
    STATUS_DISMISSED,
    STATUS_HIDDEN,
    STATUS_NOTED,
    STATUS_PENDING,
    STATUS_REVIEW,
    STATUS_SKIPPED,
    STATUS_UNSAVED,
    DetectedEvent,
)
from app.models.email_scan_run import EmailScanRun
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import ORIGIN_EMAIL, SavedJob
from app.models.stage_change import SOURCE_EMAIL, SOURCE_UNDO
from app.schemas.saved_job import ManualJobCreate
from app.services.email_classify import (
    APPLIED,
    ASSESSMENT,
    INTERVIEW,
    OFFER,
    REJECTED,
    UNSURE,
    stage_for_event,
)
from app.services.email_inbox import count_new
from app.services.email_job_names import clean_role
from app.services.email_match import JOB_ID, JOB_URL, LIKELY_JOB, TEMPLATE
from app.services.email_scan import (
    _stage_orders,
    card_action,
    email_id_of,
    mail_link,
)
from app.services.saved_jobs import save_manual_job
from app.services.tracker import move_job_to_stage


async def _get_event(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID
) -> DetectedEvent:
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user_id
        )
    )
    if not ev:
        raise HTTPException(status_code=404, detail="Detected event not found")
    return ev


# Evidence that names the job exactly: its link, its job ID, or a hiring
# site's own template naming the company and role. Only these move a card
# without a click; anything looser waits for the user.
# A likely job is one the email's names point at alone; it moves too when the
# email also named the role (spec 028: by company alone it waits for a
# click). Undo on such a move asks which job it really was. A template that
# named only the company or only the title (template_company /
# template_title) also waits for a click.
SURE_EVIDENCE = (JOB_URL, JOB_ID, TEMPLATE, LIKELY_JOB)
AUTO_EVENTS = (APPLIED, INTERVIEW, ASSESSMENT, OFFER, REJECTED)
# How long the "Moved for you" list keeps an automatic move on the page.
MOVED_SHOWN_DAYS = 30


async def list_pending(db: AsyncSession, user_id: uuid.UUID) -> list[DetectedEvent]:
    """Events awaiting the user — pending updates, questions and hidden
    low-value items — plus recent automatic moves (so each can be undone),
    newest first. Uncapped: open items stay until acted on."""
    since = datetime.now(tz=UTC) - timedelta(days=MOVED_SHOWN_DAYS)
    rows = await db.scalars(
        select(DetectedEvent)
        .where(
            DetectedEvent.user_id == user_id,
            or_(
                DetectedEvent.status.in_(OPEN_STATUSES),
                and_(
                    DetectedEvent.status == STATUS_AUTO_APPLIED,
                    DetectedEvent.applied_at >= since,
                ),
            ),
        )
        .order_by(DetectedEvent.created_at.desc())
    )
    return list(rows)


# An email "about" a job, for explaining where its card sits: one that moved the
# card, or one waiting for the user's click. Not a weak guess the scan hid, a
# recruiter contact, or one the user dismissed.
_EXPLAINS = (STATUS_APPLIED, STATUS_AUTO_APPLIED, STATUS_PENDING)


async def latest_by_job(db: AsyncSession, user_id: uuid.UUID) -> list[tuple[Row, int]]:
    """For each saved job with emails about it: the one that best explains
    where its card is (the newest that moved it; failing that, the newest
    waiting on the user) and how many such emails it has.

    "Newest" is by when the email was sent, where that is known; a scan that
    stores an old and a new email in one go gives both the same ``created_at``.
    Only the columns the board needs are read."""
    sent = func.coalesce(DetectedEvent.email_date, DetectedEvent.created_at)
    rows = await db.execute(
        select(
            DetectedEvent.id,
            DetectedEvent.saved_job_id,
            DetectedEvent.event_type,
            DetectedEvent.status,
            DetectedEvent.target_stage,
            DetectedEvent.email_date,
            DetectedEvent.created_at,
            DetectedEvent.logical_key,
            DetectedEvent.folder,
            DetectedEvent.subject,
            DetectedEvent.from_addr,
            EmailScanRun.started_at.label("scan_started_at"),
        )
        .outerjoin(EmailScanRun, DetectedEvent.scan_run_id == EmailScanRun.id)
        .where(
            DetectedEvent.user_id == user_id,
            DetectedEvent.saved_job_id.is_not(None),
            DetectedEvent.status.in_(_EXPLAINS),
        )
        .order_by(sent.desc(), DetectedEvent.id)
    )
    moved = (STATUS_APPLIED, STATUS_AUTO_APPLIED)
    best: dict[uuid.UUID, Row] = {}
    counts: dict[uuid.UUID, int] = {}
    for ev in rows:
        job = ev.saved_job_id
        counts[job] = counts.get(job, 0) + 1
        held = best.get(job)
        # Newest first, so the first seen wins, unless a later one moved the card
        # and the one held didn't.
        if held is None or (ev.status in moved and held.status not in moved):
            best[job] = ev
    return [(ev, counts[job]) for job, ev in best.items()]


async def count_to_review(db: AsyncSession, user_id: uuid.UUID) -> int:
    """The badge count: the email updates under New on the Email updates page
    (spec 058 E2), the same number its New tab shows (``email_inbox``)."""
    return await count_new(db, user_id)


async def auto_apply(
    db: AsyncSession, user_id: uuid.UUID, events: list[DetectedEvent]
) -> list[DetectedEvent]:
    """Move the cards a scan is sure about, without a click.

    Only a pending update whose job was matched on exact evidence moves, only
    forward in the user's own stage order, and only to a stage that exists.
    Each move records where the card was, so Undo puts it back. Everything
    else stays pending for the user."""
    stages = {
        s.name: s
        for s in await db.scalars(
            select(PipelineStage).where(PipelineStage.user_id == user_id)
        )
    }
    order_of = {s.id: s.sort_order for s in stages.values()}
    sure = [
        ev
        for ev in events
        if ev.status == STATUS_PENDING
        and ev.saved_job_id is not None
        # Never a forwarded email (spec 070): its "original" can be forged
        # by anyone who knows the address, so it always waits for the user.
        and ev.email_forward_id is None
        and ev.match_evidence in SURE_EVIDENCE
        # A placement by company alone waits for a click (spec 028): only one
        # that also named this job's role moves by itself. The role is read
        # the way placement read it, so a scrap that isn't a title ("Your
        # application") doesn't count as one.
        and not (
            ev.match_evidence == LIKELY_JOB
            and not clean_role(ev.job_title, strict=False)
        )
        and ev.event_type in AUTO_EVENTS
        and ev.target_stage in stages
    ]
    # Earlier stages first: an application receipt and a rejection for the
    # same job in one scan end with the card at Rejected, not Applied.
    sure.sort(key=lambda ev: stages[ev.target_stage].sort_order)
    moved = []
    for ev in sure:
        job = await db.get(SavedJob, ev.saved_job_id)
        if job is None or job.user_id != user_id:
            continue
        stage = stages[ev.target_stage]
        current = order_of.get(job.pipeline_stage_id)
        if current is not None and stage.sort_order <= current:
            continue  # already there or further on: leave it for the user
        ev.previous_stage_id = job.pipeline_stage_id
        ev.before_move = {"job_applied_at": _iso(job.applied_at)}
        await move_job_to_stage(
            db, job.id, stage.id, user_id, source=SOURCE_EMAIL, detail=ev.subject
        )
        ev.status = STATUS_AUTO_APPLIED
        ev.applied_at = datetime.now(tz=UTC)
        moved.append(ev)
    await db.flush()
    return moved


async def apply_event(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID
) -> DetectedEvent:
    """Approve a pending event: move the card to the target stage (if any) and
    mark it applied. A recruiter contact has no target stage — it just logs.

    If the user has deleted the target stage, nothing is moved and the event
    stays pending: a 409 says so plainly instead of reporting a normal move.
    The user can re-create the stage, or dismiss the update."""
    ev = await _get_event(db, user_id, event_id)
    if ev.status == STATUS_REVIEW:
        raise HTTPException(
            status_code=409, detail="Choose which job this email is about first"
        )
    if ev.status == STATUS_HIDDEN:
        raise HTTPException(
            status_code=409, detail="This email isn't a clear update; nothing to apply"
        )
    if ev.status in (STATUS_UNSAVED, STATUS_CONTACT):
        raise HTTPException(
            status_code=409,
            detail="This email isn't about one of your saved jobs; nothing to apply",
        )
    if ev.status != STATUS_PENDING:
        raise HTTPException(status_code=409, detail="Event already reviewed")

    if ev.target_stage:
        stage = await db.scalar(
            select(PipelineStage).where(
                PipelineStage.user_id == user_id,
                PipelineStage.name == ev.target_stage,
            )
        )
        if stage is None:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"The \u201c{ev.target_stage}\u201d stage no longer exists, so "
                    "this card can't be moved. Re-create the stage, or dismiss "
                    "this update."
                ),
            )
        job = await db.get(SavedJob, ev.saved_job_id)
        if job is not None:
            # Same forward-only rule as the scan: never a backward move.
            by_name, by_id = await _stage_orders(db, user_id)
            current = by_id.get(job.pipeline_stage_id)
            _, why = card_action(
                ev.target_stage,
                by_name,
                current_order=current,
                reminder=False,
            )
            if why == "already_at_or_past_stage" and current != stage.sort_order:
                raise HTTPException(
                    status_code=409, detail="already at or past that stage"
                )
            # Where it is now, not where it was when the email came in.
            ev.previous_stage_id = job.pipeline_stage_id
            ev.before_move = {
                **(ev.before_move or {}),
                "status": (ev.before_move or {}).get("status", STATUS_PENDING),
                "job_applied_at": _iso(job.applied_at),
            }
        await move_job_to_stage(
            db,
            ev.saved_job_id,
            stage.id,
            user_id,
            source=SOURCE_EMAIL,
            detail=ev.subject,
        )

    ev.status = STATUS_APPLIED
    ev.applied_at = datetime.now(tz=UTC)
    ev.cleared_at = ev.applied_at  # handled: under Done (spec 058)
    await db.flush()
    return ev


async def resolve_event(
    db: AsyncSession,
    user_id: uuid.UUID,
    event_id: uuid.UUID,
    saved_job_id: uuid.UUID,
    event_type: str | None = None,
) -> DetectedEvent:
    """The user says which saved job a needs-review email is about (and, for
    an unsure email, what it says). The item becomes a pending update; nothing
    moves until they approve it. Any of the user's active saved jobs may be
    chosen, not only the scan's candidates — the candidates are suggestions."""
    ev = await _get_event(db, user_id, event_id)
    if ev.status != STATUS_REVIEW:
        raise HTTPException(status_code=409, detail="This item doesn't need review")

    kind = ev.event_type
    if event_type is not None:
        kind = event_type
    if kind == UNSURE:
        raise HTTPException(
            status_code=422, detail="Choose what the email says before the job"
        )
    if event_type is not None and stage_for_event(event_type) is None:
        raise HTTPException(
            status_code=422, detail="Pick an update type that moves a card"
        )

    job = await db.scalar(
        select(SavedJob).where(
            SavedJob.id == saved_job_id,
            SavedJob.user_id == user_id,
            SavedJob.is_archived.is_(False),
        )
    )
    if job is None:
        raise HTTPException(status_code=404, detail="Saved job not found")
    # Same forward-only rule as the scan: never set up a backward move.
    by_name, by_id = await _stage_orders(db, user_id)
    _, why = card_action(
        stage_for_event(kind),
        by_name,
        current_order=by_id.get(job.pipeline_stage_id),
        reminder=False,
    )
    if why == "already_at_or_past_stage":
        raise HTTPException(
            status_code=409,
            detail=(
                "That card is already at or past this stage; dismiss this item instead"
            ),
        )

    # Undo brings the question back as it was.
    ev.before_move = {
        "status": STATUS_REVIEW,
        "event_type": ev.event_type,
        "target_stage": ev.target_stage,
    }
    ev.saved_job_id = job.id
    ev.event_type = kind
    ev.target_stage = stage_for_event(kind)
    ev.previous_stage_id = job.pipeline_stage_id
    ev.status = STATUS_PENDING
    await db.flush()
    return ev


async def track_event(
    db: AsyncSession,
    user_id: uuid.UUID,
    event_id: uuid.UUID,
    company: str,
    title: str,
    provider: str = "",
) -> DetectedEvent:
    """Add the job an unsaved important update is about to the user's tracker
    (the user's click), with its card in the stage the email describes."""
    ev = await _get_event(db, user_id, event_id)
    if ev.status != STATUS_UNSAVED:
        raise HTTPException(status_code=409, detail="This item can't be added")
    url = (
        mail_link(
            provider,
            subject=ev.subject,
            email_id=email_id_of(ev.logical_key),
            folder=ev.folder,
            from_addr=ev.from_addr,
        )
        or "https://mail.yahoo.com/"
    )
    sj = await save_manual_job(
        db,
        user_id,
        ManualJobCreate(url=url, title=title, company=company),
        origin=ORIGIN_EMAIL,
    )
    previous = sj.pipeline_stage_id
    if ev.target_stage:
        stage = await db.scalar(
            select(PipelineStage).where(
                PipelineStage.user_id == user_id,
                PipelineStage.name == ev.target_stage,
            )
        )
        if stage is not None:
            await move_job_to_stage(
                db, sj.id, stage.id, user_id, source=SOURCE_EMAIL, detail=ev.subject
            )
    ev.saved_job_id = sj.id
    ev.previous_stage_id = previous
    ev.job_company, ev.job_title = company[:255], title[:255]
    ev.status = STATUS_APPLIED
    ev.applied_at = datetime.now(tz=UTC)
    ev.cleared_at = ev.applied_at
    await db.flush()
    return ev


async def dismiss_event(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID
) -> DetectedEvent:
    """Reject a pending event or a needs-review item without moving anything
    (a wrong guess, or an email that isn't about any saved job)."""
    ev = await _get_event(db, user_id, event_id)
    if ev.status in (STATUS_APPLIED, STATUS_AUTO_APPLIED):
        raise HTTPException(
            status_code=409, detail="Event already applied; undo it instead"
        )
    ev.status = STATUS_DISMISSED
    ev.cleared_at = ev.cleared_at or datetime.now(tz=UTC)
    await db.flush()
    return ev


async def undo_event(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID
) -> DetectedEvent:
    """Reverse an applied move: put the card back where it was, and mark the
    event dismissed so it doesn't nag again."""
    ev = await _get_event(db, user_id, event_id)
    if ev.status not in (STATUS_APPLIED, STATUS_AUTO_APPLIED):
        raise HTTPException(status_code=409, detail="Nothing to undo")

    before = ev.before_move or {}
    job = await db.get(SavedJob, ev.saved_job_id) if ev.saved_job_id else None
    target = None
    if ev.target_stage:
        target = await db.scalar(
            select(PipelineStage.id).where(
                PipelineStage.user_id == user_id,
                PipelineStage.name == ev.target_stage,
            )
        )
    # The update's stage renamed or deleted since: it can't be told whether
    # the user moved the job on, so it goes back as before (spec 066).
    stage_gone = bool(ev.target_stage) and target is None
    if job is not None and (
        (target is not None and job.pipeline_stage_id == target)
        or (stage_gone and job.pipeline_stage_id != ev.previous_stage_id)
    ):
        await move_job_to_stage(
            db,
            job.id,
            ev.previous_stage_id,
            user_id,
            source=SOURCE_UNDO,
            detail=ev.subject,
        )
        if "job_applied_at" in before:
            # The applied date it had before this update moved it.
            job.applied_at = _from_iso(before["job_applied_at"])
    elif job is not None and target is not None:
        # The user moved it on since: leave the job where they put it.
        ev.moved_since = True

    # Approved or answered by the user: the update comes back to decide
    # again. Moved by the scan (or from before this was kept): set aside.
    status = before.get("status")
    if status == STATUS_REVIEW:
        ev.saved_job_id = None  # its candidates are still on it
        ev.previous_stage_id = None
        ev.event_type = before.get("event_type") or ev.event_type
        ev.target_stage = before.get("target_stage")
        ev.status = STATUS_REVIEW
        ev.cleared_at = None
    elif status == STATUS_PENDING:
        ev.status = STATUS_PENDING
        ev.cleared_at = None
    else:
        ev.status = STATUS_DISMISSED
        ev.cleared_at = ev.cleared_at or datetime.now(tz=UTC)
    ev.applied_at = None
    ev.before_move = None
    await db.flush()
    return ev


def _iso(when: datetime | None) -> str | None:
    return when.isoformat() if when else None


def _from_iso(text: str | None) -> datetime | None:
    return datetime.fromisoformat(text) if text else None


# "Looked at, not shown" keeps 30 days, at most 500 per inbox (spec 027).
LOOKED_AT_DAYS = 30
LOOKED_AT_MAX = 500


async def purge_looked_at(db: AsyncSession) -> int:
    """Delete looked-at rows past 30 days, and past the newest 500 of an
    inbox. Their emails are older than any scan re-reads, so they never come
    back."""
    cutoff = datetime.now(tz=UTC) - timedelta(days=LOOKED_AT_DAYS)
    gone = (
        await db.execute(
            delete(DetectedEvent).where(
                DetectedEvent.status == STATUS_SKIPPED,
                DetectedEvent.created_at < cutoff,
            )
        )
    ).rowcount or 0
    # Per inbox, and per forwarding address (spec 070): never NULL-grouped.
    for col in (DetectedEvent.email_account_id, DetectedEvent.email_forward_id):
        owners = await db.scalars(
            select(col)
            .where(DetectedEvent.status == STATUS_SKIPPED, col.is_not(None))
            .group_by(col)
            .having(func.count() > LOOKED_AT_MAX)
        )
        for owner_id in list(owners):
            keep = (
                select(DetectedEvent.id)
                .where(col == owner_id, DetectedEvent.status == STATUS_SKIPPED)
                .order_by(DetectedEvent.created_at.desc())
                .limit(LOOKED_AT_MAX)
            )
            gone += (
                await db.execute(
                    delete(DetectedEvent).where(
                        col == owner_id,
                        DetectedEvent.status == STATUS_SKIPPED,
                        DetectedEvent.id.not_in(keep.scalar_subquery()),
                    )
                )
            ).rowcount or 0
    await db.flush()
    return gone


async def purge_looked_at_job(session_maker) -> None:
    async with session_maker() as db:
        await purge_looked_at(db)
        await db.commit()


# New emails on your jobs (spec 027): kept on a job, not seen yet, recent.
NEW_SHOWN_DAYS = 14


async def mark_seen(
    db: AsyncSession, user_id: uuid.UUID, job_listing_id: uuid.UUID
) -> int:
    """The user opened this job: its new emails are seen."""
    saved = select(SavedJob.id).where(
        SavedJob.user_id == user_id, SavedJob.job_listing_id == job_listing_id
    )
    res = await db.execute(
        update(DetectedEvent)
        .where(
            DetectedEvent.user_id == user_id,
            DetectedEvent.saved_job_id.in_(saved.scalar_subquery()),
            DetectedEvent.status == STATUS_NOTED,
            DetectedEvent.seen_at.is_(None),
        )
        .values(
            seen_at=datetime.now(tz=UTC),
            # Seen = cleared from New, unless it was cleared already.
            cleared_at=func.coalesce(DetectedEvent.cleared_at, datetime.now(tz=UTC)),
        )
    )
    return res.rowcount or 0


def _new_rows(user_id: uuid.UUID):
    since = datetime.now(tz=UTC) - timedelta(days=NEW_SHOWN_DAYS)
    live_jobs = select(SavedJob.id).where(
        SavedJob.user_id == user_id, SavedJob.is_archived.is_(False)
    )
    return (
        DetectedEvent.user_id == user_id,
        DetectedEvent.status == STATUS_NOTED,
        DetectedEvent.seen_at.is_(None),
        # Cleared on the Email updates page: not new anymore (spec 058).
        DetectedEvent.cleared_at.is_(None),
        DetectedEvent.saved_job_id.in_(live_jobs.scalar_subquery()),
        DetectedEvent.created_at >= since,
    )


async def list_new(db: AsyncSession, user_id: uuid.UUID) -> list[DetectedEvent]:
    """Emails kept on a job that the user hasn't seen, newest first."""
    sent = func.coalesce(DetectedEvent.email_date, DetectedEvent.created_at)
    rows = await db.scalars(
        select(DetectedEvent)
        .where(*_new_rows(user_id))
        .order_by(sent.desc())
        .limit(100)
    )
    return list(rows)


async def unseen_by_job(db: AsyncSession, user_id: uuid.UUID) -> list[tuple]:
    """(saved job id, how many new emails) for every job with some."""
    rows = await db.execute(
        select(DetectedEvent.saved_job_id, func.count())
        .where(*_new_rows(user_id))
        .group_by(DetectedEvent.saved_job_id)
    )
    return [(r[0], r[1]) for r in rows]


async def list_looked_at(db: AsyncSession, user_id: uuid.UUID) -> list[DetectedEvent]:
    """Job-looking emails the scan didn't put on a job (30 days), newest
    first: so nothing disappears silently."""
    sent = func.coalesce(DetectedEvent.email_date, DetectedEvent.created_at)
    rows = await db.scalars(
        select(DetectedEvent)
        .where(
            DetectedEvent.user_id == user_id,
            DetectedEvent.status == STATUS_SKIPPED,
        )
        .order_by(sent.desc())
        .limit(LOOKED_AT_MAX)
    )
    return list(rows)


async def keep_on_job(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID, saved_job_id: uuid.UUID
) -> DetectedEvent:
    """ "This is about my job": a looked-at email goes on that saved job, as an
    email to read (it never moves the card; the user moves it if they want)."""
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user_id
        )
    )
    if ev is None:
        raise HTTPException(status_code=404, detail="Email not found")
    if ev.status != STATUS_SKIPPED:
        raise HTTPException(status_code=409, detail="That email is already sorted")
    job = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    if job is None or job.is_archived:
        raise HTTPException(status_code=404, detail="Saved job not found")
    ev.saved_job_id = job.id
    ev.status = STATUS_NOTED
    ev.skip_reason = None
    ev.match_evidence = "user_link"
    ev.seen_at = datetime.now(tz=UTC)  # the user just put it there
    ev.cleared_at = ev.seen_at
    await db.flush()
    return ev


# Emails that never moved a card: the user can put them on any job, or none.
PUT_ON_STATUSES = (
    STATUS_CONTACT,
    STATUS_NOTED,
    STATUS_HIDDEN,
    STATUS_SKIPPED,
    STATUS_DISMISSED,
)


async def put_on_job(
    db: AsyncSession,
    user_id: uuid.UUID,
    event_id: uuid.UUID,
    saved_job_id: uuid.UUID | None,
) -> DetectedEvent:
    """The email is really about this saved job (or, with None, about none of
    them): fix where it sits (spec 064). Never moves a card; a job it is taken
    off is remembered, so later scans don't put it back there."""
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user_id
        )
    )
    if ev is None:
        raise HTTPException(status_code=404, detail="Email not found")
    if ev.status not in PUT_ON_STATUSES:
        raise HTTPException(
            status_code=409,
            detail="This email moved a job or waits for you: use Undo or Not this job",
        )
    if ev.saved_job_id is not None and ev.saved_job_id != saved_job_id:
        ev.not_jobs = sorted({*(ev.not_jobs or []), str(ev.saved_job_id)})
    now = datetime.now(tz=UTC)
    if saved_job_id is None:
        # Set aside, not "looked at": scans read looked-at emails again and
        # would put it straight back on the job (review of #188).
        ev.saved_job_id = None
        ev.status = STATUS_DISMISSED
        ev.match_evidence = "user_none"
    else:
        job = await db.scalar(
            select(SavedJob).where(
                SavedJob.id == saved_job_id, SavedJob.user_id == user_id
            )
        )
        if job is None or job.is_archived:
            raise HTTPException(status_code=404, detail="Saved job not found")
        ev.saved_job_id = job.id
        if ev.status in (STATUS_SKIPPED, STATUS_HIDDEN, STATUS_DISMISSED):
            ev.status = STATUS_NOTED
        ev.skip_reason = None
        ev.match_evidence = "user_link"
        ev.not_jobs = [j for j in ev.not_jobs or [] if j != str(job.id)] or None
    ev.seen_at = ev.seen_at or now
    ev.cleared_at = ev.cleared_at or now  # the user just sorted it
    await db.flush()
    return ev


async def undo_put_on(
    db: AsyncSession,
    user_id: uuid.UUID,
    event_id: uuid.UUID,
    before: dict,
) -> DetectedEvent:
    """Undo :func:`put_on_job`: the email exactly as it was (its status, job,
    reasons and times), and the job it goes back to is no longer marked as
    "not this job"."""
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user_id
        )
    )
    if ev is None:
        raise HTTPException(status_code=404, detail="Email not found")
    if ev.status not in PUT_ON_STATUSES or before["status"] not in PUT_ON_STATUSES:
        raise HTTPException(status_code=409, detail="Nothing to undo")
    job_id = before["saved_job_id"]
    if job_id is not None:
        job = await db.scalar(
            select(SavedJob).where(SavedJob.id == job_id, SavedJob.user_id == user_id)
        )
        if job is None:
            raise HTTPException(status_code=404, detail="Saved job not found")
    # Only the job the email is put back on is taken off its "not" list.
    ev.not_jobs = [j for j in ev.not_jobs or [] if j != str(job_id)] or None
    ev.saved_job_id = job_id
    ev.status = before["status"]
    ev.skip_reason = before["skip_reason"]
    ev.match_evidence = before["match_evidence"]
    ev.seen_at = before["seen_at"]
    ev.cleared_at = before["cleared_at"]
    await db.flush()
    return ev


async def unkeep(
    db: AsyncSession, user_id: uuid.UUID, event_id: uuid.UUID
) -> DetectedEvent:
    """Undo "This is about my job": back to Looked at, not shown."""
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user_id
        )
    )
    if ev is None:
        raise HTTPException(status_code=404, detail="Email not found")
    if ev.status != STATUS_NOTED or ev.match_evidence != "user_link":
        raise HTTPException(status_code=409, detail="Nothing to undo")
    ev.saved_job_id = None
    ev.status = STATUS_SKIPPED
    ev.skip_reason = "no_saved_job"
    ev.match_evidence = None
    ev.seen_at = None
    ev.cleared_at = None  # back in New, under Other emails
    await db.flush()
    return ev
