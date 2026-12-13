"""Bot results scored again (spec 050 C): no stale numbers.

A bot result's score, reasons and parts are written when its run finds it.
When the score's rules change (``score.SCORE_VERSION``) or the user's résumé
or profile does, open results — new ones the user hasn't kept or skipped —
are scored again with today's rules, the same way a run would:

- the run's own criteria (its titles, levels, pay and place), with the
  user's résumé and skills as they are now (About me);
- the page copy the run kept (``ScoutCapture``) as the posting's words, and
  the level the run read;
- the pay part as stored when the pay's currency can't be told again (the
  copy keeps the numbers, not the currency);
- a good fit is waiting (picked), under the bar is below bar;
- a job a run today would leave out on title (from a source that lists a
  company's every job) is hidden as ``FILTERED``, never deleted;
- so is a remote job in an on-site-only bot's results (spec 054) and a job
  whose named places are all outside the search's country (spec 082), each
  with its own reason (``app_note``). Hidden results are checked again on
  later scorings and come back when they're no longer hidden; a job that
  isn't the user's kind is a long shot (the score caps it), never hidden.

Kept, saved and skipped results are never touched: each row is written only
while it is still open as it was read (the UPDATE checks), so a Keep or Skip
made at the same moment always wins. A row that can't be scored is still
marked with the version, so it isn't tried again on every listing.

Listing results scores a bounded batch of out-of-date ones
(``refresh_stale``); ``rescore_open`` scores the open ones again after a
résumé or profile change. Callers commit.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import or_, select, update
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
from app.services import scout_review as review
from app.services import skipped_sites as sites_svc
from app.services.bots import config, engine
from app.services.bots.sources import FEEDS as FEED_SOURCES
from app.services.bots.sources import Item
from app.services.scout_rules import place
from app.services.scout_rules.decide import place_drop
from app.services.scout_rules.posted import days_ago
from app.services.scout_rules.score import SCORE_VERSION

logger = logging.getLogger(__name__)

#: Open results: found, not kept, saved or skipped yet.
OPEN = (PICKED, BELOW_BAR)
#: Scored again too: a hidden result (title, place) comes back when a later
#: scoring no longer hides it (spec 082).
RECHECK = (*OPEN, FILTERED)
#: How many out-of-date results one listing scores again at most.
BATCH = 200
#: How many open results a résumé or profile change scores again at most
#: (the newest; older ones wait for the next change).
MAX_OPEN = 300
#: Sources that list a company's every job: off-title jobs are dropped there.
BY_COMPANY = frozenset({*FEED_SOURCES, LOCAL})
#: The result's columns read (never the row objects: the writes are checked
#: UPDATEs, so nothing stale is left in the session).
_COLS = (
    ScoutFinding.id,
    ScoutFinding.run_id,
    ScoutFinding.source,
    ScoutFinding.url,
    ScoutFinding.url_key,
    ScoutFinding.title,
    ScoutFinding.company,
    ScoutFinding.location,
    ScoutFinding.level,
    ScoutFinding.posted,
    ScoutFinding.outcome,
    ScoutFinding.score_parts,
    ScoutFinding.flags,
    ScoutFinding.created_at,
)


def _pay_text(c: ScoutCapture | None) -> str:
    """The pay as a run read it, from the copy's numbers."""
    if c is None or not (c.salary_min or c.salary_max):
        return ""
    low, high = c.salary_min or c.salary_max, c.salary_max or c.salary_min
    per = {"yearly": "per year", "hourly": "per hour"}.get(c.salary_period or "", "")
    amount = f"{low:,}" if low == high else f"{low:,} - {high:,}"
    return f"{amount} {per}".strip()


def _posted(f: Any) -> datetime | None:
    """When it was posted: the days the run read, counted from when it was
    found (so recency fades as it would)."""
    n = days_ago(f.posted)
    if n is None or f.created_at is None:
        return None
    found = f.created_at if f.created_at.tzinfo else f.created_at.replace(tzinfo=UTC)
    return found - timedelta(days=n)


def item_of(f: Any, c: ScoutCapture | None) -> Item:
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
        level=f.level,
        text=text,
        full=bool(text.strip()),
        is_remote=bool(c.is_remote) if c is not None else False,
    )


def _kept_pay(f: Any, ctx: engine.Ctx) -> float | None:
    """The stored pay part, kept when the copy's numbers would be read in a
    currency other than the user's minimum (the copy has no currency)."""
    read_as = place.currency_of(ctx.criteria.search_country)
    if read_as and read_as == ctx.criteria.pay_currency:
        return None
    stored = (f.score_parts or {}).get("pay")
    return float(stored) if isinstance(stored, int | float) else None


def changes(f: Any, item: Item, ctx: engine.Ctx) -> dict:
    """What a run today would write for one open result."""
    if f.source in BY_COMPANY and not engine.title_fits(item.title, ctx.c):
        return {
            "outcome": FILTERED,
            "app_note": review.TITLE_OFF_NOTE,
            "score_version": SCORE_VERSION,
        }
    # The place rule as a run today reads it: remote in an on-site-only bot
    # (spec 054), every named place outside the country (spec 082).
    wrong = place_drop(item.posting(), ctx.criteria)
    if wrong is not None:
        return {
            "outcome": FILTERED,
            "app_note": wrong.why[:200],
            "score_version": SCORE_VERSION,
        }
    # Not your kind is a long shot here (the score caps it), never hidden:
    # still listed, and back when the user's résumé or skills change.
    s = engine.rate(item, ctx, pay_earned=_kept_pay(f, ctx))
    out = {
        "fit_score": s.total,
        "why_fit": "; ".join(s.fits)[:600],
        "gaps": engine.gap_words(s, f.flags or []),
        "score_parts": s.as_parts(),
        "outcome": PICKED if s.total >= ctx.min_fit else BELOW_BAR,
        "score_version": SCORE_VERSION,
    }
    years = engine.years_asked(item.text)
    if years is not None:
        out["years_asked"] = years
    return out


async def _copies(
    db: AsyncSession, user_id: uuid.UUID, keys: set[str]
) -> dict[tuple[uuid.UUID, str], ScoutCapture]:
    """Each result's page copy, by (run, url key): the longest."""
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


async def _contexts(
    db: AsyncSession, user_id: uuid.UUID, runs: list[ScoutRun]
) -> dict[uuid.UUID, engine.Ctx]:
    """Each run's scoring context: its criteria, the user's résumé and
    skills as they are now (read fresh, no run cache)."""
    skipped = await sites_svc.hosts(db, user_id)
    abouts: dict[uuid.UUID | None, tuple] = {}
    out: dict[uuid.UUID, engine.Ctx] = {}
    for run in runs:
        if run.track_id not in abouts:
            track = await db.get(ResumeTrack, run.track_id) if run.track_id else None
            abouts[run.track_id] = (track, await about_me.about_me(db, user_id, track))
        track, about = abouts[run.track_id]
        c = run.criteria or {}
        out[run.id] = engine.Ctx(
            run=run,
            user=None,
            criteria=engine.criteria_of(c, skipped),
            track=track,
            resume_text=about.resume_text,
            min_fit=int(c.get("min_fit") or config.MIN_FIT),
            have=about.skills,
        )
    return out


async def _rescore(
    db: AsyncSession, user_id: uuid.UUID, *, stale_only: bool, limit: int
) -> int:
    query = (
        select(*_COLS, ScoutRun)
        .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
        .where(
            ScoutFinding.user_id == user_id,
            ScoutRun.driver == DRIVER_BOT,
            ScoutFinding.outcome.in_(RECHECK),
            ScoutFinding.saved_job_id.is_(None),
        )
        .order_by(ScoutFinding.created_at.desc())
        .limit(limit)
        # Rows another request is writing (a Keep, a Skip) are left alone.
        .with_for_update(of=ScoutFinding, skip_locked=True)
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
    copies = await _copies(db, user_id, {r.url_key for r in rows})
    runs = {r.ScoutRun.id: r.ScoutRun for r in rows}
    contexts = await _contexts(db, user_id, list(runs.values()))
    done = 0
    for r in rows:
        try:
            values = changes(
                r, item_of(r, copies.get((r.run_id, r.url_key))), contexts[r.run_id]
            )
        except Exception:  # noqa: BLE001 — one result never stops the rest
            logger.exception("bot rescore failed finding=%s", r.id)
            # Marked anyway: not tried again on every listing.
            values = {"score_version": SCORE_VERSION}
        else:
            done += 1
        if r.outcome == FILTERED and values.get("outcome") not in (None, FILTERED):
            values["app_note"] = None  # back in the results: no hidden note
        await _write(db, r.id, r.outcome, values)
    logger.info("bot rescore user=%s scored=%d", user_id, done)
    return done


async def _write(
    db: AsyncSession, finding_id: uuid.UUID, read_as: str, values: dict
) -> bool:
    """Write one result's new score, only while it is still open as it was
    read: a Keep or Skip made since then wins. True when written."""
    res = await db.execute(
        update(ScoutFinding)
        .where(
            ScoutFinding.id == finding_id,
            ScoutFinding.outcome == read_as,
            ScoutFinding.saved_job_id.is_(None),
        )
        .values(**values)
        .execution_options(synchronize_session="fetch")
    )
    return bool(res.rowcount)


async def refresh_stale(
    db: AsyncSession, user_id: uuid.UUID, *, limit: int = BATCH
) -> int:
    """Score again the open results scored under an older version (at most
    ``limit``, newest first). Returns how many were scored."""
    return await _rescore(db, user_id, stale_only=True, limit=limit)


async def rescore_open(
    db: AsyncSession, user_id: uuid.UUID, *, limit: int = MAX_OPEN
) -> int:
    """Score the open results again (after a résumé or profile change; the
    newest ``limit``). The caller commits."""
    return await _rescore(db, user_id, stale_only=False, limit=limit)


def _sessions():
    """Sessions of its own (tests point it at the test database)."""
    return engine.session_factory()


#: A skill answer is one tap (often several in a row): fewer results each.
AFTER_SKILL = 100


async def after_change(
    user_id: uuid.UUID, limit: int = MAX_OPEN, *, sessions=None
) -> None:
    """``rescore_open`` after a résumé or About-me change, run after the
    response (a background task) in its own session, so the save stays
    quick and never fails because of it: on an error the scores catch up on
    the next change."""
    try:
        async with (sessions or _sessions())() as db:
            await rescore_open(db, user_id, limit=limit)
            await db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("bot rescore after a change failed user=%s", user_id)
