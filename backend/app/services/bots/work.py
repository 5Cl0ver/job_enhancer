"""Work orders: board searches the engine hands to Job Catcher (spec 046,
contracts/bot-api.md "Work orders"; the reading itself is 046 C).

Job Catcher polls ``next_order`` while Chrome is open; with no bot run going,
or none with board searches left, there's nothing to do. It reports rows and
postings; every keep/drop decision is made here, by the same rules as the
server sources (``engine.judge_rows`` / ``judge_posting``).

Each order is its own row (``bot_work_orders``): queued → working → done, or
waiting (the site showed a check) → queued again after the user's Continue.
The order row is locked while a report changes it, and the run's stats are
read-modify-written only under the run's lock (``engine.lock``), so the
engine and Job Catcher never write over each other.
"""

from __future__ import annotations

import math
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import (
    BOARDS,
    HEALTH_NEEDS_YOU,
    HEALTH_NOT_READING,
    ORDER_DONE,
    ORDER_QUEUED,
    ORDER_WAITING,
    ORDER_WORKING,
    BotWorkOrder,
)
from app.models.scout import DRIVER_BOT, RUN_RUNNING, ScoutFinding, ScoutRun
from app.schemas.bots import DoneIn, PostingIn, ProblemIn, RowsIn
from app.services import bug_reports
from app.services import scout_log as log_svc
from app.services.bots import engine, health
from app.services.bots.sources.base import Item, clean, link
from app.services.scout_dedupe import url_key

PROBLEM_WORDS = {
    "check": "{site} wants you to confirm it's you. Open the tab, do it, then "
    "press Continue.",
    "not_reading": "{site} changed its page; it was skipped and reported.",
    "error": "{site} had a problem; it was skipped.",
}
LABEL = {"indeed": "Indeed", "ziprecruiter": "ZipRecruiter", "linkedin": "LinkedIn"}
# What a page-shape report may hold.
SHAPE_KEYS = 40
ACTIVE = (ORDER_QUEUED, ORDER_WORKING)
# A search Job Catcher took and hasn't reported on (or asked about: its 5 s
# "still going?" is a heartbeat) for this long is handed out again (its worker
# stopped mid-search). Sooner, it is still being read: handing
# it out again would read its first page over and over and hold up the others.
WORKING_STALE = timedelta(minutes=5)
# The fewest postings one search may open, whatever its share of the day.
ORDER_CAP_MIN = 5


def _now() -> datetime:
    return datetime.now(UTC)


def order_cap(daily_limit: int, searches: int | None) -> int:
    """Postings one search may open (050). The site's limit is per DAY and
    shared by the run's searches of that site, so one search gets its share
    (never under ``ORDER_CAP_MIN``, never over the limit): page 1 of the first
    search no longer opens the whole day's postings while the rest wait."""
    if daily_limit <= 0:
        return 0
    share = math.ceil(daily_limit / max(1, int(searches or 1)))
    return min(daily_limit, max(ORDER_CAP_MIN, share))


def order_out(order: BotWorkOrder) -> dict:
    """What Job Catcher is handed (contracts/bot-api.md work order)."""
    return {
        "id": str(order.id),
        "run_id": str(order.run_id),
        "site": order.site,
        "title": order.title,
        "search_url": order.search_url,
        **dict(order.limits or {}),
        "read": ["rows", "postings"],
        "status": order.status,
    }


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def fair_pick(
    candidates: list[BotWorkOrder], last_turn: dict[str, datetime | None]
) -> BotWorkOrder | None:
    """Fair turns (050): the site whose last search was handed out longest
    ago (never first) goes next, so one board never waits behind all of
    another's searches. PURE. Ties: the boards' own order, then the given
    order (the search titles in turn)."""
    if not candidates:
        return None
    oldest = datetime.min.replace(tzinfo=UTC)

    def key(pair: tuple[int, BotWorkOrder]) -> tuple:
        i, o = pair
        turn = _utc(last_turn.get(o.site)) or oldest
        rank = BOARDS.index(o.site) if o.site in BOARDS else len(BOARDS)
        return (turn, rank, i)

    return min(enumerate(candidates), key=key)[1]


async def next_order(
    db: AsyncSession, user_id: uuid.UUID, now: datetime | None = None
) -> dict | None:
    """The next board search for this user's Job Catcher, or None: a queued
    one, or one taken but not reported on for ``WORKING_STALE``. The oldest
    running run goes first; inside it the boards take turns (``fair_pick``).
    With "Job boards in your browser" off, nothing: every order is a board's
    (spec 082)."""
    if not await health.boards_on(db, user_id):
        return None
    cutoff = (now or _now()) - WORKING_STALE
    to_hand = (
        BotWorkOrder.user_id == user_id,
        or_(
            BotWorkOrder.status == ORDER_QUEUED,
            and_(
                BotWorkOrder.status == ORDER_WORKING,
                or_(
                    BotWorkOrder.polled_at.is_(None),
                    BotWorkOrder.polled_at < cutoff,
                ),
            ),
        ),
    )
    # The oldest running run with a search to hand out first; only its
    # searches are locked.
    run_id = await db.scalar(
        select(BotWorkOrder.run_id)
        .join(ScoutRun, ScoutRun.id == BotWorkOrder.run_id)
        .where(*to_hand, ScoutRun.driver == DRIVER_BOT, ScoutRun.status == RUN_RUNNING)
        .order_by(ScoutRun.started_at, ScoutRun.id)
        .limit(1)
    )
    if run_id is None:
        return None
    candidates = list(
        await db.scalars(
            select(BotWorkOrder)
            .where(*to_hand, BotWorkOrder.run_id == run_id)
            .order_by(BotWorkOrder.created_at, BotWorkOrder.title, BotWorkOrder.id)
            .with_for_update(skip_locked=True)
        )
    )
    if not candidates:
        return None
    last_turn = dict(
        (
            await db.execute(
                select(BotWorkOrder.site, func.max(BotWorkOrder.polled_at))
                .where(BotWorkOrder.run_id == run_id)
                .group_by(BotWorkOrder.site)
            )
        ).all()
    )
    # Inside a board, its searches in the run's own title order (049 G: the
    # titles that worked first).
    run = await db.get(ScoutRun, run_id)
    titles = engine.search_titles((run.criteria if run else None) or {})
    mine = sorted(
        (o for o in candidates if o.run_id == run_id),
        key=lambda o: titles.index(o.title) if o.title in titles else len(titles),
    )
    order = fair_pick(mine, last_turn)
    assert order is not None
    order.status = ORDER_WORKING
    order.polled_at = order.updated_at = _now()
    await db.flush()
    return order_out(order)


async def catcher_status(db: AsyncSession, user_id: uuid.UUID) -> dict:
    """What Job Catcher keeps its prompts in step with (050), sent with every
    answer to "any work?": the user's running bot runs (a check whose run is
    over goes away), each board's saved health (a check the user cleared in
    the app goes away), and the boards a running run left out, with why."""
    running = list(
        await db.scalars(
            select(ScoutRun).where(
                ScoutRun.user_id == user_id,
                ScoutRun.driver == DRIVER_BOT,
                ScoutRun.status == RUN_RUNNING,
            )
        )
    )
    sites = {
        h.site: h.status
        for h in await health.shown_sites(db, user_id)
        if h.site in BOARDS
    }
    skipped = []
    for run in running:
        by = (run.stats or {}).get("by_source") or {}
        for site in BOARDS:
            t = by.get(site) or {}
            if t.get("skipped"):
                skipped.append(
                    {
                        "run_id": str(run.id),
                        "site": site,
                        "why": str(t["skipped"])[:120],
                        "retry": bool(t.get("retry")),
                    }
                )
    return {"runs": [str(r.id) for r in running], "sites": sites, "skipped": skipped}


async def _order(
    db: AsyncSession, user_id: uuid.UUID, order_id: str
) -> tuple[ScoutRun, BotWorkOrder]:
    """The user's order (locked) and its running run."""
    try:
        oid = uuid.UUID(str(order_id))
    except ValueError:
        raise HTTPException(status_code=404, detail="No such search") from None
    order = await db.scalar(
        select(BotWorkOrder)
        .where(BotWorkOrder.id == oid, BotWorkOrder.user_id == user_id)
        .with_for_update()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="No such search")
    run = await db.get(ScoutRun, order.run_id)
    if run is None or run.status != RUN_RUNNING or order.status not in ACTIVE:
        raise HTTPException(status_code=409, detail="This search is over")
    order.polled_at = _now()
    return run, order


async def still_going(db: AsyncSession, user_id: uuid.UUID, order_id: str) -> dict:
    """Is this search still open, and is its run still going? Job Catcher asks
    every few seconds while it reads a search: a run stopped in the app closes
    its tab at once; a search ended elsewhere (another computer finished it, a
    check put it on hold) ends only that search. The question is also the
    search's heartbeat: a live search is never handed out again as stale."""
    try:
        oid = uuid.UUID(str(order_id))
    except ValueError:
        return {"going": False, "run_going": True}
    order = await db.scalar(
        select(BotWorkOrder).where(
            BotWorkOrder.id == oid, BotWorkOrder.user_id == user_id
        )
    )
    if order is None:
        return {"going": False, "run_going": True}
    run = await db.get(ScoutRun, order.run_id)
    run_going = run is not None and run.status == RUN_RUNNING
    going = run_going and order.status in ACTIVE
    if going and order.status == ORDER_WORKING:
        order.polled_at = _now()
        await db.flush()
    return {"going": going, "run_going": run_going}


def _count(order: BotWorkOrder, **add: int) -> None:
    counts = dict(order.counts or {})
    for k, v in add.items():
        counts[k] = int(counts.get(k, 0)) + int(v)
    order.counts = counts
    order.updated_at = _now()


async def rows(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: RowsIn
) -> dict:
    """Which rows of one results page to open; the rest dropped, with why."""
    run, order = await _order(db, user_id, order_id)
    site = order.site
    items, bad = [], []
    for i, r in enumerate(data.rows):
        url = link(r.url)
        if not url or not clean(r.title):
            bad.append(i)
            continue
        items.append(
            (
                i,
                Item(
                    source=site,
                    source_id=f"{site}:{url_key(url) or url}",
                    title=clean(r.title),
                    company=clean(r.company, 255),
                    url=url,
                    place=clean(r.place, 255),
                    pay=clean(r.pay, 200),
                    posted=clean(r.posted, 60) or None,
                    level=clean(r.level, 60) or None,
                ),
            )
        )
    ctx = await engine.context(db, run)
    tally = engine._tally()
    gone: list[dict] = []
    staying = await engine.judge_rows(
        db, ctx, [it for _, it in items], tally, dropped=gone
    )
    index = [i for i, _ in items]
    opened = int((order.counts or {}).get("opened", 0))
    searches = await db.scalar(
        select(func.count()).where(
            BotWorkOrder.run_id == run.id, BotWorkOrder.site == site
        )
    )
    cap = order_cap(int((order.limits or {}).get("posting_limit") or 0), searches)
    room = max(0, cap - opened)
    to_open = [index[j] for j, _ in staying][:room]
    _count(order, pages=1, opened=len(to_open))
    if data.total is not None:
        order.counts = {**order.counts, "total": int(data.total)}
    await _add_tally(db, run, site, tally)
    await health.mark_ok(db, user_id, site)
    await log_svc._add(
        db,
        run,
        "bot_rows",
        f"{LABEL.get(site, site)}: {len(data.rows)} rows, {len(to_open)} to open",
        None,
        {"site": site, "open": len(to_open), "dropped": len(gone)},
        ok=True,
    )
    await db.flush()
    return {
        "open": to_open,
        "dropped": [{**g, "i": index[g["i"]]} for g in gone]
        + [{"i": i, "reason": "unreadable", "why": "No title or link"} for i in bad],
    }


async def _add_tally(db: AsyncSession, run: ScoutRun, site: str, tally: dict) -> None:
    """Add one report's counts to the site's, under the run's lock."""
    await engine.lock(db, run)
    had = engine.source_tally(run, site)
    for k in ("found", "opened", "kept", "for_you", "great"):
        had[k] = int(had.get(k, 0)) + int(tally.get(k, 0))
    for reason, n in (tally.get("dropped") or {}).items():
        had["dropped"][reason] = had["dropped"].get(reason, 0) + int(n)
    await engine.write_source(db, run, site, had)


async def posting(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: PostingIn
) -> dict:
    """One opened posting: kept (with its score and flags) or dropped."""
    run, order = await _order(db, user_id, order_id)
    site = order.site
    url = link(data.url)
    if not url:
        raise HTTPException(status_code=422, detail="That isn't a web link")
    cap = data.capture
    item = Item(
        source=site,
        source_id=f"{site}:{url_key(url) or url}",
        title=clean(cap.title),
        company=clean(cap.company, 255),
        url=url,
        place=clean(cap.location, 255),
        pay=clean(cap.pay, 200),
        posted=clean(cap.posted, 60) or None,
        text=cap.description.strip(),
        full=bool(cap.description.strip()),
        is_remote=cap.is_remote,
        salary_min=cap.salary_min,
        salary_max=cap.salary_max,
        salary_period=cap.salary_period,
        job_type=cap.job_type,
    )
    if await _found(db, run, url):
        return {"dropped": engine.REPEAT, "why": "Already kept in this run"}
    ctx = await engine.context(db, run)
    tally = engine._tally()
    out = await engine.judge_posting(db, ctx, item, tally)
    _count(order, postings=1)
    await _add_tally(db, run, site, tally)
    await db.flush()
    return out


async def _found(db: AsyncSession, run: ScoutRun, url: str) -> bool:
    return (
        await db.scalar(
            select(ScoutFinding.id).where(
                ScoutFinding.run_id == run.id,
                ScoutFinding.url_key == (url_key(url) or url),
            )
        )
    ) is not None


def _shape(raw: dict | None) -> dict:
    """Keep only structure: short keys with numbers, booleans or tag/class
    names (no spaces), never text."""
    out: dict = {}
    for k, v in list((raw or {}).items())[:SHAPE_KEYS]:
        key = str(k)[:40]
        if isinstance(v, bool | int | float) or (
            isinstance(v, str) and len(v) <= 80 and " " not in v
        ):
            out[key] = v
        elif isinstance(v, list):
            out[key] = [
                x
                for x in v[:20]
                if isinstance(x, str) and len(x) <= 60 and " " not in x
            ]
    return out


async def problem(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: ProblemIn
) -> dict:
    run, order = await _order(db, user_id, order_id)
    site = order.site
    if data.site != site or site not in BOARDS:
        raise HTTPException(status_code=422, detail="Wrong site for this search")
    words = PROBLEM_WORDS[data.kind].format(site=LABEL.get(site, site))
    if data.kind == "check":
        await health.mark_problem(db, user_id, site, words, status=HEALTH_NEEDS_YOU)
        # This site's searches wait for the user; the others carry on.
        waiting = await db.scalars(
            select(BotWorkOrder)
            .where(
                BotWorkOrder.run_id == run.id,
                BotWorkOrder.site == site,
                BotWorkOrder.status.in_(ACTIVE),
            )
            .with_for_update()
        )
        for o in waiting.all():
            o.status = ORDER_WAITING
            o.updated_at = _now()
    else:
        h = await health.mark_problem(db, user_id, site, words)
        order.status = ORDER_DONE
        order.why = words[:200]
        order.updated_at = _now()
        if data.kind == "not_reading" and h.status == HEALTH_NOT_READING:
            await bug_reports.catch_safely(
                db,
                section="scout",
                kind="bot_not_reading",
                place=f"bot reader {site}",
                message=f"{site} reader found nothing on a page with results",
                context={"page_shape": _shape(data.page_shape)},
                key=f"{site}:{_now().date().isoformat()}",
            )
    await log_svc._add(
        db, run, "bot_problem", words, None, {"site": site, "kind": data.kind}, ok=False
    )
    await db.flush()
    await engine.finish_if_done(db, run)
    await db.flush()
    return {"site": site, "status": data.kind, "message": words}


async def done(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: DoneIn
) -> dict:
    run, order = await _order(db, user_id, order_id)
    counts = {k[:30]: int(v) for k, v in list(data.counts.items())[:20]}
    order.status = ORDER_DONE
    order.counts = {**dict(order.counts or {}), "reported": counts}
    order.updated_at = _now()
    await log_svc._add(
        db,
        run,
        "bot_order",
        f"{LABEL.get(order.site, order.site)}: search done",
        None,
        counts,
        ok=True,
    )
    await db.flush()
    finished = await engine.finish_if_done(db, run)
    await db.flush()
    return {"done": True, "run_finished": finished}


async def requeue_site(db: AsyncSession, user_id: uuid.UUID, site: str) -> int:
    """The user cleared a check: that site's waiting searches go back in the
    queue. Returns how many."""
    waiting = await db.scalars(
        select(BotWorkOrder)
        .join(ScoutRun, ScoutRun.id == BotWorkOrder.run_id)
        .where(
            BotWorkOrder.user_id == user_id,
            BotWorkOrder.site == site,
            BotWorkOrder.status == ORDER_WAITING,
            ScoutRun.status == RUN_RUNNING,
        )
        .with_for_update(of=BotWorkOrder)
    )
    n = 0
    for o in waiting.all():
        o.status = ORDER_QUEUED
        o.updated_at = _now()
        n += 1
    return n
