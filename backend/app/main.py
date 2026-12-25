"""FastAPI application entry point."""

import logging
from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import UTC, datetime, timedelta

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api.v1.router import api_router
from app.config import settings
from app.database import AsyncSessionLocal
from app.mcp_server import build_mcp_app
from app.services import bug_reports
from app.services.allowance import AllowanceExceeded
from app.utils import log_scrub
from app.utils.rate_limit import rate_limit_key
from app.version import api_version

# Spec 092: no log line ever carries a Social Security number (always on).
log_scrub.install()

logger = logging.getLogger(__name__)

# The Claude custom-connector MCP app (None when MCP_PUBLIC_URL is unset).
mcp_app = build_mcp_app()


@asynccontextmanager
async def _scheduler_lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Start/stop the background job scheduler."""
    from app.services.notifications import send_follow_up_reminders
    from app.services.users import purge_deleted_users

    scheduler = AsyncIOScheduler()
    scheduler.add_job(
        send_follow_up_reminders,
        trigger="interval",
        hours=1,
        args=[AsyncSessionLocal],
        id="follow_up_reminders",
        replace_existing=True,
    )
    scheduler.add_job(
        purge_deleted_users,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="purge_deleted_users",
        replace_existing=True,
    )
    from app.profile.migrate import apply_pending

    # Spec 088: accounts not yet on the career profile store move onto it once,
    # a minute after start (the import only reads the old rows).
    scheduler.add_job(
        apply_pending,
        trigger="date",
        run_date=datetime.now(UTC) + timedelta(seconds=60),
        id="profile_store_apply_pending",
        replace_existing=True,
    )
    from app.services import ssn_scrub

    # Spec 092: any Social Security number in a saved answer is removed, at
    # every start (always on; logs only how many).
    scheduler.add_job(
        ssn_scrub.scrub,
        trigger="date",
        run_date=datetime.now(UTC) + timedelta(seconds=20),
        id="ssn_scrub",
        replace_existing=True,
    )
    # ...and once a day (spec 093), for a server that stays up for weeks.
    scheduler.add_job(
        ssn_scrub.scrub,
        trigger="interval",
        hours=24,
        id="ssn_scrub_daily",
        replace_existing=True,
    )
    from app.services import keep_warm

    if keep_warm.public_url():
        scheduler.add_job(
            keep_warm.ping,
            trigger="interval",
            minutes=keep_warm.EVERY_MINUTES,
            id="keep_warm",
            replace_existing=True,
        )
    from app.services.extension_connect import purge_connect_requests

    scheduler.add_job(
        purge_connect_requests,
        trigger="interval",
        hours=6,
        args=[AsyncSessionLocal],
        id="purge_connect_requests",
        replace_existing=True,
    )
    from app.services.allowance import purge_old_usage

    scheduler.add_job(
        purge_old_usage,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="purge_old_usage",
        replace_existing=True,
    )
    from app.services.email_review import purge_looked_at_job

    # "Looked at, not shown" keeps 30 days, at most 500 (spec 027).
    scheduler.add_job(
        purge_looked_at_job,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="purge_looked_at",
        replace_existing=True,
    )
    from app.services.apply_runs import sweep_job

    # Apply with Claude (spec 022): idle runs stop, photos go after 30 days.
    scheduler.add_job(
        sweep_job,
        trigger="interval",
        hours=6,
        args=[AsyncSessionLocal],
        id="apply_sweep",
        replace_existing=True,
    )
    from app.services.saved_searches import refresh_saved_searches

    scheduler.add_job(
        refresh_saved_searches,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="refresh_saved_searches",
        replace_existing=True,
    )
    from app.services.job_search import ingest_curated_jobs, mark_expired_listings

    scheduler.add_job(
        mark_expired_listings,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="mark_expired_listings",
        replace_existing=True,
    )
    scheduler.add_job(
        ingest_curated_jobs,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="ingest_curated_jobs",
        replace_existing=True,
    )
    from app.services.posting_check import check_due as check_postings

    # Is the posting still open? (spec 070 B): saved jobs not applied to yet,
    # each at most once a day, a small batch an hour, never on a page load.
    scheduler.add_job(
        check_postings,
        trigger="interval",
        hours=1,
        next_run_time=datetime.now(UTC) + timedelta(minutes=5),
        args=[AsyncSessionLocal],
        id="posting_check",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.services.resume_history import read_unread_resumes

    # Résumés never read into details (spec 020): soon after start, then hourly.
    scheduler.add_job(
        read_unread_resumes,
        trigger="interval",
        hours=1,
        next_run_time=datetime.now(UTC) + timedelta(minutes=2),
        args=[AsyncSessionLocal],
        id="read_unread_resumes",
        replace_existing=True,
    )
    from app.services.ai_boost import check_models, purge_cache

    # Smart boost (spec 049): each AI model really asked to say OK once a day
    # (a retired one is reported), and answers past their 7 days swept.
    scheduler.add_job(
        check_models,
        trigger="interval",
        hours=24,
        next_run_time=datetime.now(UTC) + timedelta(minutes=3),
        args=[AsyncSessionLocal],
        id="ai_model_check",
        replace_existing=True,
    )
    scheduler.add_job(
        purge_cache,
        trigger="interval",
        hours=24,
        args=[AsyncSessionLocal],
        id="ai_cache_purge",
        replace_existing=True,
    )
    from app.profile.shared import promote_daily as profile_wordings

    # Career profile (spec 083, D9): wordings enough people agree on are
    # shared (a question's words and its field only, never an answer).
    scheduler.add_job(
        profile_wordings,
        trigger="interval",
        hours=24,
        next_run_time=datetime.now(UTC) + timedelta(minutes=7),
        args=[AsyncSessionLocal],
        id="profile_shared_wordings",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.profile.shadow import purge as profile_shadow_purge

    # Profile matcher (spec 084, D42): shadow reports are kept 30 days.
    scheduler.add_job(
        profile_shadow_purge,
        trigger="interval",
        hours=24,
        next_run_time=datetime.now(UTC) + timedelta(minutes=9),
        args=[AsyncSessionLocal],
        id="profile_matcher_shadow_purge",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.profile.fill_map import purge_daily as fill_map_purge

    # AI page maps (spec 087 PR 6): kept 30 days after they were last used.
    scheduler.add_job(
        fill_map_purge,
        trigger="interval",
        hours=24,
        next_run_time=datetime.now(UTC) + timedelta(minutes=10),
        args=[AsyncSessionLocal],
        id="fill_map_purge",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.services.fill_rate_watch import check_drops as fill_rate_watch

    # Fill rates (spec 085 B2): a hiring system whose fill rate dropped in
    # the last day is reported once (counts and system names only).
    scheduler.add_job(
        fill_rate_watch,
        trigger="interval",
        hours=24,
        next_run_time=datetime.now(UTC) + timedelta(minutes=11),
        args=[AsyncSessionLocal],
        id="fill_rate_watch",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.services.admin_service import health_watch

    # Bugs & ideas (spec 032): a service turning down is reported once.
    scheduler.add_job(
        health_watch,
        trigger="interval",
        minutes=15,
        args=[AsyncSessionLocal],
        id="health_watch",
        replace_existing=True,
    )
    from app.services.bots.engine import sweep_job as bot_sweep
    from app.services.bots.service import schedule_job as bot_schedule

    # Job bots (spec 046): start bots whose time has come (a time missed while
    # the server slept runs once on wake), and end runs left hanging.
    scheduler.add_job(
        bot_schedule,
        trigger="interval",
        minutes=5,
        next_run_time=datetime.now(UTC) + timedelta(minutes=1),
        id="bot_schedule",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.add_job(
        bot_sweep,
        trigger="interval",
        minutes=15,
        id="bot_sweep",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.services.notify.service import digest_job

    # The morning summary (spec 046 E): each user's at their own time.
    scheduler.add_job(
        digest_job,
        trigger="interval",
        minutes=10,
        id="morning_summary",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    from app.services import email_scan_runs

    # Email checks (spec 058): runs a restart paused or killed carry on —
    # right away at start, then checked every 30 s.
    email_scan_runs.begin()
    scheduler.add_job(
        email_scan_runs.resume_stale,
        trigger="interval",
        seconds=email_scan_runs.RESUME_EVERY_S,
        next_run_time=datetime.now(UTC),
        id="email_scan_resume",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    try:
        yield
    finally:
        # Each running email check saves its step and waits for the next server.
        await email_scan_runs.shutdown()
        scheduler.shutdown(wait=False)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """App lifespan. Forwards the MCP session-manager lifespan (required for the
    connector to work) and runs the scheduler."""
    async with AsyncExitStack() as stack:
        if mcp_app is not None:
            # MUST enter the MCP app's lifespan or its session manager never
            # initializes and every connector request errors.
            await stack.enter_async_context(mcp_app.lifespan(app))
        await stack.enter_async_context(_scheduler_lifespan(app))
        yield


# Rate limiter — 60 requests/minute per authenticated user (IP fallback)
limiter = Limiter(key_func=rate_limit_key, default_limits=["60/minute"])

app = FastAPI(
    title="Job Enhancer API",
    version="1.0.0",
    description="Job Search Assistant MVP — FastAPI backend",
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
    lifespan=lifespan,
)

# Rate limiting error handler
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)  # type: ignore[arg-type]

# CORS — only allow configured origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)


@app.exception_handler(422)
async def validation_exception_handler(
    request: Request, exc: Exception
) -> JSONResponse:
    # A coded error (spec 083: {"code": "BAD_VALUE", "field", "expected"})
    # keeps its shape; everything else stays a plain message.
    if isinstance(exc, HTTPException) and isinstance(exc.detail, dict):
        content = {"detail": exc.detail}
    else:
        content = {"detail": str(exc)}
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content=content,
    )


@app.exception_handler(RequestValidationError)
async def request_validation_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Spec 093: a request the app cannot read is answered with WHERE the
    problem is and WHAT it is, never with what was sent (FastAPI's own reply
    repeats the sender's input, which then lands in a report or a log)."""
    errors = [
        {"type": e.get("type"), "loc": list(e.get("loc") or ()), "msg": e.get("msg")}
        for e in exc.errors()
    ]
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, content={"detail": errors}
    )


@app.exception_handler(AllowanceExceeded)
async def allowance_exceeded_handler(
    request: Request, exc: AllowanceExceeded
) -> JSONResponse:
    """Over today's free allowance (spec 019): a plain message, the reset time
    and what still works. Nothing was spent."""
    return JSONResponse(status_code=429, content={"detail": exc.detail()})


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Last-resort 500 handler — logs the error, never leaks internals, and
    keeps it in Bugs & ideas (spec 032) with no user. Keeping it can never
    raise or come back here: a failure there is only logged."""
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    try:
        await bug_reports.catch_server_error(request, exc)
    except Exception:  # noqa: BLE001 — never report the reporting
        logger.warning("Couldn't keep a server error", exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Internal server error"},
    )


@app.get("/health", tags=["Health"], include_in_schema=False)
async def health() -> dict:
    return {"status": "ok", "version": api_version()}


# Mount all v1 routes
app.include_router(api_router)

# Mount the Claude connector (MCP) at ROOT when configured — registered LAST so
# the REST routes above match first; only the MCP endpoint (/mcp) and its OAuth
# metadata (/.well-known/oauth-protected-resource/mcp) fall through to it, at the
# origin root where Claude expects them. FastMCP owns auth on those paths
# (Supabase OAuth), independent of the REST Bearer-token dependency.
if mcp_app is not None:
    app.mount("/", mcp_app)
