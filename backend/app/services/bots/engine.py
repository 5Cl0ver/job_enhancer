"""The job bot engine (spec 046 B): one bot run, start to finish, no AI.

A run is a Scout run with ``driver = "bot"``. Its criteria snapshot comes from
the same ``scout_runs._criteria`` Claude Scout uses, with the bot's own
settings on top, so the brain (``scout_rules``) reads one shape.

``start_run`` makes the run and queues the board searches as work orders for
Job Catcher (046 C; nothing is read on the boards from the server).
``execute`` then walks the server sources in order — company feeds, job APIs,
then local companies when the bot has them on (``local.run``, 046 D) — and
for each one:

1. fetches (per-request time out, retries with backoff on time outs, 429 and
   5xx); a source that fails is noted in its site health and skipped: one
   source never stops the run;
2. drops repeats within the run (source id → canonical link → company +
   title + place), titles that aren't close to the user's (every source:
   feeds list every job a company has, and APIs and boards match loosely),
   and runs ``decide_row`` on every row;
3. drops jobs already in My Jobs or seen before (as ``check_jobs`` does);
4. opens the posting when the source can and the row didn't carry it, runs
   ``decide_posting``, scores it and keeps it as a Scout finding (with a page
   copy, so it saves to My Jobs like any Scout find).

Every drop is stored with its reason (``scout_drops``); every step is in the
run's log (``scout_run_events``); server logs carry counts and source names,
never job or personal details. The run finishes with stats
``{found, dropped: {reason: n}, opened, kept, great, by_source}``.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import event, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.bots import (
    APIS,
    BOARDS,
    FEEDS,
    HEALTH_LIMIT,
    HEALTH_NEEDS_YOU,
    HEALTH_NOT_READING,
    LOCAL,
    ORDER_OPEN,
    ORDER_QUEUED,
    ORDER_SKIPPED,
    ORDER_STOPPED,
    ORDER_WAITING,
    STAGE_POSTING,
    STAGE_ROW,
    Bot,
    BotWorkOrder,
    CompanyFeed,
    ScoutDrop,
)
from app.models.resume_track import ResumeTrack
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    PICKED,
    RUN_DONE,
    RUN_RUNNING,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.models.user import User
from app.services import about_me, allowance, title_links
from app.services import scout_log as log_svc
from app.services import scout_runs as runs
from app.services import skipped_sites as sites_svc
from app.services.bots import config, health, title_learning
from app.services.bots import feeds as feeds_svc
from app.services.bots.sources import APIS as API_SOURCES
from app.services.bots.sources import FEEDS as FEED_SOURCES
from app.services.bots.sources import Item, Query, Source, SourceError
from app.services.effective_settings import effective_settings
from app.services.scout_dedupe import (
    company_key,
    job_key,
    place_key,
    title_key,
    url_key,
)
from app.services.scout_results import band
from app.services.scout_rules import (
    Criteria,
    Drop,
    Keep,
    Score,
    decide_posting,
    decide_row,
    score,
)
from app.services.scout_rules import titles as titles_mod
from app.services.scout_rules.decide import not_your_kind
from app.services.scout_rules.facts import REASONS
from app.services.scout_rules.posted import days_ago
from app.services.scout_rules.score import SCORE_VERSION
from app.services.scout_rules.text import fold
from app.services.scout_rules.years import read_years
from app.services.scout_tracks import get_track

logger = logging.getLogger(__name__)

PLAYBOOK = "bot-1"
REMOTE = {"any": "any", "only": "remote_only", "no": "no_remote"}
# The engine's own drop reasons, next to the brain's.
REPEAT, TITLE_OFF, IN_MY_JOBS, SEEN_BEFORE = (
    "repeat",
    "title_off",
    "in_my_jobs",
    "seen_before",
)
COMPANY_SKIPPED = "company_skipped"
DROP_LABELS = {
    **REASONS,
    COMPANY_SKIPPED: "A company you skip",
    REPEAT: "Listed twice",
    TITLE_OFF: "Not one of your titles",
    IN_MY_JOBS: "Already in My Jobs",
    SEEN_BEFORE: "Found before",
}
# Drops stored per run, and per reason (one flood of a reason never crowds
# out the others); past them they're only counted.
MAX_DROPS = 1500
MAX_DROPS_PER_REASON = 300
# Postings opened per source per run (feeds that list rows only).
OPEN_PER_SOURCE = 25
# Titles a run searches (APIs and the boards).
MAX_SEARCH_TITLES = 3
# Retries: tries per request and the first wait (doubling).
TRIES = 3
BACKOFF = 1.0
# Board work orders nobody picked up are skipped after this, and a run whose
# server part never finished (the server restarted) ends after STALE.
ORDER_WAIT = timedelta(minutes=30)
STALE = timedelta(hours=1)

SessionFactory = Callable[[], Any]
_sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
# The task for each run being executed (kept so it isn't garbage collected).
_tasks: set[asyncio.Task] = set()


def _now() -> datetime:
    return datetime.now(UTC)


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def session_factory() -> SessionFactory:
    from app.database import AsyncSessionLocal

    return AsyncSessionLocal


# --------------------------------------------------------------------------- #
# Criteria
# --------------------------------------------------------------------------- #
async def bot_criteria(
    db: AsyncSession, user_id: uuid.UUID, bot: Bot, track: ResumeTrack
) -> dict:
    """The run's snapshot: Scout's own ``_criteria`` for the résumé type and
    instructions, with the bot's settings on top. Pay, place, radius, remote,
    avoid words and skipped companies come from the profile unless the type
    or bot overrides them (spec 049 D)."""
    eff = await effective_settings(db, user_id, track=track, bot=bot)
    view = SimpleNamespace(
        id=bot.id,
        name=bot.name,
        source=DRIVER_BOT,
        job_count=0,
        posted_within_days=bot.posted_within_days,
        min_pay=None,
        location=eff.place_text,
        radius_miles=config.radius_miles(eff.radius, eff.radius_unit),
        remote=REMOTE.get(eff.remote, "any"),
        min_fit=config.MIN_FIT,
        extra_instructions=None,
        collection_id=None,
        auto_save=False,
        linkedin_geo_id=None,
        overrides=None,
    )
    c = await runs._criteria(db, user_id, view, track)
    c["min_pay"], c["min_pay_currency"] = eff.yearly_min_pay
    c.update(
        {
            "driver": DRIVER_BOT,
            "bot_id": str(bot.id),
            # A place always brings its country (spec 082 R3).
            "country": eff.search_country,
            "sources": config.sources(bot.sources, current=bot.sources),
            "limits": config.limits(bot.limits),
            "round": await db.scalar(
                select(func.count()).where(ScoutRun.bot_id == bot.id)
            )
            or 0,
        }
    )
    if bot.titles:
        c["track"]["titles"] = list(bot.titles)
    c["track"]["level_words"] = dict(track.level_words or {})
    # Avoid words: the profile's, the type's and the bot's own (046 E);
    # companies the user skips (profile + bot) are dropped by name.
    skip = dict(c["track"].get("skip") or {})
    skip["exclude"] = eff.avoid_words
    c["track"]["skip"] = skip
    c["skip_companies"] = eff.skip_companies
    # What the user kept, applied to and skipped (049 G): the titles' search
    # order and the small score nudge. Never stops a run.
    try:
        async with db.begin_nested():
            c["learned"] = await title_links.learned(
                db,
                user_id,
                track,
                _candidates(c),
                own=list(c["track"].get("titles") or []),
                slots=MAX_SEARCH_TITLES,
                round_no=int(c["round"]),
            )
    except Exception:  # noqa: BLE001
        logger.exception("bot learning skipped bot=%s", bot.id)
    return c


def criteria_of(c: dict, skipped: Iterable[str] = ()) -> Criteria:
    return Criteria.from_scout(
        c,
        country=c.get("country"),
        skipped_sites=skipped,
        min_pay_currency=c.get("min_pay_currency"),
    )


def _candidates(c: dict) -> list[str]:
    track = c.get("track") or {}
    seen, out = set(), []
    for t in list(track.get("titles") or []) + list(track.get("related") or []):
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out


def search_titles(c: dict) -> list[str]:
    """The titles a run searches: in the learned order when the run has one
    (049 G: titles that worked first, the last one taking turns)."""
    track = c.get("track") or {}
    out = list((c.get("learned") or {}).get("order") or []) or _candidates(c)
    return (out or [track.get("name") or ""])[:MAX_SEARCH_TITLES]


def title_fits(title: str, c: dict) -> bool:
    """A title in some way one the user searches for (its titles or related
    ones): any field word in common keeps it ("3rd Grade Teacher" for
    "Elementary Teacher"); a shared "Specialist" alone doesn't. Used only to
    drop from sources that list a company's every job; how close it is
    counts in the score."""
    track = c.get("track") or {}
    names = list(track.get("titles") or []) + list(track.get("related") or [])
    if not any(fold(n) for n in names):
        return True  # nothing to compare: keep when in doubt
    return titles_mod.overlaps(title, names)


def query_of(c: dict) -> Query:
    remote = {"remote_only": "only", "no_remote": "no"}.get(c.get("remote"), "any")
    return Query(
        titles=tuple(search_titles(c)),
        location=c.get("where") or c.get("location"),
        country=c.get("country"),
        remote=remote,
        posted_within_days=c.get("posted_within_days"),
    )


# --------------------------------------------------------------------------- #
# Stats
# --------------------------------------------------------------------------- #
def _tally() -> dict:
    # "for_you": kept jobs that are Best or Possible (spec 082 C), the one
    # "new" the app shows; "kept" also counts long shots.
    return {"found": 0, "dropped": {}, "opened": 0, "kept": 0, "for_you": 0, "great": 0}


def totals(stats: dict) -> dict:
    """The run's totals, worked out from each source's own counts (each
    writer updates only its own source, so totals never go stale)."""
    by = stats.get("by_source") or {}
    out = _tally()
    for t in by.values():
        for k in ("found", "opened", "kept", "for_you", "great"):
            out[k] += int(t.get(k, 0))
        for reason, n in (t.get("dropped") or {}).items():
            out["dropped"][reason] = out["dropped"].get(reason, 0) + int(n)
    return out


async def lock(db: AsyncSession, run: ScoutRun) -> None:
    """Read the run's stats and status fresh, holding its row until the
    caller commits: the engine and Job Catcher's reports both write the
    stats, and neither may write over the other's (read-modify-write)."""
    # Changes this session made but hasn't sent yet go first, so the refresh
    # never throws them away.
    await db.flush()
    await db.refresh(run, ["stats", "status"], with_for_update=True)


async def write_source(
    db: AsyncSession, run: ScoutRun, source: str, tally: dict, **extra: Any
) -> None:
    """One source's counts into the run's stats (totals worked out again)."""
    await lock(db, run)
    stats = dict(run.stats or {})
    by = dict(stats.get("by_source") or {})
    by[source] = {**dict(by.get(source) or {}), **tally, **extra}
    stats["by_source"] = by
    stats.update(totals(stats))
    run.stats = stats


async def set_stats(db: AsyncSession, run: ScoutRun, **values: Any) -> None:
    await lock(db, run)
    run.stats = {**dict(run.stats or {}), **values}


def source_tally(run: ScoutRun, source: str) -> dict:
    """A source's counts so far in this run (read under ``lock``)."""
    had = ((run.stats or {}).get("by_source") or {}).get(source) or {}
    out = {k: had.get(k, v) for k, v in _tally().items()}
    out["dropped"] = dict(out["dropped"] or {})
    return out


# --------------------------------------------------------------------------- #
# Start, stop
# --------------------------------------------------------------------------- #
async def open_run(db: AsyncSession, bot_id: uuid.UUID) -> ScoutRun | None:
    return await db.scalar(
        select(ScoutRun).where(
            ScoutRun.bot_id == bot_id,
            ScoutRun.driver == DRIVER_BOT,
            ScoutRun.status == RUN_RUNNING,
        )
    )


def _orders(
    run: ScoutRun, c: dict, sites_out: dict[str, str | None]
) -> list[BotWorkOrder]:
    """The board searches for Job Catcher (046 C): one per site and title."""
    on = c.get("sources") or {}
    limits = c.get("limits") or {}
    out = []
    # Runs from before spec 082 have no switch in their snapshot: as they were.
    if c.get("browser_boards") is False:
        return out
    for site in BOARDS:
        if not on.get(site) or sites_out.get(site):
            continue
        lim = limits.get(site) or config.limits({}).get(site) or {}
        for words in search_titles(c):
            out.append(
                BotWorkOrder(
                    id=uuid.uuid4(),
                    run_id=run.id,
                    user_id=run.user_id,
                    site=site,
                    title=words[:200],
                    search_url=runs._link({**c, "source": site}, words)[:2000],
                    status=ORDER_QUEUED,
                    limits={
                        "page_limit": lim.get("pages_per_run"),
                        "posting_limit": lim.get("postings_per_day"),
                        "min_wait_ms_page": lim.get("min_wait_ms_page"),
                        "min_wait_ms_posting": lim.get("min_wait_ms_posting"),
                    },
                    counts={},
                    created_at=run.created_at,
                    updated_at=run.created_at,
                )
            )
    return out


async def orders_of(db: AsyncSession, run_id: uuid.UUID) -> list[BotWorkOrder]:
    return list(
        await db.scalars(
            select(BotWorkOrder)
            .where(BotWorkOrder.run_id == run_id)
            .order_by(BotWorkOrder.created_at, BotWorkOrder.site, BotWorkOrder.title)
        )
    )


ALREADY_RUNNING = "This bot is already running"


async def start_run(
    db: AsyncSession, user_id: uuid.UUID, bot: Bot, *, trigger: str = "manual"
) -> ScoutRun:
    """A new bot run, running. The caller commits, then ``launch``es it.
    A bot has one running run at most (the database holds it too)."""
    if await open_run(db, bot.id) is not None:
        raise HTTPException(status_code=409, detail=ALREADY_RUNNING)
    track = await get_track(db, bot.resume_track_id, user_id)
    # The user's new keeps and applies join the shared title links (049 G).
    try:
        async with db.begin_nested():
            await title_links.harvest(db, user_id)
    except Exception:  # noqa: BLE001
        logger.exception("title links skipped")
    c = await bot_criteria(db, user_id, bot, track)
    # Job boards in your browser (spec 082): off, the run's snapshot has no
    # board on, whatever the bot says; the bot's own choices stay as they are.
    boards = bool(
        await db.scalar(select(User.browser_boards).where(User.id == user_id))
    )
    asked = [s for s in BOARDS if c["sources"].get(s)]
    c["browser_boards"] = boards
    if not boards:
        c["sources"] = {**c["sources"], **{s: False for s in BOARDS}}
    out = {h.site: health.skip_reason(h) for h in await health.all_sites(db, user_id)}
    now = _now()
    run = ScoutRun(
        id=uuid.uuid4(),
        user_id=user_id,
        mission_id=None,
        track_id=track.id,
        criteria=c,
        playbook_version=PLAYBOOK,
        status=RUN_RUNNING,
        driver=DRIVER_BOT,
        bot_id=bot.id,
        created_at=now,
        started_at=now,
        stats={**_tally(), "by_source": {}, "_server_done": False, "_trigger": trigger},
    )
    try:
        async with db.begin_nested():
            db.add(run)
            await db.flush()
    except IntegrityError:
        # Another start won the race (uq_scout_runs_one_bot_run).
        raise HTTPException(status_code=409, detail=ALREADY_RUNNING) from None
    orders = _orders(run, c, out)
    db.add_all(orders)
    bot.last_run_at = now
    await db.flush()
    await log_svc._add(
        db,
        run,
        "bot_start",
        f"Bot started ({trigger})",
        {"sources": c["sources"]},
        {"orders": len(orders)},
        ok=True,
    )
    await _note_skipped_boards(db, run, c, out, user_id)
    if asked and not boards:
        await _log(db, run, BOARDS_OFF, {"sources": asked})
    return run


BOARDS_OFF = "Job boards in your browser are off"


async def boards_turned_off(db: AsyncSession, user_id: uuid.UUID) -> int:
    """The user turned "Job boards in your browser" off (spec 082): their
    open board searches end now, said plainly, and runs left with nothing
    open finish. Returns how many searches ended."""
    result = await db.execute(
        update(BotWorkOrder)
        .where(
            BotWorkOrder.user_id == user_id,
            BotWorkOrder.site.in_(BOARDS),
            BotWorkOrder.status.in_(ORDER_OPEN),
        )
        .values(status=ORDER_SKIPPED, why=BOARDS_OFF, updated_at=_now())
        .execution_options(synchronize_session="fetch")
    )
    running = await db.scalars(
        select(ScoutRun).where(
            ScoutRun.user_id == user_id,
            ScoutRun.driver == DRIVER_BOT,
            ScoutRun.status == RUN_RUNNING,
        )
    )
    for run in running.all():
        await finish_if_done(db, run)
    return int(result.rowcount or 0)


# A board left out at a run's start for one of these can be tried again in one
# tap (the user cleared the check, or the reader may work again); a used daily
# limit can't.
RETRY_OK = (HEALTH_NEEDS_YOU, HEALTH_NOT_READING)


async def _note_skipped_boards(
    db: AsyncSession,
    run: ScoutRun,
    c: dict,
    out: dict[str, str | None],
    user_id: uuid.UUID,
) -> None:
    """A board switched on but left out of this run (its saved health) is
    said in the run, never silently: which site and why, and whether it can
    be tried again."""
    on = c.get("sources") or {}
    status = {h.site: h.status for h in await health.all_sites(db, user_id)}
    for site in BOARDS:
        why = out.get(site)
        if not on.get(site) or not why:
            continue
        retry = status.get(site) in RETRY_OK
        await write_source(db, run, site, _tally(), skipped=why, retry=retry)
        await _log(db, run, f"{_board_label(site)}: skipped ({why})", {"source": site})


def _board_label(site: str) -> str:
    return {"indeed": "Indeed", "ziprecruiter": "ZipRecruiter"}.get(site, site.title())


async def retry_skipped(db: AsyncSession, user_id: uuid.UUID, site: str) -> int:
    """The user cleared a site the running runs left out at their start:
    those runs get that site's searches after all. Returns how many."""
    if site not in BOARDS:
        return 0
    added = 0
    running = await db.scalars(
        select(ScoutRun).where(
            ScoutRun.user_id == user_id,
            ScoutRun.driver == DRIVER_BOT,
            ScoutRun.status == RUN_RUNNING,
        )
    )
    for run in running.all():
        await lock(db, run)
        by = dict((run.stats or {}).get("by_source") or {})
        left_out = by.get(site) or {}
        # Only a board left out for a reason the user can clear (a check, a
        # page it couldn't read); a used daily limit is never handed back.
        if (
            run.status != RUN_RUNNING
            or not left_out.get("skipped")
            or not left_out.get("retry")
        ):
            continue
        new = [o for o in _orders(run, run.criteria or {}, {}) if o.site == site]
        db.add_all(new)
        by.pop(site, None)
        stats = {**dict(run.stats or {}), "by_source": by}
        stats.update(totals(stats))
        run.stats = stats
        await db.flush()
        await _log(db, run, f"{_board_label(site)}: trying it again", {"source": site})
        added += len(new)
    return added


async def stop_run(db: AsyncSession, run: ScoutRun) -> ScoutRun:
    await lock(db, run)
    if run.status == RUN_RUNNING:
        await _close_orders(db, run.id, ORDER_STOPPED)
        run.status = runs.RUN_STOPPED
        run.finished_at = _now()
        run.note = _note(run, stopped=True)
        await db.flush()
        await _release_checks(db, run)
    return run


async def _release_checks(db: AsyncSession, run: ScoutRun) -> None:
    """A Stop ends the run's site checks too: a site waiting for the user only
    because of this run is ok again (its prompt goes away in Job Catcher and
    the app), unless another running run of theirs still waits on it."""
    sites = set(
        await db.scalars(
            select(BotWorkOrder.site).where(BotWorkOrder.run_id == run.id).distinct()
        )
    )
    if not sites:
        return
    still = set(
        await db.scalars(
            select(BotWorkOrder.site)
            .join(ScoutRun, ScoutRun.id == BotWorkOrder.run_id)
            .where(
                BotWorkOrder.user_id == run.user_id,
                BotWorkOrder.run_id != run.id,
                BotWorkOrder.status == ORDER_WAITING,
                ScoutRun.status == RUN_RUNNING,
            )
            .distinct()
        )
    )
    for h in await health.all_sites(db, run.user_id):
        if h.site in sites and h.site not in still and h.status == HEALTH_NEEDS_YOU:
            await health.cleared(db, run.user_id, h.site)
    await db.flush()


async def _close_orders(
    db: AsyncSession, run_id: uuid.UUID, status: str, why: str | None = None
) -> int:
    """End the run's open work orders. Returns how many."""
    result = await db.execute(
        update(BotWorkOrder)
        .where(BotWorkOrder.run_id == run_id, BotWorkOrder.status.in_(ORDER_OPEN))
        .values(status=status, why=why, updated_at=_now())
        .execution_options(synchronize_session="fetch")
    )
    return int(result.rowcount or 0)


def launch(run_id: uuid.UUID) -> None:
    """Run the server part in the background (its own session)."""
    task = asyncio.get_running_loop().create_task(execute(run_id))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


# --------------------------------------------------------------------------- #
# Calls with time outs and retries
# --------------------------------------------------------------------------- #
async def call(
    fn: Callable[[], Awaitable[Any]], timeout: float, tries: int = TRIES
) -> Any:
    """``fn()`` with a time out, retried with backoff when worth it. A source
    whose every request is paid for (JSearch) passes ``tries=1``."""
    err: SourceError | None = None
    tries = max(1, tries)
    for attempt in range(tries):
        try:
            return await asyncio.wait_for(fn(), timeout)
        except TimeoutError:
            err = SourceError("timed out", retry=True)
        except SourceError as exc:
            err = exc
        if not err.retry or attempt == tries - 1:
            break
        await _sleep(BACKOFF * 2**attempt)
    assert err is not None
    raise err


# --------------------------------------------------------------------------- #
# One run's memory while it works
# --------------------------------------------------------------------------- #
@dataclass
class Ctx:
    run: ScoutRun
    user: User | None
    criteria: Criteria
    track: ResumeTrack | None
    resume_text: str | None
    min_fit: int
    # Every skill the user shows (About me: résumé, "Have it", key skills),
    # blended into the score.
    have: tuple[str, ...] = ()
    ids: set[str] = field(default_factory=set)
    urls: set[str] = field(default_factory=set)
    jobs: set[tuple[str, str, str]] = field(default_factory=set)
    drops: int = 0
    drops_by: dict[str, int] = field(default_factory=dict)

    @property
    def c(self) -> dict:
        return self.run.criteria or {}


async def context(db: AsyncSession, run: ScoutRun) -> Ctx:
    track = await db.get(ResumeTrack, run.track_id) if run.track_id else None
    # About me (spec 049 FR-001): the type's own résumé, else the master
    # (else the active one), and every skill the user shows — the résumé's
    # field words, "Have it" and key skills — so scores read what the user
    # has, not only typed key skills. Kept per run: this runs on every Job
    # Catcher report.
    about = await about_me.about_me(db, run.user_id, track, cache_key=run.id)
    c = run.criteria or {}
    ctx = Ctx(
        run=run,
        user=await db.get(User, run.user_id),
        criteria=criteria_of(c, await sites_svc.hosts(db, run.user_id)),
        track=track,
        resume_text=about.resume_text,
        min_fit=int(c.get("min_fit") or config.MIN_FIT),
        have=about.skills,
    )
    # What the run already has (a work order arriving later sees it too).
    for uk, ck, tk, where in (
        await db.execute(
            select(
                ScoutFinding.url_key,
                ScoutFinding.company_key,
                ScoutFinding.title_key,
                ScoutFinding.location,
            ).where(ScoutFinding.run_id == run.id)
        )
    ).all():
        ctx.urls.add(uk)
        ctx.jobs.add((ck, tk, place_key(where)))
    ctx.drops_by = {
        reason: int(n)
        for reason, n in (
            await db.execute(
                select(ScoutDrop.reason, func.count())
                .where(ScoutDrop.run_id == run.id)
                .group_by(ScoutDrop.reason)
            )
        ).all()
    }
    ctx.drops = sum(ctx.drops_by.values())
    return ctx


def _repeat(ctx: Ctx, item: Item) -> bool:
    """Seen in this run already; otherwise remembered."""
    uk = url_key(item.url) or item.url
    jk = job_key(item.company, item.title, item.place)
    if item.source_id in ctx.ids or uk in ctx.urls or jk in ctx.jobs:
        return True
    ctx.ids.add(item.source_id)
    ctx.urls.add(uk)
    ctx.jobs.add(jk)
    return False


def _drop(
    db: AsyncSession,
    ctx: Ctx,
    tally: dict,
    item: Item,
    stage: str,
    reason: str,
    why: str,
    detail: dict | None = None,
) -> dict:
    dropped = dict(tally["dropped"])
    dropped[reason] = dropped.get(reason, 0) + 1
    tally["dropped"] = dropped
    stored = reason[:20]
    if ctx.drops < MAX_DROPS and ctx.drops_by.get(stored, 0) < MAX_DROPS_PER_REASON:
        ctx.drops += 1
        ctx.drops_by[stored] = ctx.drops_by.get(stored, 0) + 1
        db.add(
            ScoutDrop(
                id=uuid.uuid4(),
                run_id=ctx.run.id,
                user_id=ctx.run.user_id,
                source=item.source[:20],
                stage=stage,
                reason=stored,
                detail=log_svc.trim({"why": why, **dict(detail or {})}),
                title=item.title[:500],
                company=item.company[:255],
                place=item.place[:255] or None,
                pay_text=item.pay[:120] or None,
                url=item.url[:2000] or None,
                created_at=_now(),
            )
        )
    return {"reason": reason, "why": why}


async def judge_rows(
    db: AsyncSession,
    ctx: Ctx,
    items: Sequence[Item],
    tally: dict,
    *,
    by_company: bool = False,
    dropped: list[dict] | None = None,
) -> list[tuple[int, Item]]:
    """The row rules on every item: (index, item) of those that stay. Drops
    are stored as they're made (and listed in ``dropped`` with their index).

    ``by_company``: the source lists a company's every job without searching
    by title (company feeds, careers pages): titles in no way the user's are
    dropped. Title-searched sources (APIs, boards) are never dropped on title;
    an off-title job there is scored, and its title score of 0 keeps it below
    the bar."""
    tally["found"] += len(items)
    staying: list[tuple[int, Item]] = []
    gone = dropped if dropped is not None else []

    def drop(i: int, item: Item, reason: str, why: str, detail=None) -> None:
        gone.append(
            {"i": i, **_drop(db, ctx, tally, item, STAGE_ROW, reason, why, detail)}
        )

    skip_companies = {fold(n) for n in ctx.c.get("skip_companies") or [] if fold(n)}
    for i, item in enumerate(items):
        if _repeat(ctx, item):
            drop(i, item, REPEAT, "Listed twice in this run")
            continue
        if skip_companies and fold(item.company) in skip_companies:
            drop(i, item, COMPANY_SKIPPED, f"{item.company} is a company you skip")
            continue
        if by_company and not title_fits(item.title, ctx.c):
            drop(i, item, TITLE_OFF, "Not one of your titles")
            continue
        decision = decide_row(item.row(), ctx.criteria)
        if isinstance(decision, Drop):
            drop(i, item, decision.reason, decision.why, dict(decision.detail))
            continue
        staying.append((i, item))
    if not staying:
        return []
    pairs = {(company_key(it.company), title_key(it.title)) for _, it in staying}
    keys = {url_key(it.url) or it.url for _, it in staying}
    seen = await runs._seen_jobs(
        db, ctx.run.user_id, pairs, keys, track=ctx.track, mission_id=None
    )
    out = []
    for i, item in staying:
        why = seen.get((company_key(item.company), title_key(item.title))) or seen.get(
            url_key(item.url) or item.url
        )
        if why == "in_tracker":
            drop(i, item, IN_MY_JOBS, "Already in My Jobs")
        elif why:
            drop(i, item, SEEN_BEFORE, "Found by an earlier run")
        else:
            out.append((i, item))
    return out


def _posted_words(posted: Any) -> str | None:
    n = days_ago(posted)
    if n is None:
        return None
    return "today" if n == 0 else f"{n} day{'s' if n != 1 else ''} ago"


def rate(item: Item, ctx: Ctx, *, pay_earned: float | None = None) -> Score:
    """A kept posting's score: the rules, then the small nudge from jobs the
    user kept (049 G), never over the bar. Also used to score stored results
    again (``rescore``)."""
    s = score(
        item.posting(),
        ctx.criteria,
        ctx.resume_text,
        have=ctx.have,
        bar=ctx.min_fit,
        pay_earned=pay_earned,
    )
    title_part = s.parts.get("title")
    bump, note = title_learning.nudge(
        ctx.c.get("learned"),
        item.title,
        item.company,
        total=s.total,
        bar=ctx.min_fit,
        title_earned=title_part.earned if title_part else 0.0,
    )
    if note:
        s = replace(
            s,
            total=s.total + bump,
            reasons=(note, *s.reasons),
            fits=(note, *s.fits),
        )
    return s


def gap_words(s: Score, flags: Iterable[Mapping]) -> str:
    """The stored gaps (spec 082 R4): the score's misses, then the soft
    flags it doesn't already say ("Asks 8+ years; you have 5"), once each."""
    out: list[str] = []
    for text in (*s.gaps, *(f.get("text") or "" for f in flags)):
        if text and text not in out:
            out.append(text)
    return "; ".join(out)[:600]


def years_asked(text: str | None) -> int | None:
    """The years a posting asks, as its score reads them."""
    n = read_years(text).years
    return n if isinstance(n, int) and 0 < n < 100 else None


async def judge_posting(db: AsyncSession, ctx: Ctx, item: Item, tally: dict) -> dict:
    """The posting rules, the score and, when kept, the finding (and its
    page copy). Returns {"kept", "score", "flags"} or {"dropped", "why"}."""
    if item.full:
        tally["opened"] += 1
    decision = decide_posting(item.posting(), ctx.criteria)
    if isinstance(decision, Drop):
        out = _drop(
            db,
            ctx,
            tally,
            item,
            STAGE_POSTING,
            decision.reason,
            decision.why,
            dict(decision.detail),
        )
        return {"dropped": out["reason"], "why": out["why"]}
    assert isinstance(decision, Keep)
    s = rate(item, ctx)
    # Neither one of the user's titles nor their skills (spec 082 R4).
    off = not_your_kind(item.posting(), ctx.criteria, s)
    if off is not None:
        out = _drop(
            db, ctx, tally, item, STAGE_POSTING, off.reason, off.why, dict(off.detail)
        )
        return {"dropped": out["reason"], "why": out["why"]}
    flags = [{"kind": f.kind, "text": f.text, **dict(f.detail)} for f in decision.flags]
    # One number for the years (050 C): the same read the score uses.
    years = years_asked(item.text)
    key = url_key(item.url) or item.url[:500]
    good = s.total >= ctx.min_fit
    db.add(
        ScoutFinding(
            id=uuid.uuid4(),
            user_id=ctx.run.user_id,
            run_id=ctx.run.id,
            track_id=ctx.run.track_id,
            source=item.source[:20],
            url=item.url[:2000],
            url_key=key,
            company=item.company[:255],
            title=item.title[:500],
            company_key=company_key(item.company)[:255],
            title_key=title_key(item.title)[:500],
            fit_score=s.total,
            why_fit="; ".join(s.fits)[:600],
            gaps=gap_words(s, flags),
            outcome=PICKED if good else BELOW_BAR,
            location=item.place[:120] or None,
            years_asked=years,
            posted=_posted_words(item.posted),
            facts_from="copy",
            score_parts=s.as_parts(),
            score_version=SCORE_VERSION,
            flags=flags,
            created_at=_now(),
        )
    )
    db.add(
        ScoutCapture(
            id=uuid.uuid4(),
            user_id=ctx.run.user_id,
            run_id=ctx.run.id,
            url_key=key,
            url=item.url[:2000],
            title=item.title[:500],
            company=item.company[:255],
            location=item.place[:255] or None,
            is_remote=item.is_remote,
            description=item.text or f"{item.title} at {item.company}.",
            salary_min=item.salary_min,
            salary_max=item.salary_max,
            salary_period=item.salary_period,
            job_type=item.job_type,
            via=DRIVER_BOT,
            captured_at=_now(),
        )
    )
    tally["kept"] += 1
    kind = band(s.total, ctx.min_fit)
    if kind != "long_shot":
        tally["for_you"] = tally.get("for_you", 0) + 1
    if kind == "best":
        tally["great"] += 1
    return {"kept": True, "score": s.as_parts(), "flags": flags}


# --------------------------------------------------------------------------- #
# One server source
# --------------------------------------------------------------------------- #
async def _read(
    db: AsyncSession,
    ctx: Ctx,
    client: httpx.AsyncClient,
    source: Source,
    query: Query,
    tally: dict,
    *,
    by_company: bool = False,
) -> None:
    items = await call(
        lambda: source.fetch(client, query), source.timeout * 2, source.tries
    )
    staying = await judge_rows(db, ctx, items, tally, by_company=by_company)
    opened = 0
    for _, row_item in staying:
        item = row_item
        if not item.full and source.opens and opened < OPEN_PER_SOURCE:
            opened += 1
            item = await _open(client, source, row_item)
        await judge_posting(db, ctx, item, tally)


async def _open(client: httpx.AsyncClient, source: Source, item: Item) -> Item:
    """The posting opened, or the row as it was when it can't be (keep when
    in doubt: the row's facts already passed)."""
    try:
        return await call(
            lambda: source.open(client, item), source.timeout * 2, source.tries
        )
    except SourceError:
        return item


async def _log(
    db: AsyncSession, run: ScoutRun, summary: str, detail: dict, ok: bool = True
) -> None:
    await log_svc._add(db, run, "bot_source", summary, None, detail, ok=ok)


async def _still_running(db: AsyncSession, run: ScoutRun) -> bool:
    await db.refresh(run, ["status"])
    return run.status == RUN_RUNNING


async def _feeds(
    db: AsyncSession,
    ctx: Ctx,
    client: httpx.AsyncClient,
    sources: dict[str, Source],
) -> None:
    run = ctx.run
    user_id = run.user_id
    added = await feeds_svc.seed(db, user_id)
    if added:
        await _log(db, run, f"Found {added} new company job list(s) in your jobs", {})
    per_run = (
        (ctx.c.get("limits") or {})
        .get("feeds", {})
        .get("companies_per_run", config.LIMIT_RANGES["companies_per_run"][0])
    )
    rows = list(
        await db.scalars(
            select(CompanyFeed)
            .where(CompanyFeed.user_id == user_id)
            .order_by(CompanyFeed.last_fetched_at.asc().nulls_first())
            .limit(per_run)
        )
    )
    out = {h.site: health.skip_reason(h) for h in await health.all_sites(db, user_id)}
    base = query_of(ctx.c)
    for feed in rows:
        source = sources.get(feed.ats)
        if source is None:
            continue
        name = f"{feed.ats}:{feed.board}"[:60]
        if out.get(feed.ats):
            await write_source(db, run, name, _tally(), skipped=out[feed.ats])
            await db.commit()  # never hold the run's row over a fetch
            continue
        tally = _tally()
        query = replace(base, board=feed.board, company=feed.company)
        try:
            await _read(db, ctx, client, source, query, tally, by_company=True)
        except SourceError as exc:
            feed.last_status = "not_found" if exc.status in (404, 410) else "error"
            if exc.retry:
                await health.mark_problem(
                    db, user_id, feed.ats, f"{source.label} {exc}"
                )
            await write_source(db, run, name, tally, error=str(exc)[:80])
            await _log(
                db,
                run,
                f"{source.label} · {feed.company}: couldn't read ({exc})",
                {"source": feed.ats},
                ok=False,
            )
            logger.info(
                "bot feed failed run=%s ats=%s status=%s", run.id, feed.ats, exc.status
            )
        except Exception:  # noqa: BLE001 — one source never stops the run
            logger.exception("bot feed broke run=%s ats=%s", run.id, feed.ats)
            feed.last_status = "error"
            await write_source(db, run, name, tally, error="broke")
        else:
            feed.last_status = "ok" if tally["found"] else "empty"
            await health.mark_ok(db, user_id, feed.ats)
            await write_source(db, run, name, tally)
            await _log(
                db,
                run,
                f"{source.label} · {feed.company}: {tally['found']} read, "
                f"{tally['kept']} kept",
                {"source": feed.ats, **tally},
            )
        feed.last_fetched_at = _now()
        await db.commit()
        if not await _still_running(db, run):
            return


async def _apis(
    db: AsyncSession, ctx: Ctx, client: httpx.AsyncClient, sources: Sequence[Source]
) -> None:
    run = ctx.run
    user_id = run.user_id
    query = query_of(ctx.c)
    out = {h.site: health.skip_reason(h) for h in await health.all_sites(db, user_id)}
    for source in sources:
        why = source.ready(query) or out.get(source.name)
        if why is None and source.name == "jsearch":
            who = ctx.user or allowance.SYSTEM
            if not await allowance.jsearch_take(db, who):
                why = "this month's free searches are used"
                await health.mark_problem(
                    db, user_id, source.name, why, status=HEALTH_LIMIT
                )
        if why:
            await write_source(db, run, source.name, _tally(), skipped=why)
            await _log(
                db, run, f"{source.label}: skipped ({why})", {"source": source.name}
            )
            await db.commit()
            continue
        tally = _tally()
        try:
            await _read(db, ctx, client, source, query, tally)
        except SourceError as exc:
            await health.mark_problem(db, user_id, source.name, f"{source.label} {exc}")
            await write_source(db, run, source.name, tally, error=str(exc)[:80])
            await _log(
                db,
                run,
                f"{source.label}: couldn't read ({exc})",
                {"source": source.name},
                ok=False,
            )
            logger.info(
                "bot api failed run=%s api=%s status=%s",
                run.id,
                source.name,
                exc.status,
            )
        except Exception:  # noqa: BLE001 — one source never stops the run
            logger.exception("bot api broke run=%s api=%s", run.id, source.name)
            await write_source(db, run, source.name, tally, error="broke")
        else:
            await health.mark_ok(db, user_id, source.name)
            extra = {"attribution": source.attribution} if source.attribution else {}
            await write_source(db, run, source.name, tally, **extra)
            await _log(
                db,
                run,
                f"{source.label}: {tally['found']} read, {tally['kept']} kept",
                {"source": source.name, **tally},
            )
        await db.commit()
        if not await _still_running(db, run):
            return


async def execute(
    run_id: uuid.UUID,
    *,
    sessions: SessionFactory | None = None,
    feeds: dict[str, Source] | None = None,
    apis: Sequence[Source] | None = None,
    client: httpx.AsyncClient | None = None,
) -> None:
    """The server part of a run: feeds, then APIs. Never raises."""
    factory = sessions or session_factory()
    async with factory() as db:
        run = await db.get(ScoutRun, run_id)
        if run is None or run.driver != DRIVER_BOT or run.status != RUN_RUNNING:
            return
        own = client is None
        # No proxy or certificate settings taken from the environment.
        http = client or httpx.AsyncClient(follow_redirects=False, trust_env=False)
        try:
            ctx = await context(db, run)
            on = (run.criteria or {}).get("sources") or {}
            if on.get(FEEDS):
                await _feeds(
                    db, ctx, http, feeds if feeds is not None else FEED_SOURCES
                )
            if on.get(APIS) and run.status == RUN_RUNNING:
                await _apis(db, ctx, http, apis if apis is not None else API_SOURCES)
            if on.get(LOCAL) and await _still_running(db, run):
                # Imported here: the local step builds on this module.
                from app.services.bots.local.run import run_local

                await run_local(
                    db, ctx, http, feeds if feeds is not None else FEED_SOURCES
                )
        except Exception:  # noqa: BLE001 — the run still finishes
            logger.exception("bot run broke run=%s", run_id)
            await db.rollback()
            run = await db.get(ScoutRun, run_id)
            if run is None:
                return
        finally:
            if own:
                await http.aclose()
        await set_stats(db, run, _server_done=True, _server_done_at=_now().isoformat())
        await finish_if_done(db, run)
        await db.commit()
        t = run.stats or {}
        logger.info(
            "bot run server part done run=%s found=%s kept=%s",
            run_id,
            t.get("found"),
            t.get("kept"),
        )


# --------------------------------------------------------------------------- #
# Finishing
# --------------------------------------------------------------------------- #
def _note(run: ScoutRun, *, stopped: bool = False) -> str:
    s = run.stats or {}
    dropped = sum((s.get("dropped") or {}).values())
    read = sum(1 for t in (s.get("by_source") or {}).values() if not t.get("skipped"))
    line = (
        f"Read {read} source{'s' if read != 1 else ''}: {s.get('found', 0)} found, "
        f"{dropped} filtered out, {s.get('kept', 0)} kept ({s.get('great', 0)} great)."
    )
    return ("Stopped. " + line) if stopped else line


async def finish_if_done(db: AsyncSession, run: ScoutRun) -> bool:
    """End the run once its server part is done and no work order is open
    (read under the run's lock, so two finishers never both end it)."""
    await lock(db, run)
    s = run.stats or {}
    if run.status != RUN_RUNNING or not s.get("_server_done"):
        return False
    still_open = await db.scalar(
        select(func.count()).where(
            BotWorkOrder.run_id == run.id, BotWorkOrder.status.in_(ORDER_OPEN)
        )
    )
    if still_open:
        return False
    run.status = RUN_DONE
    run.finished_at = _now()
    run.note = _note(run)
    await log_svc._add(db, run, "bot_done", run.note[:300], None, totals(s), ok=True)
    await _second_look_after_commit(db, run)
    return True


async def _second_look_after_commit(db: AsyncSession, run: ScoutRun) -> None:
    """With the person's Smart boost on, the AI's second look at the top
    results (spec 049 J) starts once the run's end is saved: in the
    background, never holding the run up."""
    from app.services import smart_helpers

    if not await smart_helpers.look_wanted(db, run):
        return
    session = db.sync_session
    # Runs waiting for their end to be saved; a rollback forgets them (a
    # listener can't be removed while SQLAlchemy is calling it, so the
    # session keeps one pair of listeners and this list).
    waiting: list = session.info.setdefault(_LOOK_KEY, [])
    if run.id not in waiting:
        waiting.append(run.id)
    if event.contains(session, "after_commit", _start_looks):
        return
    event.listen(session, "after_commit", _start_looks)
    event.listen(session, "after_rollback", _forget_looks)


_LOOK_KEY = "second_looks"


def _start_looks(session: Any) -> None:
    from app.services import smart_helpers

    for run_id in session.info.pop(_LOOK_KEY, None) or []:
        try:
            smart_helpers.launch_look(run_id)
        except RuntimeError:  # no event loop (a sync caller): no second look
            logger.info("second look not started run=%s", run_id)


def _forget_looks(session: Any) -> None:
    """The run's end wasn't saved: no second look for it."""
    session.info.pop(_LOOK_KEY, None)


COMPUTER_OFF = "Ran without job boards: your computer was off."


async def _open_orders(db: AsyncSession, run_id: uuid.UUID) -> int:
    return (
        await db.scalar(
            select(func.count()).where(
                BotWorkOrder.run_id == run_id, BotWorkOrder.status.in_(ORDER_OPEN)
            )
        )
        or 0
    )


async def sweep(db: AsyncSession, now: datetime | None = None) -> int:
    """End bot runs left hanging: work orders nobody picked up within
    ``ORDER_WAIT`` (Job Catcher wasn't open) are skipped, and a run whose
    server part never finished (the server restarted) ends after ``STALE``.
    Returns how many runs ended."""
    now = now or _now()
    ended = 0
    hanging = await db.scalars(
        select(ScoutRun).where(
            ScoutRun.driver == DRIVER_BOT, ScoutRun.status == RUN_RUNNING
        )
    )
    for run in hanging.all():
        await lock(db, run)
        if run.status != RUN_RUNNING:
            continue
        s = dict(run.stats or {})
        started = _utc(run.started_at) or now
        if not s.get("_server_done"):
            if now - started < STALE:
                continue
            await set_stats(db, run, _server_done=True, _server_done_at=now.isoformat())
            run.note = "The server restarted during this run, so it ended early."
            s = dict(run.stats or {})
        done_at = s.get("_server_done_at")
        since = _utc(datetime.fromisoformat(done_at)) if done_at else started
        polled = await db.scalar(
            select(func.max(BotWorkOrder.polled_at)).where(
                BotWorkOrder.run_id == run.id
            )
        )
        if polled is not None:
            since = max(since, _utc(polled))
        # Job Catcher never asked for a search: the computer was off. The run
        # still ends well, with what the server sources found (spec 082).
        away = False
        if now - since >= ORDER_WAIT:
            away = polled is None and bool(await _open_orders(db, run.id))
            await _close_orders(db, run.id, ORDER_SKIPPED, "Job Catcher wasn't open")
        note = run.note
        if await finish_if_done(db, run):
            if away:
                run.note = f"{COMPUTER_OFF} {run.note}"
            if note and note.startswith("The server restarted"):
                run.note = f"{note} {run.note}"
            ended += 1
    return ended


async def sweep_job(sessions: async_sessionmaker | None = None) -> None:
    """The scheduler's sweep (and old drops removed). Never raises."""
    from app.services.bots.service import purge_old_drops

    try:
        async with (sessions or session_factory())() as db:
            await sweep(db)
            await purge_old_drops(db)
            await db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("bot sweep failed")
