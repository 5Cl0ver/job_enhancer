"""Bot results scored again (spec 050 C): no stale numbers.

A bot result's score, reasons and parts are written when its run finds it.
When the score's rules change (``score.SCORE_VERSION``) or the user's résumé
or profile does, open results — new ones the user hasn't kept or skipped —
are scored again with today's rules, the same way a run would:

- the run's own criteria (its titles, levels, pay and place), with the
  user's résumé and skills as they are now (About me);
- the page copy the run kept (``ScoutCapture``) as the posting's words;
- a good fit is waiting (picked), under the bar is below bar;
- a job a run today would leave out on title (from a source that lists a
  company's every job) is hidden as ``FILTERED``, never deleted.

Kept, saved and skipped results are never touched. Listing results scores
a bounded batch of out-of-date ones (``refresh_stale``); ``rescore_open``
scores every open one again (after a résumé or profile change).
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import LOCAL
from app.models.resume_track import ResumeTrack
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    FILTERED,
    PICKED,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.services import about_me
from app.services import skipped_sites as sites_svc
from app.services.bots import config, engine
from app.services.bots.sources import FEEDS as FEED_SOURCES
from app.services.bots.sources import Item
from app.services.scout_rules.posted import days_ago
from app.services.scout_rules.score import SCORE_VERSION

logger = logging.getLogger(__name__)

#: Open results: found, not kept, saved or skipped yet.
OPEN = (PICKED, BELOW_BAR)
#: How many out-of-date results one listing scores again at most.
BATCH = 200
#: How many open results a résumé or profile change scores again at most.
MAX_OPEN = 1000
#: Sources that list a company's every job: off-title jobs are dropped there.
BY_COMPANY = frozenset({*FEED_SOURCES, LOCAL})


def _pay_text(c: ScoutCapture | None) -> str:
    """The pay as a run read it, from the copy's numbers."""
    if c is None or not (c.salary_min or c.salary_max):
        return ""
    low, high = c.salary_min or c.salary_max, c.salary_max or c.salary_min
    per = {"yearly": "per year", "hourly": "per hour"}.get(c.salary_period or "", "")
    amount = f"{low:,}" if low == high else f"{low:,} - {high:,}"
    return f"{amount} {per}".strip()


def _posted(f: ScoutFinding) -> datetime | None:
    """When it was posted: the days the run read, counted from when it was
    found (so recency fades as it would)."""
    n = days_ago(f.posted)
    if n is None:
        return None
    found = f.created_at if f.created_at.tzinfo else f.created_at.replace(tzinfo=UTC)
    return found - timedelta(days=n)


def item_of(f: ScoutFinding, c: ScoutCapture | None) -> Item:
    """The posting as the run saw it, rebuilt from the result and its copy."""
    text = (c.description if c is not None else "") or ""
    return Item(
        source=f.source,
        source_id=f"{f.source}:{f.url_key}",
        title=f.title,
        company=f.company,
        url=f.url,
        place=(c.location if c is not None and c.location else f.location) or "",
        pay=_pay_text(c),
        posted=_posted(f),
        level=None,
        text=text,
        full=bool(text.strip()),
        is_remote=bool(c.is_remote) if c is not None else False,
    )


def apply(f: ScoutFinding, item: Item, ctx: engine.Ctx) -> None:
    """Score one open result again and file it as a run today would."""
    if f.source in BY_COMPANY and not engine.title_fits(item.title, ctx.c):
        f.outcome = FILTERED
        f.app_note = "Not one of your titles"
        f.score_version = SCORE_VERSION
        return
    s = engine.rate(item, ctx)
    f.fit_score = s.total
    f.why_fit = "; ".join(s.reasons)[:600]
    f.score_parts = s.as_parts()
    years = engine.years_asked(item.text)
    if years is not None:
        f.years_asked = years
    f.outcome = PICKED if s.total >= ctx.min_fit else BELOW_BAR
    f.score_version = SCORE_VERSION


async def _copies(
    db: AsyncSession, user_id: uuid.UUID, keys: set[str]
) -> dict[tuple[uuid.UUID, str], ScoutCapture]:
    """Each result's page copy, by (run, url key)."""
    if not keys:
        return {}
    rows = await db.scalars(
        select(ScoutCapture).where(
            ScoutCapture.user_id == user_id, ScoutCapture.url_key.in_(keys)
        )
    )
    out: dict[tuple[uuid.UUID, str], ScoutCapture] = {}
    for c in rows:
        k = (c.run_id, c.url_key)
        had = out.get(k)
        if had is None or len(c.description or "") > len(had.description or ""):
            out[k] = c
    return out


async def _rescore(
    db: AsyncSession, user_id: uuid.UUID, *, stale_only: bool, limit: int
) -> int:
    query = (
        select(ScoutFinding, ScoutRun)
        .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
        .where(
            ScoutFinding.user_id == user_id,
            ScoutRun.driver == DRIVER_BOT,
            ScoutFinding.outcome.in_(OPEN),
            ScoutFinding.saved_job_id.is_(None),
        )
        .order_by(ScoutFinding.created_at.desc())
        .limit(limit)
    )
    if stale_only:
        query = query.where(
            or_(
                ScoutFinding.score_version.is_(None),
                ScoutFinding.score_version < SCORE_VERSION,
            )
        )
    rows = (await db.execute(query)).all()
    if not rows:
        return 0
    copies = await _copies(db, user_id, {f.url_key for f, _ in rows})
    skipped = await sites_svc.hosts(db, user_id)
    abouts: dict[uuid.UUID | None, tuple] = {}
    contexts: dict[uuid.UUID, engine.Ctx] = {}
    done = 0
    for f, run in rows:
        ctx = contexts.get(run.id)
        if ctx is None:
            if run.track_id not in abouts:
                track = (
                    await db.get(ResumeTrack, run.track_id) if run.track_id else None
                )
                # Read fresh (no run cache): the résumé or skills may have
                # just changed.
                abouts[run.track_id] = (
                    track,
                    await about_me.about_me(db, user_id, track),
                )
            track, about = abouts[run.track_id]
            c = run.criteria or {}
            ctx = contexts[run.id] = engine.Ctx(
                run=run,
                user=None,
                criteria=engine.criteria_of(c, skipped),
                track=track,
                resume_text=about.resume_text,
                min_fit=int(c.get("min_fit") or config.MIN_FIT),
                have=about.skills,
            )
        try:
            apply(f, item_of(f, copies.get((f.run_id, f.url_key))), ctx)
        except Exception:  # noqa: BLE001 — one result never stops the rest
            logger.exception("bot rescore failed finding=%s", f.id)
            continue
        done += 1
    await db.flush()
    logger.info("bot rescore user=%s scored=%d", user_id, done)
    return done


async def refresh_stale(
    db: AsyncSession, user_id: uuid.UUID, *, limit: int = BATCH
) -> int:
    """Score again the open results scored under an older version (at most
    ``limit``, newest first). Returns how many were scored."""
    return await _rescore(db, user_id, stale_only=True, limit=limit)


async def rescore_open(
    db: AsyncSession, user_id: uuid.UUID, *, limit: int = MAX_OPEN
) -> int:
    """Score every open result again (after a résumé or profile change). The
    caller commits."""
    return await _rescore(db, user_id, stale_only=False, limit=limit)
