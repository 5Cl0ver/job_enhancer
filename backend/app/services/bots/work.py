"""Work orders: board searches the engine hands to Job Catcher (spec 046,
contracts/bot-api.md "Work orders"; the reading itself is 046 C).

Job Catcher polls ``next_order`` while Chrome is open; with no bot run going,
or none with board searches left, there's nothing to do. It reports rows and
postings; every keep/drop decision is made here, by the same rules as the
server sources (``engine.judge_rows`` / ``judge_posting``). Orders live in
their run's ``stats["_orders"]``: queued → working → done, or waiting (the
site showed a check) → queued again after the user's Continue.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import BOARDS, HEALTH_NEEDS_YOU, HEALTH_NOT_READING
from app.models.scout import DRIVER_BOT, RUN_RUNNING, ScoutRun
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


def _now() -> datetime:
    return datetime.now(UTC)


async def _running(db: AsyncSession, user_id: uuid.UUID) -> list[ScoutRun]:
    return list(
        await db.scalars(
            select(ScoutRun)
            .where(
                ScoutRun.user_id == user_id,
                ScoutRun.driver == DRIVER_BOT,
                ScoutRun.status == RUN_RUNNING,
            )
            .order_by(ScoutRun.started_at)
        )
    )


def _set_order(run: ScoutRun, order_id: str, **changes) -> dict:
    stats = dict(run.stats or {})
    orders = []
    found = {}
    for o in stats.get("_orders") or []:
        if o.get("id") == order_id:
            o = {**o, **changes}
            found = o
        orders.append(o)
    stats["_orders"] = orders
    run.stats = stats
    return found


async def next_order(db: AsyncSession, user_id: uuid.UUID) -> dict | None:
    """The next board search for this user's Job Catcher, or None."""
    for run in await _running(db, user_id):
        stats = dict(run.stats or {})
        stats["_polled_at"] = _now().isoformat()
        run.stats = stats
        for o in stats.get("_orders") or []:
            if o.get("status") in ("queued", "working"):
                order = _set_order(run, o["id"], status="working")
                await db.flush()
                return {**order, "run_id": str(run.id)}
    await db.flush()
    return None


async def _order(
    db: AsyncSession, user_id: uuid.UUID, order_id: str
) -> tuple[ScoutRun, dict]:
    for run in await _running(db, user_id):
        for o in (run.stats or {}).get("_orders") or []:
            if o.get("id") == order_id:
                if o.get("status") not in ("queued", "working"):
                    raise HTTPException(status_code=409, detail="This search is over")
                return run, o
    raise HTTPException(status_code=404, detail="No such search")


def _site_tally(run: ScoutRun, site: str) -> dict:
    """The site's counts so far in this run (each report adds to them)."""
    had = ((run.stats or {}).get("by_source") or {}).get(site) or {}
    out = {k: had.get(k, v) for k, v in engine._tally().items()}
    out["dropped"] = dict(out["dropped"] or {})
    return out


async def rows(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: RowsIn
) -> dict:
    """Which rows of one results page to open; the rest dropped, with why."""
    run, order = await _order(db, user_id, order_id)
    site = order["site"]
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
    tally = _site_tally(run, site)
    gone: list[dict] = []
    staying = await engine.judge_rows(
        db, ctx, [it for _, it in items], tally, feed=False, dropped=gone
    )
    index = [i for i, _ in items]
    opened = int(order.get("opened") or 0)
    room = max(0, int(order.get("posting_limit") or 0) - opened)
    to_open = [index[j] for j, _ in staying][:room]
    _set_order(
        run,
        order_id,
        pages=int(order.get("pages") or 0) + 1,
        opened=opened + len(to_open),
        total=data.total,
    )
    engine._write(run, site, tally)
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


async def posting(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: PostingIn
) -> dict:
    """One opened posting: kept (with its score and flags) or dropped."""
    run, order = await _order(db, user_id, order_id)
    site = order["site"]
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
    ctx = await engine.context(db, run)
    tally = _site_tally(run, site)
    if (url_key(url) or url) in ctx.urls and await _found(db, run, url):
        return {"dropped": engine.REPEAT, "why": "Already kept in this run"}
    out = await engine.judge_posting(db, ctx, item, tally)
    engine._write(run, site, tally)
    await db.flush()
    return out


async def _found(db: AsyncSession, run: ScoutRun, url: str) -> bool:
    from app.models.scout import ScoutFinding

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
        if (
            isinstance(v, bool | int | float)
            or isinstance(v, str)
            and len(v) <= 80
            and " " not in v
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
    site = order["site"]
    if data.site != site or site not in BOARDS:
        raise HTTPException(status_code=422, detail="Wrong site for this search")
    words = PROBLEM_WORDS[data.kind].format(site=LABEL.get(site, site))
    if data.kind == "check":
        await health.mark_problem(db, user_id, site, words, status=HEALTH_NEEDS_YOU)
        # This site's searches wait for the user; the others carry on.
        for o in (run.stats or {}).get("_orders") or []:
            if o.get("site") == site and o.get("status") in ("queued", "working"):
                _set_order(run, o["id"], status="waiting")
    else:
        h = await health.mark_problem(db, user_id, site, words)
        _set_order(run, order_id, status="done", why=words)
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
    await engine.finish_if_done(db, run)
    await db.flush()
    return {"site": site, "status": data.kind, "message": words}


async def done(
    db: AsyncSession, user_id: uuid.UUID, order_id: str, data: DoneIn
) -> dict:
    run, order = await _order(db, user_id, order_id)
    counts = {k[:30]: int(v) for k, v in list(data.counts.items())[:20]}
    _set_order(run, order_id, status="done", counts=counts)
    await log_svc._add(
        db,
        run,
        "bot_order",
        f"{LABEL.get(order['site'], order['site'])}: search done",
        None,
        counts,
        ok=True,
    )
    finished = await engine.finish_if_done(db, run)
    await db.flush()
    return {"done": True, "run_finished": finished}
