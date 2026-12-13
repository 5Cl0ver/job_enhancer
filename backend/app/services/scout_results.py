"""Claude Scout's Results (spec 012): every job a run found, in one place,
grouped against each run's own bar and sorted best first.

Groups and statuses are worked out here, never stored, so the phone and the
computer show the same thing (research R7):

- **band**: best (at or over the run's bar), possible (up to 2 under), or
  long_shot.
- **status**: new (waiting on the user), saved, passed, or hidden (a repeat of
  a job already found or tracked, or too far away).
"""

import logging
import re
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import TypeVar

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.apply import ApplyRun
from app.models.bots import ScoutDrop
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import SavedJob
from app.models.scout import (
    BELOW_BAR,
    CLOSED,
    DRIVER_BOT,
    DUPLICATE,
    FILTERED,
    NO_COPY,
    PICKED,
    RUN_QUEUED,
    SAVED,
    SKIPPED,
    TOO_FAR,
    WAITING,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.services import scout_review as review
from app.services.bots.sources import ATTRIBUTION
from app.services.scout_dedupe import company_key, title_key

logger = logging.getLogger(__name__)

BANDS = ("best", "possible", "long_shot")
STATUSES = ("new", "saved", "passed", "hidden")
# How far under the bar still counts as Possible.
POSSIBLE_GAP = 2
NEW = (PICKED, BELOW_BAR, NO_COPY, WAITING)
# How many findings Results reads at most (a handful of users, hundreds each).
MAX_READ = 3000
MAX_LIMIT = 500
# One row per job: what the user did with it wins over a later repeat.
RANK = {"saved": 0, "new": 1, "passed": 2, "hidden": 3}

T = TypeVar("T")


# Smart boost's second look (spec 049 J) moves a result by half a point at
# most: past equal scores, never past a higher one, never out of its band.
NUDGE = 0.5


def order_key(item: dict) -> float:
    """Where a result sorts: its rule score, moved by the AI's nudge. The
    score shown stays the rule score."""
    return item["fit"] + NUDGE * (item.get("ai_nudge") or 0)


def band(fit: int, min_fit: int) -> str:
    if fit >= min_fit:
        return "best"
    if fit >= min_fit - POSSIBLE_GAP:
        return "possible"
    return "long_shot"


def status_of(outcome: str, saved_job_id: uuid.UUID | None) -> str:
    if outcome == SAVED or (outcome == DUPLICATE and saved_job_id is not None):
        return "saved"
    if outcome == SKIPPED:
        return "passed"
    if outcome in (DUPLICATE, TOO_FAR, FILTERED, CLOSED):
        return "hidden"
    return "new"


def one_per_job(findings: Iterable[tuple[str, str, T]]) -> dict[str, tuple[str, T]]:
    """``url_key -> (status, payload)``: a job found more than once is listed
    once. What the user did with it wins over a later repeat (saved, then
    new, then passed, then hidden), then the newest. ``findings`` are
    ``(url_key, status, payload)``, newest first."""
    chosen: dict[str, tuple[str, T]] = {}
    for key, status, payload in findings:
        had = chosen.get(key)
        if had is None or RANK[status] < RANK[had[0]]:
            chosen[key] = (status, payload)
    return chosen


async def count_new(db: AsyncSession, user_id: uuid.UUID) -> int:
    """How many found jobs wait on the user: exactly the New count of Results
    with nothing narrowed (every run, one per job, not saved, passed or
    hidden). The nav badge, Needs you and Today all show this one number, so
    a count always matches the list it links to (spec 050). Out-of-date bot
    scores are refreshed first, as the list does (050 C); callers commit."""
    await refresh_scores(db, user_id)
    rows = (
        await db.execute(
            select(
                ScoutFinding.url_key, ScoutFinding.outcome, ScoutFinding.saved_job_id
            )
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .where(ScoutFinding.user_id == user_id)
            .order_by(ScoutFinding.created_at.desc())
            .limit(MAX_READ)
        )
    ).all()
    chosen = one_per_job((key, status_of(o, saved), None) for key, o, saved in rows)
    return sum(1 for status, _ in chosen.values() if status == "new")


async def count_new_for_you(db: AsyncSession, user_id: uuid.UUID) -> int:
    """The one "new" number (spec 082 FR-004): found jobs waiting on the
    user that are Best or Possible against their run's bar — long shots are
    never in a badge — one per job (url_key), what the user did with a job
    winning over a later repeat, as Results lists them. The nav badges,
    Needs you, Today and Claude's "waiting" all show it. Out-of-date bot
    scores are refreshed first (050 C); callers commit."""
    await refresh_scores(db, user_id)
    rows = (
        await db.execute(
            select(
                ScoutFinding.url_key,
                ScoutFinding.outcome,
                ScoutFinding.saved_job_id,
                ScoutFinding.fit_score,
                ScoutRun.criteria,
            )
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .where(ScoutFinding.user_id == user_id)
            .order_by(ScoutFinding.created_at.desc())
            .limit(MAX_READ)
        )
    ).all()
    chosen = one_per_job(
        (key, status_of(o, saved), band(fit, int((c or {}).get("min_fit", 6))))
        for key, o, saved, fit, c in rows
    )
    return sum(
        1 for status, b in chosen.values() if status == "new" and b != "long_shot"
    )


# "a; b; c" into its reasons. A "; " before "you" stays inside one reason
# ("Asks 8+ years; you have 5", "Remote, but only in ES; you're in US").
_REASON_SPLIT = re.compile(r";\s+(?!you)")


def reason_list(text: str | None, driver: str) -> list[str]:
    """A finding's ``why_fit`` or ``gaps`` as a list (spec 082 R4). A bot's
    are joined reasons; Claude's are its own sentences, kept whole."""
    text = (text or "").strip()
    if not text:
        return []
    if driver != DRIVER_BOT:
        return [text]
    return [p.strip() for p in _REASON_SPLIT.split(text) if p.strip()]


async def _copied(
    db: AsyncSession, user_id: uuid.UUID, keys: set[str]
) -> dict[str, tuple[int | None, int | None, str | None]]:
    """The postings that have a page copy, each with the pay its newest copy
    lists (min, max, period): the pay a kept job gets (spec 060)."""
    if not keys:
        return {}
    rows = await db.execute(
        select(
            ScoutCapture.url_key,
            ScoutCapture.salary_min,
            ScoutCapture.salary_max,
            ScoutCapture.salary_period,
        )
        .where(ScoutCapture.user_id == user_id, ScoutCapture.url_key.in_(keys))
        .order_by(ScoutCapture.captured_at)
    )
    # Oldest first, so the newest copy's pay is the one kept.
    return {key: (low, high, period) for key, low, high, period in rows}


async def last_run_id(db: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    """The latest run that has started (running or finished)."""
    return await db.scalar(
        select(ScoutRun.id)
        .where(ScoutRun.user_id == user_id, ScoutRun.status != RUN_QUEUED)
        .order_by(ScoutRun.created_at.desc())
        .limit(1)
    )


async def list_findings(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    run: str | None = None,
    track: uuid.UUID | None = None,
    bot: str | None = None,
    status: str = "new",
    sort: str = "fit",
    limit: int = 100,
    offset: int = 0,
) -> dict:
    """The user's findings for Results: one page of the chosen status, best
    first (or newest), with counts per group and per status. A job found by
    more than one run is listed once, as its latest finding. ``bot`` narrows
    it to one bot's runs (its id) or to Claude's ("claude"), spec 049."""
    if status not in STATUSES:
        raise HTTPException(status_code=422, detail="Unknown status")
    if sort not in ("fit", "newest"):
        raise HTTPException(status_code=422, detail="Unknown sort")
    limit = max(1, min(int(limit), MAX_LIMIT))
    offset = max(0, int(offset))
    await refresh_scores(db, user_id)
    query = (
        select(ScoutFinding, ScoutRun.criteria, SavedJob.job_listing_id)
        .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
        .outerjoin(SavedJob, SavedJob.id == ScoutFinding.saved_job_id)
        .where(ScoutFinding.user_id == user_id)
        .order_by(ScoutFinding.created_at.desc())
        .limit(MAX_READ)
    )
    if run and run != "all":
        if run == "last":
            run_id = await last_run_id(db, user_id)
        else:
            try:
                run_id = uuid.UUID(run)
            except ValueError:
                raise HTTPException(status_code=422, detail="Unknown run") from None
        if run_id is None:
            return _page([], limit, offset, status, sort)
        query = query.where(ScoutFinding.run_id == run_id)
    if track is not None:
        query = query.where(ScoutFinding.track_id == track)
    if bot == "claude":
        query = query.where(ScoutRun.bot_id.is_(None))
    elif bot:
        try:
            query = query.where(ScoutRun.bot_id == uuid.UUID(bot))
        except ValueError:
            raise HTTPException(status_code=422, detail="Unknown bot") from None
    rows = (await db.execute(query)).all()
    # The sources each job was found on (046 E: "also on Indeed").
    sources_of: dict[tuple[str, str], set[str]] = {}
    for finding, _c, _l in rows:
        if finding.company_key and finding.title_key:
            key = (finding.company_key, finding.title_key)
            sources_of.setdefault(key, set()).add(finding.source)
    # A bot run keeps one copy of a job listed by several sources; the others
    # are its "Listed twice" drops.
    repeats = await db.execute(
        select(ScoutDrop.source, ScoutDrop.company, ScoutDrop.title)
        .where(ScoutDrop.user_id == user_id, ScoutDrop.reason == "repeat")
        .order_by(ScoutDrop.created_at.desc())
        .limit(MAX_READ)
    )
    for source, company, title in repeats.all():
        key = (company_key(company), title_key(title))
        if key in sources_of:
            sources_of[key].add(source)
    # One row per job: what the user did with it wins over a later repeat
    # (saved, then new, then passed, then hidden), then the newest.
    chosen = one_per_job(
        (
            finding.url_key,
            status_of(finding.outcome, finding.saved_job_id),
            (finding, criteria or {}, listing_id),
        )
        for finding, criteria, listing_id in rows  # newest first
    )
    latest = [payload for _, payload in chosen.values()]
    latest.sort(key=lambda x: x[0].created_at, reverse=True)
    copied = await _copied(
        db, user_id, {f.url_key for f, *_ in latest if f.outcome in review.SAVEABLE}
    )
    items = []
    for f, c, listing_id in latest:
        item = _item(f, c, listing_id, copied)
        others = sources_of.get((f.company_key, f.title_key), set()) - {f.source}
        item["also_on"] = sorted(others)
        items.append(item)
    return _page(items, limit, offset, status, sort)


async def refresh_scores(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Bot results scored under older rules are scored again first (spec 050
    C), a bounded batch at a time; the caller commits. A failure never stops
    the listing: the old scores show until the next try."""
    # Imported here: the bots build on this module.
    from app.services.bots import rescore

    try:
        async with db.begin_nested():
            await rescore.refresh_stale(db, user_id)
    except Exception:  # noqa: BLE001
        logger.exception("results: scoring again failed")


def _page(items: list[dict], limit: int, offset: int, status: str, sort: str) -> dict:
    counts = {k: 0 for k in (*BANDS, *STATUSES)}
    counts["new_for_you"] = 0
    for item in items:
        counts[item["status"]] += 1
        if item["status"] == "new" and item["band"] != "long_shot":
            counts["new_for_you"] += 1
    chosen = [i for i in items if i["status"] == status]
    for item in chosen:
        counts[item["band"]] += 1
    if sort == "fit":
        # Newest first among equal scores (the list is newest first already).
        chosen.sort(key=lambda i: (BANDS.index(i["band"]), -order_key(i)))
    page = chosen[offset : offset + limit]
    more = offset + limit < len(chosen)
    return {"items": page, "counts": counts, "next": offset + limit if more else None}


def _item(f: ScoutFinding, c: dict, listing_id, copied: dict[str, tuple]) -> dict:
    min_fit = int(c.get("min_fit", 6))
    low, high, period = copied.get(f.url_key) or (None, None, None)
    return {
        "id": f.id,
        "run_id": f.run_id,
        "run_name": c.get("name", ""),
        "track_id": f.track_id,
        "source": f.source,
        "search_title": f.search_title,
        "title": f.title,
        "company": f.company,
        "location": f.location,
        "level": f.level,
        "years_asked": f.years_asked,
        "posted": f.posted,
        "salary_min": low,
        "salary_max": high,
        "salary_period": period if (low or high) else None,
        "url": f.url,
        "fit": f.fit_score,
        "claude_fit": f.claude_fit,
        "band": band(f.fit_score, min_fit),
        "min_fit": min_fit,
        "why_fit": f.why_fit,
        "gaps": f.gaps,
        # The same as lists: Why it fits and Watch out (spec 082 R4).
        "why_list": reason_list(f.why_fit, c.get("driver") or "claude"),
        "gap_list": reason_list(f.gaps, c.get("driver") or "claude"),
        "app_note": f.app_note,
        "status": status_of(f.outcome, f.saved_job_id),
        "outcome": f.outcome,
        "facts_from": f.facts_from,
        "can_save": f.outcome in review.SAVEABLE and f.url_key in copied,
        "can_save_anyway": f.url_key not in copied and review.can_save_anyway(f),
        "saved_job_id": f.saved_job_id,
        "job_listing_id": listing_id,
        "driver": c.get("driver") or "claude",
        "score_parts": f.score_parts,
        "flags": f.flags,
        "attribution": ATTRIBUTION.get(f.source),
        "skip_reason": f.skip_reason,
        "ai_note": f.ai_note,
        "ai_nudge": f.ai_nudge,
        "found_at": f.created_at,
    }


async def _finding(
    db: AsyncSession, user_id: uuid.UUID, finding_id: uuid.UUID
) -> tuple[ScoutFinding, ScoutRun]:
    row = (
        await db.execute(
            select(ScoutFinding, ScoutRun)
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .where(ScoutFinding.id == finding_id, ScoutFinding.user_id == user_id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="That job isn't in your searches")
    return row[0], row[1]


async def pass_finding(
    db: AsyncSession,
    user_id: uuid.UUID,
    finding_id: uuid.UUID,
    reason: str | None = None,
) -> dict:
    """The user passed on a new job: it leaves New and later runs skip it.
    ``reason`` is the chip they picked (046 E), for the bot to learn from."""
    finding, run = await _finding(db, user_id, finding_id)
    if finding.outcome == FILTERED:
        raise HTTPException(status_code=409, detail=review.filtered_reason(finding))
    if status_of(finding.outcome, finding.saved_job_id) != "new":
        raise HTTPException(status_code=409, detail="Only new jobs can be passed on")
    finding.outcome = SKIPPED
    finding.passed_at = datetime.now(UTC)
    finding.skip_reason = reason
    await db.flush()
    return await _one(db, user_id, finding, run)


async def restore_finding(
    db: AsyncSession, user_id: uuid.UUID, finding_id: uuid.UUID
) -> dict:
    """Undo a pass: the job is new again, as a pick, under the bar, or not
    copied, as it was found."""
    finding, run = await _finding(db, user_id, finding_id)
    if finding.outcome != SKIPPED:
        raise HTTPException(status_code=409, detail="Only passed jobs can be restored")
    min_fit = int((run.criteria or {}).get("min_fit", 6))
    if not await _copied(db, user_id, {finding.url_key}):
        finding.outcome = NO_COPY
    else:
        finding.outcome = PICKED if finding.fit_score >= min_fit else BELOW_BAR
    finding.passed_at = None
    finding.skip_reason = None
    await db.flush()
    return await _one(db, user_id, finding, run)


IN_USE = "It's in use now. Remove it from My Jobs if you want."
# Undo is for a save just made: past this, the job is the user's own.
UNDO_WINDOW = timedelta(minutes=10)


async def _in_use(
    db: AsyncSession, user_id: uuid.UUID, sj: SavedJob, finding: ScoutFinding
) -> bool:
    """Has anything happened to this saved job since it was saved? A later
    stage, an application, a résumé or letter, notes of the user's own, an
    Apply for me run, or simply time: then Undo leaves it alone."""
    found = review.found_note(finding, finding.source)
    own_notes = bool(sj.notes) and sj.notes not in (found, found + review.ANYWAY_NOTE)
    if sj.applied_at or sj.resume_id or sj.cover_letter_id or own_notes:
        return True
    created = sj.created_at
    if created is not None:
        if created.tzinfo is None:
            created = created.replace(tzinfo=UTC)
        if datetime.now(UTC) - created > UNDO_WINDOW:
            return True
    if sj.pipeline_stage_id is not None:
        first = await db.scalar(
            select(PipelineStage.id)
            .where(PipelineStage.user_id == user_id)
            .order_by(PipelineStage.sort_order)
            .limit(1)
        )
        if sj.pipeline_stage_id != first:
            return True
    run = await db.scalar(
        select(ApplyRun.id).where(ApplyRun.saved_job_id == sj.id).limit(1)
    )
    return run is not None


async def unsave_finding(
    db: AsyncSession, user_id: uuid.UUID, finding_id: uuid.UUID
) -> dict:
    """Undo a save from Results (spec 066): the job leaves My Jobs and is new
    again. Only a job this find put in My Jobs: one the user had before
    (a duplicate) stays."""
    finding, run = await _finding(db, user_id, finding_id)
    if finding.outcome != SAVED or finding.saved_job_id is None:
        raise HTTPException(
            status_code=409, detail="Only a job saved from here can be undone"
        )
    sj = await db.scalar(
        select(SavedJob).where(
            SavedJob.id == finding.saved_job_id, SavedJob.user_id == user_id
        )
    )
    if sj is not None:
        if await _in_use(db, user_id, sj, finding):
            raise HTTPException(status_code=409, detail=IN_USE)
        await db.delete(sj)
    finding.saved_job_id = None
    min_fit = int((run.criteria or {}).get("min_fit", 6))
    if not await _copied(db, user_id, {finding.url_key}):
        finding.outcome = NO_COPY
    else:
        finding.outcome = PICKED if finding.fit_score >= min_fit else BELOW_BAR
    finding.app_note = None
    await db.flush()
    return await _one(db, user_id, finding, run)


async def _one(
    db: AsyncSession, user_id: uuid.UUID, finding: ScoutFinding, run: ScoutRun
) -> dict:
    listing_id = None
    if finding.saved_job_id is not None:
        listing_id = await db.scalar(
            select(SavedJob.job_listing_id).where(SavedJob.id == finding.saved_job_id)
        )
    copied = await _copied(db, user_id, {finding.url_key})
    return _item(finding, run.criteria or {}, listing_id, copied)
