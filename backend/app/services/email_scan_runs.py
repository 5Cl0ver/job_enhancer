"""Email checks the server finishes by itself (spec 058).

"Check email" used to be the page calling ``POST /email/scan`` again and
again, each pass committing only at its end (about a minute of work): a
server restart lost the pass, and leaving the page stopped the scan. Now a
press creates an :class:`EmailScanRun` and the server works through it in
small steps (``STEP_SECONDS`` of mail each). Every step commits its found
emails, its cursors and a heartbeat, so a restart costs seconds, not a pass.

- **Resume**: ``resume_stale`` (at startup, then every 30 s) picks up runs
  left "queued" by a graceful stop or "running" with an old heartbeat (the
  server was killed). A compare-and-set update claims each one, so two
  servers never run it twice. Emails already stored are skipped by their
  keys, so nothing is doubled.
- **Shutdown**: ``shutdown`` asks the running step to stop at its next batch
  (its clock jumps past the deadline), saves it, and marks the run queued
  ("the app is restarting, it will carry on").
- **Drops**: a dropped connection reconnects within the run up to
  ``RECONNECTS`` times; only a rate limit, or drops past that, sets the
  account's backoff.
- **Look further back** (kind ``look_back``) reads a window again with its own
  cursors (kept on the run, the account's are left alone) and never moves a
  card. It runs once by itself after an update that changes the sorting
  rules (``RULES_VERSION``).

How emails are sorted and matched is unchanged: each step calls the same
``email_sync`` + ``detect_events`` a pass did.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import math
import threading
import time
import uuid
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import AsyncSessionLocal
from app.models.email_account import STATUS_CONNECTED, STATUS_ERROR, EmailAccount
from app.models.email_scan_run import (
    ACTIVE_STATES,
    KIND_LOOK_BACK,
    KIND_SCAN,
    STATE_DONE,
    STATE_FAILED,
    STATE_QUEUED,
    STATE_RUNNING,
    STATE_STOPPED,
    EmailScanRun,
)
from app.services import (
    bug_reports,
    email_review,
    email_sync,
    email_sync_state,
    job_links,
)
from app.services.email_imap import ImapAuthError
from app.services.email_prefilter import company_tokens
from app.services.email_scan import _candidate_jobs, detect_events
from app.utils import crypto

logger = logging.getLogger(__name__)

# Raise this when an update changes how emails are sorted or matched: every
# inbox then gets one "Look further back" run by itself.
RULES_VERSION = 1
LOOK_BACK_DAYS = 30
MAX_LOOK_BACK_DAYS = 45

STEP_SECONDS = 15.0  # mail read per step: the most a hard kill can lose
STEP_BODIES = 100
STEP_JUNK_SHARE = 20
STALE_AFTER = timedelta(seconds=90)  # no heartbeat for this long: server gone
RESUME_EVERY_S = 30
MAX_PASSES = 500
IDLE_PASSES = 5  # steps in a row that read nothing: stop rather than spin
RECONNECTS = 3
RECONNECT_WAIT_S = 5.0
SHUTDOWN_WAIT_S = 40.0  # below render.yaml's maxShutdownDelaySeconds

LOGIN_FAILED_TEXT = "Login failed — check your app password."
UNREACHABLE_TEXT = "Could not reach the mail server."

# Outcomes of one step.
_MORE, _DONE, _DROPPED, _RATE_LIMITED = "more", "done", "dropped", "rate_limited"
_IDLE = "idle"  # more to read, but this step got nowhere

_TASKS: dict[uuid.UUID, asyncio.Task] = {}
_STOP = threading.Event()  # read from the sync worker thread too


def sessions():
    """The session maker runs use (tests point it at their own database)."""
    return AsyncSessionLocal


def _now() -> datetime:
    return datetime.now(tz=UTC)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)  # SQLite returns naive datetimes
    return dt


def _clock() -> float:
    """The step's clock: past any deadline once the server is stopping, so
    the sync stops before its next batch and keeps what it read."""
    return math.inf if _STOP.is_set() else time.monotonic()


# --------------------------------------------------------------------------- #
# Reading and creating runs
# --------------------------------------------------------------------------- #
async def active_run(db: AsyncSession, account_id: uuid.UUID) -> EmailScanRun | None:
    return await db.scalar(
        select(EmailScanRun).where(
            EmailScanRun.account_id == account_id,
            EmailScanRun.state.in_(ACTIVE_STATES),
        )
    )


async def recent_runs(
    db: AsyncSession, account_id: uuid.UUID, limit: int = 5
) -> list[EmailScanRun]:
    return list(
        await db.scalars(
            select(EmailScanRun)
            .where(EmailScanRun.account_id == account_id)
            .order_by(EmailScanRun.started_at.desc(), EmailScanRun.id)
            .limit(limit)
        )
    )


def is_paused(run: EmailScanRun, now: datetime | None = None) -> bool:
    """Waiting for the server to come back: stopped for a restart, or its
    server went quiet (killed) and the next one hasn't picked it up yet."""
    if run.state == STATE_QUEUED:
        return run.stop_reason == "restarting"
    if run.state != STATE_RUNNING:
        return False
    beat = _aware(run.heartbeat_at)
    return beat is not None and beat < (now or _now()) - STALE_AFTER


async def create_run(
    db: AsyncSession,
    account: EmailAccount,
    kind: str = KIND_SCAN,
    days: int | None = None,
) -> tuple[EmailScanRun, bool]:
    """A new run for the account, or the one already going (False). The
    database allows one active run per account, so two presses at once (or
    a press during a resumed run) can't start a second."""
    existing = await active_run(db, account.id)
    if existing is not None:
        return existing, False
    now = _now()
    run = EmailScanRun(
        id=uuid.uuid4(),
        user_id=account.user_id,
        account_id=account.id,
        kind=kind,
        state=STATE_RUNNING,
        started_at=now,
        heartbeat_at=now,
        claim_token=uuid.uuid4().hex,
        window_days=(
            min(days or LOOK_BACK_DAYS, MAX_LOOK_BACK_DAYS)
            if kind == KIND_LOOK_BACK
            else email_sync.BACKFILL_DAYS
        ),
    )
    db.add(run)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await active_run(db, account.id)
        if existing is None:
            raise
        return existing, False
    return run, True


# --------------------------------------------------------------------------- #
# Running
# --------------------------------------------------------------------------- #
def start(run_id: uuid.UUID, token: str) -> None:
    """Work through the run in the background (once per process), as the
    holder of ``token`` — the claim written on the run when it was created
    or picked up. A server whose claim was replaced stops at its next save."""
    task = _TASKS.get(run_id)
    if task is not None and not task.done():
        return
    task = asyncio.create_task(execute(run_id, token), name=f"email-scan-{run_id}")
    _TASKS[run_id] = task
    task.add_done_callback(
        lambda t: _TASKS.pop(run_id, None) if _TASKS.get(run_id) is t else None
    )


async def wait_all() -> None:
    """Tests: wait for every run this process is working on."""
    while _TASKS:
        await asyncio.gather(*list(_TASKS.values()), return_exceptions=True)


def _cursors_from_json(data: dict | None) -> dict[str, email_sync.FolderCursor]:
    return {
        name: email_sync.FolderCursor(**fields) for name, fields in (data or {}).items()
    }


def _cursors_to_json(cursors: dict[str, email_sync.FolderCursor]) -> dict:
    return {name: asdict(c) for name, c in cursors.items()}


@dataclass
class _Plan:
    """What one step needs, read before the IMAP read so no database
    connection is held while the mail server answers."""

    host: str
    port: int
    address: str
    password: str
    cursors: dict[str, email_sync.FolderCursor]
    before: dict[str, email_sync.FolderCursor]
    opts: email_sync.SyncOptions


async def _plan(
    db: AsyncSession, run: EmailScanRun, account: EmailAccount, recheck: bool
) -> _Plan:
    """``recheck``: also read the last couple of days again (once per check,
    in its last step — every step would spend the spam folder's turn)."""
    look_back = run.kind == KIND_LOOK_BACK
    jobs = await _candidate_jobs(db, account.user_id)
    # Read again every step: what the last step stored is skipped, never doubled.
    locations, email_ids = await email_sync_state.known_keys(db, account.id)
    cursors = (
        _cursors_from_json(run.cursor)
        if look_back
        else await email_sync_state.load_cursors(db, account.id)
    )
    return _Plan(
        host=account.imap_host,
        port=account.imap_port,
        address=account.email_address,
        password=crypto.decrypt(account.secret_encrypted),
        cursors=cursors,
        before={name: replace(c) for name, c in cursors.items()},  # sync moves them
        opts=email_sync.SyncOptions(
            backfill_days=run.window_days or email_sync.BACKFILL_DAYS,
            recheck_days=email_sync.RECHECK_DAYS if recheck and not look_back else 0,
            body_cap=STEP_BODIES,
            junk_share=STEP_JUNK_SHARE,
            time_budget_s=STEP_SECONDS,
            saved_companies=company_tokens([j["company"] for j in jobs]),
            known_locations=locations,
            known_email_ids=email_ids,
            clock=_clock,
        ),
    )


async def _read(plan: _Plan) -> tuple[email_sync.SyncResult | None, str]:
    """The IMAP read, in a worker thread, with no database session open.
    Returns (result, outcome-if-no-result). Raises ImapAuthError."""
    try:
        result = await email_sync.sync_mailbox(
            plan.host, plan.port, plan.address, plan.password, plan.cursors, plan.opts
        )
    except ImapAuthError:
        raise
    except email_sync.SyncInterrupted as exc:  # couldn't connect or log in
        return None, (
            _RATE_LIMITED if exc.reason == email_sync.RATE_LIMITED else _DROPPED
        )
    except Exception:  # noqa: BLE001 - network trouble: try again in the run
        logger.warning("email check step could not reach the server", exc_info=True)
        return None, _DROPPED
    return result, ""


async def _record(
    db: AsyncSession,
    run: EmailScanRun,
    account: EmailAccount,
    plan: _Plan,
    result: email_sync.SyncResult,
) -> str:
    """Store what the step read, its cursors and counts (the caller commits)."""
    look_back = run.kind == KIND_LOOK_BACK
    detected = await detect_events(db, account, result.messages)
    for row in (
        *detected.created,
        *detected.review,
        *detected.hidden,
        *detected.unsaved,
        *detected.contacts,
        *detected.noted,
        *detected.looked_at,
    ):
        row.scan_run_id = run.id
    moved: list = []
    if look_back:
        run.cursor = {**(run.cursor or {}), **_cursors_to_json(result.cursors)}
    else:
        # Updates that now point at one saved job go on it (and move it, with
        # auto-move) — as after every pass before.
        placed = await job_links.promote_unsaved(db, account.user_id)
        if account.auto_move:
            moved = await email_review.auto_apply(
                db, account.user_id, [*detected.created, *placed]
            )
        await email_sync_state.save_cursors(db, account.id, result, _now())

    run.passes += 1
    run.read_count += sum(r.headers_read for r in result.reports)
    run.found += (
        len(detected.created)
        + len(detected.review)
        + len(detected.unsaved)
        + len(detected.contacts)
        + len(detected.noted)
    )
    run.moved += len(moved)

    if result.interrupted == email_sync.RATE_LIMITED:
        return _RATE_LIMITED
    if result.interrupted is not None and result.interrupted != email_sync.TIME_BUDGET:
        return _DROPPED  # connection lost / a command failed: what was read is kept
    if result.carried_over == 0 and not _STOP.is_set():
        return _DONE
    return _MORE if _progressed(plan.before, result) else _IDLE


def _progressed(
    before: dict[str, email_sync.FolderCursor], result: email_sync.SyncResult
) -> bool:
    """Did the step get anywhere? It read mail, or it moved a cursor (a first
    step on a slow server may only find where the window starts)."""
    if any(r.headers_read for r in result.reports):
        return True
    return any(before.get(name) != cur for name, cur in result.cursors.items())


async def _own(db: AsyncSession, run_id: uuid.UUID, token: str) -> bool:
    """Beat the heart, only while this server still holds the run's claim.
    False: the run ended, or another server took it (during a deploy, an old
    server may still be finishing a step) — this server must stop."""
    beat = await db.execute(
        update(EmailScanRun)
        .where(
            EmailScanRun.id == run_id,
            EmailScanRun.claim_token == token,
            EmailScanRun.state.in_(ACTIVE_STATES),
        )
        .values(heartbeat_at=_now())
        .execution_options(synchronize_session=False)
    )
    if beat.rowcount == 1:
        return True
    await db.rollback()
    logger.info("email check: claim lost, this server stops")
    return False


async def _load(
    db: AsyncSession, run_id: uuid.UUID
) -> tuple[EmailScanRun | None, EmailAccount | None]:
    run = await db.get(EmailScanRun, run_id, populate_existing=True)
    if run is None:
        return None, None
    return run, await db.get(EmailAccount, run.account_id, populate_existing=True)


async def _finish(
    db: AsyncSession,
    run: EmailScanRun,
    state: str,
    stop_reason: str | None = None,
    error_text: str | None = None,
) -> None:
    run.state = state
    run.stop_reason = stop_reason
    run.error_text = error_text
    run.finished_at = run.heartbeat_at = _now()
    await db.commit()
    logger.info(
        "email check %s ended: %s %s (%d passes, %d read, %d found)",
        run.kind,
        state,
        stop_reason or "",
        run.passes,
        run.read_count,
        run.found,
    )


async def _give_up(
    db: AsyncSession, run: EmailScanRun, account: EmailAccount, reason: str
) -> None:
    """Rate-limited, or dropped again and again: the run stops. A rate limit
    makes the account wait (backoff). Repeated drops in a check do too and
    flag the inbox; in a look back they only stop that run — "Check email"
    keeps working. A repeat failure is kept in Bugs & ideas (spec 032): the
    provider and why only, never the address or any mail."""
    stop_reason = "rate_limited" if reason == _RATE_LIMITED else "connection_lost"
    if reason != _RATE_LIMITED and run.kind == KIND_LOOK_BACK:
        await _finish(db, run, STATE_STOPPED, stop_reason)
        return
    failing = account.status == STATUS_ERROR or (account.sync_backoff_level or 0) >= 1
    email_sync_state.apply_backoff(account, _now())
    if reason != _RATE_LIMITED:
        account.status = STATUS_ERROR
        account.last_error = UNREACHABLE_TEXT
    label = "rate_limited" if reason == _RATE_LIMITED else "unreachable"
    if failing:
        await bug_reports.catch_safely(
            db,
            section="email",
            kind="email_check",
            place=f"{account.provider} {label}",
            message=f"Could not reach the mail server ({label})",
        )
    await _finish(db, run, STATE_STOPPED, stop_reason)


async def _done(db: AsyncSession, run: EmailScanRun, account: EmailAccount) -> None:
    now = _now()
    if run.kind == KIND_SCAN:
        account.last_scan_at = now
        account.status = STATUS_CONNECTED
        account.last_error = None
        email_sync_state.clear_backoff(account)
    follow_up = account.rules_version != RULES_VERSION
    account.rules_version = RULES_VERSION
    await _finish(db, run, STATE_DONE)
    if follow_up and run.kind == KIND_SCAN:
        # The sorting rules changed since this inbox was last read: read the
        # last weeks again once, by itself (never moves a card).
        look, created = await create_run(db, account, KIND_LOOK_BACK, LOOK_BACK_DAYS)
        if created:
            start(look.id, look.claim_token)


async def _pause_for_restart(db: AsyncSession, run: EmailScanRun) -> None:
    run.state = STATE_QUEUED
    run.stop_reason = "restarting"
    await db.commit()
    logger.info("email check paused for a restart after %d passes", run.passes)


async def execute(run_id: uuid.UUID, token: str) -> None:
    """Work through one run until it is done, stopped, the server stops, or
    another server takes it over. Each step: a short session to plan, the
    IMAP read with no session open, a short session to save."""
    drops = idle = 0
    finishing = False  # the last step, which also re-reads recent days
    try:
        while True:
            async with sessions()() as db:
                if not await _own(db, run_id, token):
                    return  # ended, disconnected, or taken over
                run, account = await _load(db, run_id)
                if run is None or account is None:
                    return
                if _STOP.is_set():
                    await _pause_for_restart(db, run)
                    return
                if run.passes >= MAX_PASSES or idle >= IDLE_PASSES:
                    await _finish(db, run, STATE_STOPPED, "too_long")
                    return
                plan = await _plan(db, run, account, finishing)
                await db.commit()  # the heartbeat; no transaction stays open

            try:
                result, outcome = await _read(plan)
                auth_failed = False
            except ImapAuthError:
                result, outcome, auth_failed = None, "", True

            async with sessions()() as db:
                if not await _own(db, run_id, token):
                    return  # taken over while reading: its reader saves instead
                run, account = await _load(db, run_id)
                if run is None or account is None:
                    return
                if auth_failed:
                    # Not a bug report: a wrong app password is the user's to
                    # fix, and the app tells them.
                    account.status = STATUS_ERROR
                    account.last_error = LOGIN_FAILED_TEXT
                    await _finish(db, run, STATE_FAILED, "login_failed")
                    return
                if result is not None:
                    outcome = await _record(db, run, account, plan, result)
                if outcome == _DONE and run.kind == KIND_SCAN and not finishing:
                    finishing = True  # all read: one more step re-reads 2 days
                    await db.commit()
                    continue
                if outcome == _DONE:
                    await _done(db, run, account)
                    return
                if outcome == _RATE_LIMITED:
                    await _give_up(db, run, account, _RATE_LIMITED)
                    return
                if outcome == _DROPPED:
                    drops += 1
                    if drops > RECONNECTS:
                        await _give_up(db, run, account, _DROPPED)
                        return
                    await db.commit()  # what was read before the drop is kept
                else:
                    drops = 0
                    idle = idle + 1 if outcome == _IDLE else 0
                    await db.commit()
            if outcome == _DROPPED:
                logger.info("email check: connection dropped, retry %d", drops)
                await _sleep(RECONNECT_WAIT_S * drops)
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001 - the run says it failed; the page shows it
        logger.exception("email check failed")
        with contextlib.suppress(Exception):
            async with sessions()() as db:
                if await _own(db, run_id, token):
                    run = await db.get(EmailScanRun, run_id)
                    await _finish(
                        db, run, STATE_FAILED, "error", "Something went wrong."
                    )


async def _sleep(seconds: float) -> None:
    """Wait between reconnects, but not past a shutdown."""
    end = time.monotonic() + seconds
    while not _STOP.is_set() and time.monotonic() < end:
        await asyncio.sleep(min(0.5, end - time.monotonic()))


# --------------------------------------------------------------------------- #
# Server lifecycle
# --------------------------------------------------------------------------- #
async def resume_stale() -> int:
    """Pick up runs a stopped or killed server left behind. Returns how many
    this server took."""
    if _STOP.is_set():
        return 0
    now = _now()
    cutoff = now - STALE_AFTER
    left = or_(
        EmailScanRun.state == STATE_QUEUED,
        and_(
            EmailScanRun.state == STATE_RUNNING,
            or_(
                EmailScanRun.heartbeat_at.is_(None), EmailScanRun.heartbeat_at < cutoff
            ),
        ),
    )
    taken = 0
    async with sessions()() as db:
        ids = list(await db.scalars(select(EmailScanRun.id).where(left)))
        for run_id in ids:
            task = _TASKS.get(run_id)
            if task is not None and not task.done():
                continue  # this server is on it (a long step)
            token = uuid.uuid4().hex
            claimed = await db.execute(
                update(EmailScanRun)
                .where(EmailScanRun.id == run_id, left)
                .values(
                    state=STATE_RUNNING,
                    heartbeat_at=now,
                    stop_reason=None,
                    claim_token=token,
                )
                .execution_options(synchronize_session=False)
            )
            await db.commit()
            if claimed.rowcount == 1:
                logger.info("email check picked up after a restart")
                start(run_id, token)
                taken += 1
    return taken


def begin() -> None:
    """Server start: runs may go (again)."""
    _STOP.clear()


async def shutdown(timeout: float = SHUTDOWN_WAIT_S) -> None:
    """Server stop: each run saves its step and waits, queued, for the next
    server."""
    _STOP.set()
    tasks = [t for t in _TASKS.values() if not t.done()]
    if tasks:
        await asyncio.wait(tasks, timeout=timeout)
