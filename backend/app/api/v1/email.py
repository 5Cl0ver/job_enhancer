"""Email auto-status endpoints — connect an inbox, check it, review updates.

A check is a run the server works through by itself (``email_scan_runs``):
read-only syncs (``email_sync``) in small steps, each saving its found emails
and cursors together. One check per account at a time (enforced by the
database); a check during a server-requested backoff returns 429 without
connecting.
"""

import uuid
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.detected_event import (
    STATUS_AUTO_APPLIED,
    STATUS_CONTACT,
    STATUS_HIDDEN,
    STATUS_PENDING,
    STATUS_REVIEW,
    STATUS_UNSAVED,
    DetectedEvent,
)
from app.models.email_account import EmailAccount
from app.models.email_scan_run import KIND_LOOK_BACK, EmailScanRun
from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.email_account import (
    ClearUpdatesIn,
    ClearUpdatesOut,
    DetectedEventOut,
    EmailAccountOut,
    EmailConnectRequest,
    EmailMessageOut,
    EmailSettingsRequest,
    EmailUpdatesOut,
    JobEmailLatestOut,
    JobEmailsSeenIn,
    KeepEventRequest,
    MatchCandidateOut,
    ProviderInfoOut,
    PutOnRequest,
    PutOnUndoRequest,
    ResolveEventRequest,
    ScanRunOut,
    ScanStartIn,
    TrackEventRequest,
    UnseenOut,
    UpdateGroupJob,
    UpdateGroupOut,
    UpdateGroupScan,
)
from app.schemas.job_link import JobOption, LinkEventRequest, UnlinkUndo
from app.services import email_accounts as svc
from app.services import (
    email_forward,
    email_inbox,
    email_review,
    email_scan_runs,
    email_sync,
    email_sync_state,
    email_view,
    job_links,
)
from app.services.email_classify import UNSURE
from app.services.email_job_names import clean_role, is_sender_person
from app.services.email_providers import detect_provider, picker
from app.services.email_scan import (
    IMPORTANT_EVENTS,
    email_id_of,
    mail_link,
    mail_search_link,
)

router = APIRouter()


async def _events_out(
    db: AsyncSession, provider: str, events: list[DetectedEvent]
) -> list[DetectedEventOut]:
    """Enrich stored events with a link to the job in the app (job_listing_id),
    the card's current stage, a link to the email in webmail (built from
    provider + subject), and — for a needs-review item — its candidate jobs'
    names. A candidate the user has since archived or deleted is left out."""
    if not events:
        return []
    ids: set[uuid.UUID] = {e.saved_job_id for e in events if e.saved_job_id}
    for e in events:
        ids.update(uuid.UUID(c) for c in e.review_candidates or [])
    rows = (
        await db.execute(
            select(
                SavedJob.id,
                SavedJob.job_listing_id,
                SavedJob.is_archived,
                func.coalesce(SavedJob.custom_company, JobListing.company).label(
                    "company"
                ),
                func.coalesce(SavedJob.custom_title, JobListing.title).label("title"),
                PipelineStage.name.label("stage"),
            )
            .join(JobListing, SavedJob.job_listing_id == JobListing.id)
            .outerjoin(PipelineStage, SavedJob.pipeline_stage_id == PipelineStage.id)
            .where(SavedJob.id.in_(ids), SavedJob.user_id == events[0].user_id)
        )
    ).all()
    job_of = {r.id: r for r in rows}
    listing_of = {r.id: r.job_listing_id for r in rows}
    stage_of = dict(
        (
            await db.execute(
                select(PipelineStage.id, PipelineStage.name).where(
                    PipelineStage.user_id == events[0].user_id
                )
            )
        ).all()
    )
    stage_names = set(stage_of.values())
    out: list[DetectedEventOut] = []
    for e in events:
        d = DetectedEventOut.model_validate(e)
        d.category = category_of(e)
        d.job_listing_id = listing_of.get(e.saved_job_id)
        if (j := job_of.get(e.saved_job_id)) is not None:
            d.company, d.title = j.company, j.title
            d.current_stage = j.stage
        else:  # not a saved job: the names read from the email, if any
            d.company, d.title = e.job_company, e.job_title
            if d.company and not d.company[0].isalnum():
                d.company = None  # a leftover like ".io" stored by an older scan
            # An older scan may have kept a sentence or the sender's own name:
            # better to ask the user than to show those.
            if is_sender_person(d.company, e.from_addr):
                d.company = None
            d.title = clean_role(d.title, strict=False) if d.title else None
        d.stage_missing = bool(e.target_stage) and e.target_stage not in stage_names
        if e.previous_stage_id is not None:
            d.previous_stage = stage_of.get(e.previous_stage_id)
        d.mail_link = mail_link(
            provider,
            subject=e.subject,
            email_id=email_id_of(e.logical_key),
            folder=e.folder,
            from_addr=e.from_addr,
        )
        d.mail_search_link = mail_search_link(provider, e.subject, e.from_addr)
        if e.status in (STATUS_REVIEW, STATUS_HIDDEN):
            d.review_reason = (
                "unsure" if e.event_type == UNSURE else e.match_evidence or "no_match"
            )
            for c in e.review_candidates or []:
                r = job_of.get(uuid.UUID(c))
                if r is not None and not r.is_archived:
                    d.candidates.append(
                        MatchCandidateOut(
                            company=r.company,
                            title=r.title,
                            job_listing_id=r.job_listing_id,
                            saved_job_id=r.id,
                        )
                    )
        out.append(d)
    return out


def category_of(e: DetectedEvent) -> str:
    """Where the Email Updates page shows an item. Only an important update
    with an unclear job is a question; anything low-value is hidden."""
    important = e.event_type in IMPORTANT_EVENTS
    if e.status == STATUS_AUTO_APPLIED:
        return "moved"
    if e.status == STATUS_PENDING:
        return "important" if important else "confirmation"
    if e.status == STATUS_REVIEW and important:
        return "question"
    if e.status == STATUS_UNSAVED:
        return "unsaved"
    if e.status == STATUS_CONTACT:
        return "contact"
    return "hidden"


@router.get("/providers", response_model=list[ProviderInfoOut])
async def list_providers(
    response: Response,
    user: User = Depends(get_current_user),
) -> list[ProviderInfoOut]:
    """The connect picker: every provider in order, each with its own steps.
    Public facts only (nothing about the user), so it can be cached."""
    response.headers["Cache-Control"] = "private, max-age=3600"
    return [
        ProviderInfoOut(**p.as_dict())
        for p in picker(forwarding=email_forward.enabled())
    ]


@router.get("/provider", response_model=ProviderInfoOut)
async def get_provider_for_address(
    address: str = Query(..., description="Email address to detect settings for"),
    user: User = Depends(get_current_user),
) -> ProviderInfoOut:
    """Tell the UI how to connect this address (which form/guide to show)."""
    return ProviderInfoOut(**detect_provider(address).as_dict())


@router.get("/account", response_model=EmailAccountOut | None)
async def get_connected_account(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailAccountOut | None:
    """The user's connected inbox, or null if none."""
    account = await svc.get_account(db, user.id)
    return EmailAccountOut.model_validate(account) if account else None


@router.patch("/account", response_model=EmailAccountOut)
async def update_settings(
    data: EmailSettingsRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailAccountOut:
    """Change Email Updates settings (whether sure updates move cards)."""
    account = await svc.get_account(db, user.id)
    if account is None:
        raise HTTPException(status_code=404, detail="No email connected")
    account.auto_move = data.auto_move
    await db.commit()
    await db.refresh(account)
    return EmailAccountOut.model_validate(account)


@router.post("/connect", response_model=EmailAccountOut, status_code=201)
async def connect_account(
    data: EmailConnectRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailAccountOut:
    """Connect (or reconnect) a mailbox; the app-password is encrypted at rest."""
    account = await svc.connect_account(db, user.id, data)
    await db.commit()
    return EmailAccountOut.model_validate(account)


@router.delete("/account", status_code=204)
async def disconnect_account(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Disconnect the inbox and delete its detected events."""
    await svc.disconnect_account(db, user.id)
    await db.commit()


CHECK_RUNNING = "A check is running. Try again in a moment."


async def _no_check_running(
    db: AsyncSession, user_id: uuid.UUID
) -> EmailAccount | None:
    """The user's inbox, or 409 while a check (or re-check) runs: it could be
    placing the same email at the same time."""
    account = await svc.get_account(db, user_id)
    if (
        account is not None
        and await email_scan_runs.active_run(db, account.id) is not None
    ):
        raise HTTPException(status_code=409, detail=CHECK_RUNNING)
    return account


def _run_out(run: EmailScanRun, account: EmailAccount, now: datetime) -> ScanRunOut:
    out = ScanRunOut.model_validate(run)
    out.paused = email_scan_runs.is_paused(run, now)
    out.wait_until = email_sync_state.backoff_until(account, now)
    return out


@router.post("/scan", response_model=ScanRunOut, status_code=202)
async def scan_inbox(
    data: ScanStartIn | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScanRunOut:
    """Start checking the inbox + spam (or, with ``kind: look_back``, reading
    the last ``days`` again). The server runs it by itself in small saved
    steps, so leaving the page or a server restart doesn't lose it; the page
    asks ``GET /scan-runs/latest`` how it's going. A press while a check is
    already going returns that one."""
    data = data or ScanStartIn()
    account = await svc.get_account(db, user.id)
    if account is None:
        raise HTTPException(status_code=404, detail="No email account connected")
    now = datetime.now(tz=UTC)
    if until := email_sync_state.backoff_until(account, now):
        raise HTTPException(
            status_code=429,
            detail=(
                "The mail server asked us to slow down. "
                f"Try again after {until:%H:%M} UTC."
            ),
            headers={"Retry-After": str(max(1, int((until - now).total_seconds())))},
        )
    run, created = await email_scan_runs.create_run(
        db, account, data.kind, data.days if data.kind == KIND_LOOK_BACK else None
    )
    if created:
        email_scan_runs.start(run.id, run.claim_token)
    return _run_out(run, account, now)


@router.get("/scan-runs/latest", response_model=ScanRunOut | None)
async def latest_scan_run(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScanRunOut | None:
    """The check going now, or else the last one (null: never checked)."""
    account = await svc.get_account(db, user.id)
    if account is None:
        return None
    run = await email_scan_runs.active_run(db, account.id)
    if run is None:
        runs = await email_scan_runs.recent_runs(db, account.id, 1)
        run = runs[0] if runs else None
    return _run_out(run, account, datetime.now(tz=UTC)) if run else None


@router.get("/scan-runs", response_model=list[ScanRunOut])
async def recent_scan_runs(
    limit: int = Query(5, ge=1, le=20),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ScanRunOut]:
    """The last few checks, newest first."""
    account = await svc.get_account(db, user.id)
    if account is None:
        return []
    now = datetime.now(tz=UTC)
    return [
        _run_out(r, account, now)
        for r in await email_scan_runs.recent_runs(db, account.id, limit)
    ]


@router.get("/events", response_model=list[DetectedEventOut])
async def list_events(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DetectedEventOut]:
    """Detected updates and needs-review items awaiting the user, newest
    first. Not capped: items stay until resolved or dismissed."""
    rows = await email_review.list_pending(db, user.id)
    account = await svc.get_account(db, user.id)
    return await _events_out(db, account.provider if account else "", rows)


@router.get("/updates", response_model=EmailUpdatesOut)
async def email_updates(
    state: Literal["new", "done"] = "new",
    group: Literal["scan", "job"] = "scan",
    offset: int = Query(0, ge=0),
    sort: Literal["newest", "oldest"] = "newest",
    by: Literal["email", "found"] = "email",
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailUpdatesOut:
    """The Email updates page (spec 058 E2): New (not cleared yet) or Done
    (cleared in the last 30 days), grouped by the check that found them or by
    job, the newest 200 emails at a time (``offset`` + ``has_more`` for the
    rest). ``new_count`` is the badge count. Other emails still New after two
    weeks move to Done first, so New can't grow forever."""
    if await email_inbox.clear_old_other(db, user.id):
        await db.commit()
    groups, more = await email_inbox.list_updates(
        db, user.id, state, group, offset=offset, sort=sort, by=by
    )
    account = await svc.get_account(db, user.id)
    provider = account.provider if account else ""
    rows = await _events_out(db, provider, [e for g in groups for e in g.events])
    out_of = {r.id: r for r in rows}
    out: list[UpdateGroupOut] = []
    for g in groups:
        events = [out_of[e.id] for e in g.events]
        job = None
        if g.saved_job_id is not None:
            first = events[0]
            job = UpdateGroupJob(
                saved_job_id=g.saved_job_id,
                job_listing_id=first.job_listing_id,
                company=first.company,
                title=first.title,
            )
        out.append(
            UpdateGroupOut(
                key=g.key,
                kind=g.kind,
                scan=UpdateGroupScan.model_validate(g.run, from_attributes=True)
                if g.run
                else None,
                job=job,
                count=g.count,
                events=events,
            )
        )
    return EmailUpdatesOut(
        state=state,
        group=group,
        new_count=await email_inbox.count_new(db, user.id),
        groups=out,
        has_more=more,
        months=await email_inbox.months(db, user.id, state, by) if not offset else [],
        next_offset=offset + email_inbox.PAGE_SIZE if more else None,
    )


@router.post("/updates/clear", response_model=ClearUpdatesOut)
async def clear_updates(
    data: ClearUpdatesIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ClearUpdatesOut:
    """Clear updates from New: they move to Done. Nothing is deleted and no
    card moves. An update still waiting for the user's answer stays under
    Needs you (``skipped`` says how many)."""
    n, skipped = await email_inbox.clear(db, user.id, **data.model_dump())
    await db.commit()
    return ClearUpdatesOut(
        changed=n,
        new_count=await email_inbox.count_new(db, user.id),
        skipped=skipped,
    )


@router.post("/updates/unclear", response_model=ClearUpdatesOut)
async def unclear_updates(
    data: ClearUpdatesIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ClearUpdatesOut:
    """Move updates from Done back to New."""
    n = await email_inbox.move_back(db, user.id, **data.model_dump())
    await db.commit()
    return ClearUpdatesOut(
        changed=n, new_count=await email_inbox.count_new(db, user.id)
    )


@router.post("/events/{event_id}/apply", response_model=DetectedEventOut)
async def apply_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Approve a detected update — move the card to the target stage."""
    ev = await email_review.apply_event(db, user.id, event_id)
    await db.commit()
    return DetectedEventOut.model_validate(ev)


@router.post("/events/{event_id}/resolve", response_model=DetectedEventOut)
async def resolve_event(
    event_id: uuid.UUID,
    data: ResolveEventRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Say which saved job a needs-review email is about (and, if it was
    unsure, what it says). It becomes a pending update; nothing moves yet."""
    ev = await email_review.resolve_event(
        db, user.id, event_id, data.saved_job_id, data.event_type
    )
    await db.commit()
    account = await svc.get_account(db, user.id)
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/track", response_model=DetectedEventOut)
async def track_event(
    event_id: uuid.UUID,
    data: TrackEventRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Add the job an unsaved update is about to My Jobs, in the stage the
    email describes. Only on the user's click; nothing else moves. Not while
    a check runs (it could place the same email)."""
    account = await _no_check_running(db, user.id)
    provider = account.provider if account else ""
    ev = await email_review.track_event(
        db, user.id, event_id, data.company.strip(), data.title.strip(), provider
    )
    await db.commit()
    (out,) = await _events_out(db, provider, [ev])
    return out


@router.get("/events/{event_id}/link-options", response_model=list[JobOption])
async def event_link_options(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[JobOption]:
    """The saved jobs an unsaved update could be about, likeliest first."""
    return await job_links.event_options(db, user.id, event_id)


@router.post("/events/{event_id}/link", response_model=DetectedEventOut)
async def link_event(
    event_id: uuid.UUID,
    data: LinkEventRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """The update is about one of the user's saved jobs: put it there and move
    that card forward. Undo reverses it like any applied update. Not while a
    check runs (it could place the same email)."""
    account = await _no_check_running(db, user.id)
    ev = await job_links.link_event(db, user.id, event_id, data.saved_job_id)
    await db.commit()
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/unlink", response_model=DetectedEventOut)
async def unlink_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Undo "It's one of my jobs", or "Not this job" / "Wrong job" on the
    app's placement: the card goes back and the update is listed again, to
    link elsewhere or add as a new job. ``unlink_undo`` puts it all back.
    Not while a check runs (it could place the same email)."""
    account = await _no_check_running(db, user.id)
    ev, undo = await job_links.unlink_event(db, user.id, event_id)
    await db.commit()
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    out.unlink_undo = undo
    return out


@router.post("/events/{event_id}/unlink/undo", response_model=DetectedEventOut)
async def undo_unlink_event(
    event_id: uuid.UUID,
    data: UnlinkUndo,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Undo "Not this job" / "Wrong job": every email it touched and the job,
    exactly as they were. Not while a check runs."""
    account = await _no_check_running(db, user.id)
    ev = await job_links.undo_unlink(db, user.id, event_id, data)
    await db.commit()
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.get("/events/{event_id}/message", response_model=EmailMessageOut)
async def view_event_email(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailMessageOut:
    """Open the email behind a detected update — fetched read-only from the
    user's mailbox when asked, never stored, returned as plain text."""
    ev = await db.scalar(
        select(DetectedEvent).where(
            DetectedEvent.id == event_id, DetectedEvent.user_id == user.id
        )
    )
    if ev is None:
        raise HTTPException(status_code=404, detail="Detected event not found")
    if ev.email_forward_id is not None:
        # Forwarded emails aren't kept (spec 070): only who, what and when.
        raise HTTPException(
            status_code=404,
            detail="The app doesn't keep emails you forward. It's in your own "
            "email, in Sent.",
        )
    account = await svc.get_account(db, user.id)
    if account is None or account.id != ev.email_account_id:
        raise HTTPException(status_code=404, detail="That mailbox isn't connected")
    try:
        viewed = await email_view.view_email(account, ev)
    except email_view.EmailGone:
        raise HTTPException(
            status_code=404,
            detail="This email is no longer in your mailbox (moved or deleted).",
        ) from None
    except email_sync.SyncInterrupted:
        raise HTTPException(
            status_code=502, detail="Couldn't reach your mailbox. Try again."
        ) from None
    return EmailMessageOut(
        subject=viewed.subject,
        from_addr=viewed.from_addr,
        date=viewed.date,
        text=viewed.text,
        mail_link=mail_link(
            account.provider,
            subject=viewed.subject,
            email_id=email_id_of(ev.logical_key),
            folder=ev.folder,
            from_addr=viewed.from_addr,
        ),
        mail_search_link=mail_search_link(
            account.provider, viewed.subject, viewed.from_addr
        ),
    )


@router.get("/job-emails/latest", response_model=list[JobEmailLatestOut])
async def job_emails_latest(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[JobEmailLatestOut]:
    """For every saved job with emails, the one that explains where its card
    sits — so the board can show "moved here by an email" on each card without
    a request per card."""
    account = await svc.get_account(db, user.id)
    provider = account.provider if account else ""
    return [
        JobEmailLatestOut(
            saved_job_id=ev.saved_job_id,
            event_id=ev.id,
            event_type=ev.event_type,
            status=ev.status,
            target_stage=ev.target_stage,
            email_date=ev.email_date,
            created_at=ev.created_at,
            mail_link=mail_link(
                provider,
                subject=ev.subject,
                email_id=email_id_of(ev.logical_key),
                folder=ev.folder,
                from_addr=ev.from_addr,
            ),
            mail_search_link=mail_search_link(provider, ev.subject, ev.from_addr),
            count=count,
            scan_started_at=ev.scan_started_at,
        )
        for ev, count in await email_review.latest_by_job(db, user.id)
    ]


@router.get("/job-emails", response_model=list[DetectedEventOut])
async def job_emails(
    job_listing_id: uuid.UUID = Query(..., description="The job's listing id"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DetectedEventOut]:
    """Emails tied to one of the user's saved jobs (by its listing), newest
    first — so the job's page can list them and open each one."""
    saved_ids = list(
        await db.scalars(
            select(SavedJob.id).where(
                SavedJob.user_id == user.id, SavedJob.job_listing_id == job_listing_id
            )
        )
    )
    if not saved_ids:
        return []
    rows = list(
        await db.scalars(
            select(DetectedEvent)
            .where(
                DetectedEvent.user_id == user.id,
                DetectedEvent.saved_job_id.in_(saved_ids),
                DetectedEvent.status != "dismissed",
            )
            .order_by(DetectedEvent.created_at.desc())
        )
    )
    account = await svc.get_account(db, user.id)
    return await _events_out(db, account.provider if account else "", rows)


@router.post("/job-emails/seen", status_code=204)
async def job_emails_seen(
    data: JobEmailsSeenIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The user opened this job: its new emails are seen (spec 027)."""
    await email_review.mark_seen(db, user.id, data.job_listing_id)
    await db.commit()
    return Response(status_code=204)


@router.get("/job-emails/unseen", response_model=list[UnseenOut])
async def job_emails_unseen(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[UnseenOut]:
    """Saved jobs with new emails, for the board's dot (spec 027)."""
    return [
        UnseenOut(saved_job_id=sid, count=n)
        for sid, n in await email_review.unseen_by_job(db, user.id)
    ]


@router.get("/new", response_model=list[DetectedEventOut])
async def new_on_your_jobs(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DetectedEventOut]:
    """New emails on your jobs: kept on a job, not seen yet (14 days)."""
    account = await svc.get_account(db, user.id)
    rows = await email_review.list_new(db, user.id)
    return await _events_out(db, account.provider if account else "", rows)


@router.get("/looked-at", response_model=list[DetectedEventOut])
async def looked_at(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DetectedEventOut]:
    """Job-looking emails not put on a job (30 days): nothing disappears
    silently (spec 027)."""
    account = await svc.get_account(db, user.id)
    rows = await email_review.list_looked_at(db, user.id)
    return await _events_out(db, account.provider if account else "", rows)


@router.post("/events/{event_id}/keep", response_model=DetectedEventOut)
async def keep_event(
    event_id: uuid.UUID,
    data: KeepEventRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """ "This is about my job": put a looked-at email on that saved job. Not
    while a scan or re-check runs (it could place the same email)."""
    account = await _no_check_running(db, user.id)
    ev = await email_review.keep_on_job(db, user.id, event_id, data.saved_job_id)
    await db.commit()
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/put-on", response_model=DetectedEventOut)
async def put_event_on_job(
    event_id: uuid.UUID,
    data: PutOnRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Wrong job, or on no job: put an email that moved nothing on the saved
    job it is really about, or on none (spec 064)."""
    account = await _no_check_running(db, user.id)
    ev = await email_review.put_on_job(db, user.id, event_id, data.saved_job_id)
    await db.commit()
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/put-on/undo", response_model=DetectedEventOut)
async def undo_put_event_on_job(
    event_id: uuid.UUID,
    data: PutOnUndoRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Undo "Wrong job? Change": the email exactly as it was."""
    ev = await email_review.undo_put_on(db, user.id, event_id, data.model_dump())
    await db.commit()
    account = await svc.get_account(db, user.id)
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/unkeep", response_model=DetectedEventOut)
async def unkeep_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Undo "This is about my job": back to Looked at, not shown."""
    ev = await email_review.unkeep(db, user.id, event_id)
    await db.commit()
    account = await svc.get_account(db, user.id)
    (out,) = await _events_out(db, account.provider if account else "", [ev])
    return out


@router.post("/events/{event_id}/dismiss", response_model=DetectedEventOut)
async def dismiss_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Reject a detected update — move nothing. Not while a check runs."""
    await _no_check_running(db, user.id)
    ev = await email_review.dismiss_event(db, user.id, event_id)
    await db.commit()
    return DetectedEventOut.model_validate(ev)


@router.post("/events/{event_id}/undo", response_model=DetectedEventOut)
async def undo_event(
    event_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DetectedEventOut:
    """Reverse an applied update — put the card back where it was."""
    ev = await email_review.undo_event(db, user.id, event_id)
    await db.commit()
    return DetectedEventOut.model_validate(ev)
