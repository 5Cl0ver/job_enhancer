"""Job bots, the user's actions (spec 046): one service call per action, used
by the API now and by the Ask bar and AI tools later (048).

Everything is scoped to the user: another user's bot, run or feed is a 404.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import (
    APIS,
    BOARDS,
    DROP_DAYS,
    FEEDS,
    HEALTH_NEEDS_YOU,
    LOCAL,
    SOURCE_ORDER,
    Bot,
    ScoutDrop,
)
from app.models.resume_track import ResumeTrack
from app.models.scout import (
    DRIVER_BOT,
    RUN_RUNNING,
    SKIPPED,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.models.user import User
from app.schemas.bots import (
    BotCreate,
    BotOut,
    BotRunOut,
    BotRunSummary,
    BotUpdate,
    DropOut,
    DropReason,
    NeedsYou,
    RuleIn,
)
from app.services import effective_settings as eff_svc
from app.services.bots import config, engine, health, learn, work
from app.services.bots import rules as rules_mod
from app.services.bots import schedule as sched
from app.services.bots.sources import APIS as API_SOURCES
from app.services.bots.sources import Query
from app.services.scout_rules.text import fold
from app.services.scout_tracks import get_track

logger = logging.getLogger(__name__)

MAX_BOTS = 10
DROPS_PAGE = 100
# A drop's facts the app may show (never page text).
DROP_DETAIL = ("word", "tier", "yearly_top", "currency", "minimum", "mode")
# The latest skips the bot learns from (046 E).
LEARN_SKIPS = 200


def _now() -> datetime:
    return datetime.now(UTC)


# --------------------------------------------------------------------------- #
# Bots
# --------------------------------------------------------------------------- #
async def get_bot(db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID) -> Bot:
    bot = await db.scalar(select(Bot).where(Bot.id == bot_id, Bot.user_id == user_id))
    if bot is None:
        raise HTTPException(status_code=404, detail="Bot not found")
    return bot


async def list_bots(db: AsyncSession, user_id: uuid.UUID) -> list[Bot]:
    return list(
        await db.scalars(
            # The id breaks ties, so the cards never swap places (spec 053).
            select(Bot).where(Bot.user_id == user_id).order_by(Bot.created_at, Bot.id)
        )
    )


def _schedule(raw) -> dict:
    try:
        return sched.clean(raw.model_dump() if raw is not None else None)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


def _apply(bot: Bot, data: BotCreate | BotUpdate, *, new: bool) -> None:
    fields = data.model_fields_set
    if data.titles is not None:
        bot.titles = data.titles
    # Place, radius, remote and pay are overrides (spec 049 D): null = use
    # the profile's; {"anywhere": true}, radius 0 and pay 0 = "none here".
    if "place" in fields:
        if data.place is None:
            bot.place = None
        elif data.place.anywhere:
            bot.place = {"anywhere": True}
        else:
            bot.place = {
                k: v
                for k, v in data.place.model_dump().items()
                if v and k != "anywhere"
            } or {"anywhere": True}
        if bot.place and bot.place.get("country"):
            bot.place["country"] = bot.place["country"].upper()
    if data.radius_unit is not None:
        bot.radius_unit = data.radius_unit
    if "radius" in fields:
        top = config.MAX_RADIUS[bot.radius_unit or "mi"]
        bot.radius = (
            None if data.radius is None else config.clamp(data.radius, 0, top, 25)
        )
    if "remote" in fields:
        bot.remote = data.remote
    if "min_pay" in fields:
        bot.min_pay = (
            {**data.min_pay.model_dump(), "currency": data.min_pay.currency.upper()}
            if data.min_pay
            else None
        )
    if data.posted_within_days is not None:
        bot.posted_within_days = config.clamp(
            data.posted_within_days, *config.POSTED_RANGE, 7
        )
    if data.sources is not None or new:
        sources = config.sources(data.sources, current=None if new else bot.sources)
        if (data.sources or {}).get("linkedin"):
            if not data.linkedin_confirmed:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        "LinkedIn doesn't allow automated reading. Confirm you "
                        "want it on (linkedin_confirmed) to turn it on."
                    ),
                )
            sources["linkedin"] = True
        bot.sources = sources
    if data.limits is not None or new:
        bot.limits = config.limits(
            data.limits if data.limits is not None else bot.limits
        )
    if data.schedule is not None or new:
        new_schedule = _schedule(data.schedule)
        if new_schedule != (bot.schedule or {}):
            bot.schedule = new_schedule
            # A time already past when the schedule was set isn't due.
            bot.last_scheduled_for = sched.latest_slot(new_schedule, _now())
    if data.paused is not None:
        bot.paused = data.paused


async def create_bot(db: AsyncSession, user_id: uuid.UUID, data: BotCreate) -> Bot:
    count = await db.scalar(select(func.count()).where(Bot.user_id == user_id)) or 0
    if count >= MAX_BOTS:
        raise HTTPException(
            status_code=422, detail=f"You can have up to {MAX_BOTS} bots"
        )
    await get_track(db, data.resume_track_id, user_id)
    now = _now()
    bot = Bot(
        id=uuid.uuid4(),
        user_id=user_id,
        name=" ".join(data.name.split())[:80],
        resume_track_id=data.resume_track_id,
        titles=[],
        radius_unit="mi",
        remote=None,  # the profile's (049 D)
        posted_within_days=7,
        paused=False,
        created_at=now,
        updated_at=now,
    )
    _apply(bot, data, new=True)
    db.add(bot)
    await db.flush()
    return bot


async def update_bot(
    db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID, data: BotUpdate
) -> Bot:
    bot = await get_bot(db, user_id, bot_id)
    if data.name is not None:
        bot.name = " ".join(data.name.split())[:80]
    if data.resume_track_id is not None:
        await get_track(db, data.resume_track_id, user_id)
        bot.resume_track_id = data.resume_track_id
    _apply(bot, data, new=False)
    bot.updated_at = _now()
    await db.flush()
    return bot


async def delete_bot(db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID) -> None:
    """The bot goes; its runs stay in history (bot_id set to null)."""
    bot = await get_bot(db, user_id, bot_id)
    running = await engine.open_run(db, bot.id)
    if running is not None:
        await engine.stop_run(db, running)
    await db.delete(bot)
    await db.flush()


async def _last_runs(db: AsyncSession, bot_ids: list[uuid.UUID]) -> dict:
    if not bot_ids:
        return {}
    latest = (
        select(ScoutRun.bot_id, func.max(ScoutRun.created_at).label("at"))
        .where(ScoutRun.bot_id.in_(bot_ids))
        .group_by(ScoutRun.bot_id)
        .subquery()
    )
    rows = await db.scalars(
        select(ScoutRun).join(
            latest,
            (ScoutRun.bot_id == latest.c.bot_id) & (ScoutRun.created_at == latest.c.at),
        )
    )
    return {r.bot_id: r for r in rows.all()}


def _for_you(stats: dict) -> int | None:
    """A run's Best + Possible kept (spec 082 C); None for a run counted
    before "for_you" existed (its "kept" includes long shots)."""
    v = stats.get("for_you")
    return int(v) if v is not None else None


def _summary(run: ScoutRun | None) -> BotRunSummary | None:
    if run is None:
        return None
    s = run.stats or {}
    return BotRunSummary(
        id=run.id,
        status=run.status,
        started_at=run.started_at,
        finished_at=run.finished_at,
        found=int(s.get("found", 0)),
        kept=int(s.get("kept", 0)),
        for_you=_for_you(s),
        great=int(s.get("great", 0)),
        note=run.note,
    )


SOURCE_LABELS = {
    FEEDS: "Company job lists",
    APIS: "Job APIs",
    LOCAL: "Local companies",
    "indeed": "Indeed",
    "ziprecruiter": "ZipRecruiter",
    "linkedin": "LinkedIn",
}


def _api_parts(admin: bool) -> list[dict]:
    """The job APIs behind "Job APIs". One the server can't run (no key) is
    left out for users and shown as not ready to the admin (FR-011)."""
    out = []
    for api in API_SOURCES:
        ready = api.ready(Query()) is None
        if admin:
            out.append({"key": api.name, "label": api.label, "ready": ready})
        elif ready:
            out.append({"key": api.name, "label": api.label})
    return out


def sources_view(
    sources: dict[str, bool], *, boards: bool, admin: bool, waiting: set[str]
) -> list[dict]:
    """A bot's sources as the user sees them (spec 082): where each one runs
    ("anywhere" on the server, or "computer" through Job Catcher), on/off and
    whether it waits for the user. Browser boards only with the switch on."""
    parts = _api_parts(admin)
    out = []
    for key in SOURCE_ORDER:
        board = key in BOARDS
        if board and not boards:
            continue
        row: dict = {
            "key": key,
            "label": SOURCE_LABELS.get(key, key),
            "where": "computer" if board else "anywhere",
            "on": bool(sources.get(key)),
            "needs_you": board and key in waiting,
        }
        if key == APIS:
            row["parts"] = parts
        if admin:
            row["ready"] = any(p["ready"] for p in parts) if key == APIS else True
        out.append(row)
    return out


async def bots_out(
    db: AsyncSession, user_id: uuid.UUID, bots: list[Bot]
) -> list[BotOut]:
    last = await _last_runs(db, [b.id for b in bots])
    user = await db.get(User, user_id)
    boards = bool(user and user.browser_boards)
    admin = bool(user and user.role == "admin")
    # A board's check is the user's to do only with the switch on (spec 082).
    waiting_sites = {
        h.site
        for h in await health.shown_sites(db, user_id)
        if h.status == HEALTH_NEEDS_YOU
    }
    waiting = bool(waiting_sites)
    now = _now()
    profile = await eff_svc.load_profile(db, user_id)
    track_ids = {b.resume_track_id for b in bots}
    tracks = (
        {
            t.id: t
            for t in await db.scalars(
                select(ResumeTrack).where(ResumeTrack.id.in_(track_ids))
            )
        }
        if track_ids
        else {}
    )
    out = []
    for b in bots:
        eff = eff_svc.resolve(profile, tracks.get(b.resume_track_id), b)
        run = last.get(b.id)
        if b.paused:
            status = "paused"
        elif run is not None and run.status == RUN_RUNNING:
            status = "needs_you" if waiting else "working"
        elif (b.schedule or {}).get("mode", "off") != "off":
            status = "sleeping"
        else:
            status = "idle"
        out.append(
            BotOut(
                id=b.id,
                name=b.name,
                resume_track_id=b.resume_track_id,
                titles=list(b.titles or []),
                place=b.place,
                radius=b.radius,
                radius_unit=b.radius_unit,
                remote=b.remote,
                min_pay=b.min_pay,
                effective=eff.as_dict(),
                posted_within_days=b.posted_within_days,
                sources=config.sources(None, current=b.sources),
                sources_view=sources_view(
                    config.sources(None, current=b.sources),
                    boards=boards,
                    admin=admin,
                    waiting=waiting_sites,
                ),
                limits=config.limits(b.limits),
                schedule=b.schedule or {"mode": "off"},
                paused=b.paused,
                rules=rules_mod.bot_rules(b.rules),
                status=status,
                next_run_at=None if b.paused else sched.next_slot(b.schedule, now),
                last_run=_summary(run),
                created_at=b.created_at,
                updated_at=b.updated_at,
            )
        )
    return out


# --------------------------------------------------------------------------- #
# Runs
# --------------------------------------------------------------------------- #
async def start(db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID) -> ScoutRun:
    bot = await get_bot(db, user_id, bot_id)
    return await engine.start_run(db, user_id, bot, trigger="manual")


async def get_run(db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID) -> ScoutRun:
    run = await db.scalar(
        select(ScoutRun).where(
            ScoutRun.id == run_id,
            ScoutRun.user_id == user_id,
            ScoutRun.driver == DRIVER_BOT,
        )
    )
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return run


async def stop(db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID) -> ScoutRun:
    return await engine.stop_run(db, await get_run(db, user_id, run_id))


async def run_view(
    db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID
) -> BotRunOut:
    run = await get_run(db, user_id, run_id)
    s = run.stats or {}
    counts = (
        await db.execute(
            select(ScoutDrop.reason, func.count())
            .where(ScoutDrop.run_id == run.id)
            .group_by(ScoutDrop.reason)
        )
    ).all()
    # The run's count per reason (never under what's stored), and how many
    # are stored to look at: fewer past the storage cap or after DROP_DAYS.
    by_reason = {**{k: int(v) for k, v in (s.get("dropped") or {}).items()}}
    stored = {reason: int(n) for reason, n in counts}
    for reason, n in stored.items():
        by_reason[reason] = max(by_reason.get(reason, 0), n)
    orders = await engine.orders_of(db, run.id)
    sites = {o.site for o in orders}
    needs = [
        NeedsYou(site=h.site, problem=h.problem, since=h.waiting_since)
        for h in await health.shown_sites(db, user_id)
        if h.status == HEALTH_NEEDS_YOU
        and (h.site in sites or run.status == RUN_RUNNING)
    ]
    return BotRunOut(
        id=run.id,
        bot_id=run.bot_id,
        name=(run.criteria or {}).get("name", ""),
        status=run.status,
        note=run.note,
        started_at=run.started_at,
        finished_at=run.finished_at,
        found=int(s.get("found", 0)),
        opened=int(s.get("opened", 0)),
        kept=int(s.get("kept", 0)),
        for_you=_for_you(s),
        great=int(s.get("great", 0)),
        dropped=sorted(
            (
                DropReason(
                    reason=r,
                    label=engine.DROP_LABELS.get(r, r),
                    count=n,
                    stored=min(n, stored.get(r[:20], 0)),
                )
                for r, n in by_reason.items()
                if n
            ),
            key=lambda d: -d.count,
        ),
        by_source=dict(s.get("by_source") or {}),
        orders=[
            {
                "id": str(o.id),
                "site": o.site,
                "title": o.title,
                "status": o.status,
                "why": o.why,
                # Progress and pace for the live view and receipt (046 E).
                "counts": dict(o.counts or {}),
                "limits": dict(o.limits or {}),
            }
            for o in orders
        ],
        needs_you=needs,
    )


async def drops(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    *,
    reason: str | None = None,
    offset: int = 0,
    limit: int = DROPS_PAGE,
) -> dict:
    run = await get_run(db, user_id, run_id)
    limit = max(1, min(int(limit), 500))
    offset = max(0, int(offset))
    query = (
        select(ScoutDrop)
        .where(ScoutDrop.run_id == run.id, ScoutDrop.user_id == user_id)
        .order_by(ScoutDrop.created_at, ScoutDrop.id)
        .offset(offset)
        .limit(limit + 1)
    )
    if reason:
        query = query.where(ScoutDrop.reason == reason[:20])
    rows = list(await db.scalars(query))
    items = [
        DropOut(
            id=d.id,
            source=d.source,
            stage=d.stage,
            reason=d.reason,
            label=engine.DROP_LABELS.get(d.reason, d.reason),
            why=str(
                (d.detail or {}).get("why") or engine.DROP_LABELS.get(d.reason, "")
            ),
            title=d.title,
            company=d.company,
            place=d.place,
            pay_text=d.pay_text,
            url=d.url,
            detail={
                k: v
                for k, v in (d.detail or {}).items()
                if k in DROP_DETAIL and isinstance(v, str | int | float)
            },
            created_at=d.created_at,
        )
        for d in rows[:limit]
    ]
    return {"items": items, "next": offset + limit if len(rows) > limit else None}


async def continue_site(db: AsyncSession, user_id: uuid.UUID, site: str):
    """The user cleared a check on a site: read it again, and put that site's
    waiting work orders back in the queue. A running run that left the site
    out at its start (its saved health) gets the site's searches after all
    (050: "Try it again")."""
    h = await health.cleared(db, user_id, site)
    await work.requeue_site(db, user_id, site)
    await engine.retry_skipped(db, user_id, site)
    await db.flush()
    return h


# --------------------------------------------------------------------------- #
# Rules, one tap at a time (046 E)
# --------------------------------------------------------------------------- #
def _need(value: float | None, text: str | None = None) -> float:
    """The amount; a skip offer's Yes sends it as the value ("15")."""
    if value is None and text:
        try:
            value = float(text)
        except ValueError:
            value = None
    if value is None or value != value or value < 0:
        raise ValueError("Give an amount")
    return float(value)


async def change_rule(
    db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID, data: RuleIn
) -> Bot:
    """Change the one rule the user tapped: on the bot, or on its résumé
    type's level words. Only this user's bot and type."""
    bot = await get_bot(db, user_id, bot_id)
    r = rules_mod.bot_rules(bot.rules)
    kind = data.kind
    try:
        if kind == "exclude_word":
            word = rules_mod.clean(data.value)
            r["exclude"] = rules_mod.add(r["exclude"], word, rules_mod.MAX_WORDS)
            r["allow"] = rules_mod.remove(r["allow"], word)
        elif kind == "unexclude_word":
            word = rules_mod.clean(data.value)
            r["exclude"] = rules_mod.remove(r["exclude"], word)
            track = await get_track(db, bot.resume_track_id, user_id)
            skip = dict(track.skip_rules or {})
            if skip.get("exclude"):
                skip["exclude"] = rules_mod.remove(skip["exclude"], word)
                track.skip_rules = skip
            # A word the profile avoids is let through for THIS bot only
            # (049 D); the profile is changed only under Me.
            profile = await eff_svc.load_profile(db, user_id)
            if profile is not None and any(
                fold(w) == fold(word) for w in profile.avoid_words or []
            ):
                r["allow"] = rules_mod.add(r["allow"], word, rules_mod.MAX_WORDS)
        elif kind == "unallow_word":
            r["allow"] = rules_mod.remove(r["allow"], rules_mod.clean(data.value))
        elif kind == "skip_company":
            r["skip_companies"] = rules_mod.add(
                r["skip_companies"],
                rules_mod.clean(data.value, 255),
                rules_mod.MAX_COMPANIES,
            )
        elif kind in ("allow_level_word", "block_level_word"):
            track = await get_track(db, bot.resume_track_id, user_id)
            track.level_words = rules_mod.set_level(
                track.level_words,
                rules_mod.clean(data.value),
                fine=kind == "allow_level_word",
            )
        elif kind == "min_pay":
            # On this bot only; 0 = "no minimum for this bot" (049 D). A new
            # override starts from what the bot used (currency, period).
            amount = _need(data.amount, data.value)
            track = await db.get(ResumeTrack, bot.resume_track_id)
            used = (await eff_svc.effective_settings(db, user_id, track, bot)).min_pay
            bot.min_pay = {
                "currency": "USD",
                "period": "year",
                **dict(bot.min_pay or used or {}),
                "amount": amount,
            }
        elif kind == "radius":
            top = config.MAX_RADIUS[bot.radius_unit or "mi"]
            bot.radius = config.clamp(_need(data.amount, data.value), 1, top, 25)
        elif kind == "remote":
            if data.value not in ("any", "only", "no"):
                raise ValueError("Remote must be any, only or no")
            bot.remote = data.value
        elif kind == "add_title":
            titles = list(bot.titles or [])
            if not titles:
                track = await get_track(db, bot.resume_track_id, user_id)
                titles = list(track.target_titles or [])
            bot.titles = rules_mod.add(
                titles, rules_mod.clean(data.value, 100), config.MAX_TITLES
            )
        elif kind == "dismiss":
            key = rules_mod.clean(data.value, 100)
            r["dismissed"] = [*rules_mod.remove(r["dismissed"], key), key][
                -rules_mod.MAX_DISMISSED :
            ]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    bot.rules = r
    bot.updated_at = _now()
    await db.flush()
    logger.info("bot rule changed bot=%s kind=%s", bot.id, kind)
    return bot


async def offers(
    db: AsyncSession, user_id: uuid.UUID, bot_id: uuid.UUID
) -> list[learn.Offer]:
    """Rules worth offering after the user's recent skips of this bot's
    finds (at most two; never one already made or turned down)."""
    bot = await get_bot(db, user_id, bot_id)
    rows = (
        await db.execute(
            select(
                ScoutFinding.skip_reason,
                ScoutFinding.title,
                ScoutFinding.company,
                ScoutCapture.salary_min,
                ScoutCapture.salary_max,
                ScoutCapture.salary_period,
            )
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .outerjoin(
                ScoutCapture,
                (ScoutCapture.run_id == ScoutFinding.run_id)
                & (ScoutCapture.url_key == ScoutFinding.url_key),
            )
            .where(
                ScoutRun.bot_id == bot.id,
                ScoutFinding.user_id == user_id,
                ScoutFinding.outcome == SKIPPED,
            )
            .order_by(ScoutFinding.passed_at.desc())
            .limit(LEARN_SKIPS)
        )
    ).all()
    if not rows:
        return []
    track = await db.get(ResumeTrack, bot.resume_track_id)
    # Every title the user stands for, so no offer leaves out one of its words.
    own = [
        *(bot.titles or []),
        *((track.target_titles or []) if track else []),
        *((track.related_titles or []) if track else []),
    ]
    r = rules_mod.bot_rules(bot.rules)
    used = eff_svc.resolve(await eff_svc.load_profile(db, user_id), track, bot)
    excluded = used.avoid_words
    floor = dict(used.min_pay or {})
    period = str(floor.get("period") or "year")
    try:
        amount = float(floor.get("amount") or 0) or None
    except (TypeError, ValueError):
        amount = None
    settings = learn.Settings(
        radius=used.radius,
        radius_unit=used.radius_unit,
        min_pay=amount,
        pay_period=period,
        currency=str(floor.get("currency") or "USD"),
        too_senior=tuple(
            rules_mod.level_words(track.level_words if track else None)["too_senior"]
        ),
    )
    return learn.offers(
        [
            learn.Skip(
                reason,
                title or "",
                company or "",
                learn.in_period(top or low, per, period),
            )
            for reason, title, company, low, top, per in rows
        ],
        own_titles=own,
        excluded=excluded,
        skipped_companies=used.skip_companies,
        dismissed=r["dismissed"],
        settings=settings,
    )


async def purge_old_drops(db: AsyncSession) -> int:
    cutoff = _now() - timedelta(days=DROP_DAYS)
    result = await db.execute(delete(ScoutDrop).where(ScoutDrop.created_at < cutoff))
    return int(result.rowcount or 0)


# --------------------------------------------------------------------------- #
# The schedule
# --------------------------------------------------------------------------- #
async def start_due(
    db: AsyncSession,
    now: datetime | None = None,
    *,
    launch: Callable[[uuid.UUID], None] | None = None,
) -> list[uuid.UUID]:
    """Start every bot whose scheduled time has come: once per time, never a
    paused one, never one already running. Returns the runs started."""
    now = now or _now()
    started = []
    # Two servers (or two ticks) at once each take different bots: a bot
    # another tick is starting is skipped, never started twice.
    bots = await db.scalars(
        select(Bot).where(Bot.paused.is_(False)).with_for_update(skip_locked=True)
    )
    for bot in bots.all():
        slot = sched.due(
            bot.schedule,
            now,
            paused=bot.paused,
            last_scheduled_for=bot.last_scheduled_for,
            since=bot.created_at,
        )
        if slot is None:
            continue
        bot.last_scheduled_for = slot
        if await engine.open_run(db, bot.id) is not None:
            continue
        try:
            async with db.begin_nested():
                run = await engine.start_run(db, bot.user_id, bot, trigger="schedule")
        except HTTPException as exc:
            # Already running (a press won the race), or its résumé type is gone.
            logger.info(
                "scheduled bot didn't start bot=%s status=%s", bot.id, exc.status_code
            )
            continue
        started.append(run.id)
    await db.commit()
    for run_id in started:
        (launch or engine.launch)(run_id)
    return started


async def schedule_job(sessions=None) -> None:
    """The scheduler's tick. Never raises."""
    try:
        async with (sessions or engine.session_factory())() as db:
            await start_due(db)
    except Exception:  # noqa: BLE001
        logger.exception("bot schedule tick failed")
