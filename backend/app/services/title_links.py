"""Keeps and applies teach the bots (spec 049 G, US7, FR-011).

- ``learned``: for one résumé type, how each bot title did with the user
  (keeps, applies, title skips) and which companies they keep jobs at, plus
  the titles' search order for the next run. Read from the user's own
  findings each time; nothing extra is stored per user.
- ``harvest``: counts the user's kept and applied jobs into the shared,
  anonymous ``title_links`` (searched title → kept title), once per job.
- ``related_titles``: titles people with this title went for, from links at
  least ``K_FLOOR`` people made (for title suggestions).

The deciding is in ``bots/title_learning.py`` (pure). Logs carry counts only.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.scout import DUPLICATE, SAVED, SKIPPED, ScoutFinding, ScoutRun
from app.models.title_link import TitleLink
from app.services.bots import title_learning as tl
from app.services.scout_rules.text import fold

logger = logging.getLogger(__name__)

# Findings read per résumé type (newest first) and per harvest.
LEARN_FINDINGS = 500
HARVEST_FINDINGS = 200
# ``ScoutFinding.linked`` states.
KEEP_COUNTED = 1
APPLY_COUNTED = 3
NOTHING_TO_LINK = 4
_FALLBACK_KEY = b"job-enhancer-title-links"


def _secret() -> bytes:
    """The sketch's hash key: a server secret when one is set."""
    raw = settings.notify_secret or settings.mail_enc_key
    return raw.encode() if raw else _FALLBACK_KEY


def field_of(criteria: dict | None) -> str:
    """The searcher's field for shared links: the résumé type's field when
    the run knows it, else "" (one shared pool)."""
    track = (criteria or {}).get("track") or {}
    return fold(str(track.get("field") or ""))[:80]


def _run_titles(criteria: dict | None) -> list[str]:
    c = criteria or {}
    track = c.get("track") or {}
    return [
        *(c.get("search_titles") or []),
        *(track.get("titles") or []),
        *(track.get("related") or []),
    ]


async def learned(
    db: AsyncSession,
    user_id: uuid.UUID,
    track: ResumeTrack,
    titles: Sequence[str],
    *,
    own: Sequence[str] = (),
    slots: int = 3,
    round_no: int = 0,
) -> dict:
    """The snapshot a bot run keeps (``title_learning.snapshot``): the titles'
    search order and the tallies behind it."""
    rows = (
        await db.execute(
            select(
                ScoutFinding.title,
                ScoutFinding.company,
                ScoutFinding.outcome,
                ScoutFinding.saved_job_id,
                ScoutFinding.skip_reason,
                ScoutFinding.search_title,
                SavedJob.applied_at,
            )
            .outerjoin(SavedJob, SavedJob.id == ScoutFinding.saved_job_id)
            .where(
                ScoutFinding.user_id == user_id,
                ScoutFinding.track_id == track.id,
                ScoutFinding.outcome.in_((SAVED, DUPLICATE, SKIPPED)),
            )
            .order_by(ScoutFinding.created_at.desc())
            .limit(LEARN_FINDINGS)
        )
    ).all()
    outcomes = [
        tl.Outcome(
            title=title or "",
            company=company or "",
            kept=saved_id is not None and outcome in (SAVED, DUPLICATE),
            applied=saved_id is not None and applied_at is not None,
            skipped=outcome == SKIPPED,
            skip_reason=reason,
            searched=searched,
        )
        for title, company, outcome, saved_id, reason, searched, applied_at in rows
    ]
    by_title, by_company = tl.tally(outcomes, titles)
    order = tl.order_titles(titles, by_title, own=own, slots=slots, round_no=round_no)
    return tl.snapshot(order, by_title, by_company)


async def _count(
    db: AsyncSession, field: str, pair: tuple[str, str], user_id, keeps: int, applies
) -> None:
    bit = tl.user_bit(_secret(), str(user_id), field, *pair)
    for _ in range(2):  # a new pair another user made at the same time: retry
        row = await db.scalar(
            select(TitleLink).where(
                TitleLink.field == field,
                TitleLink.title_a == pair[0],
                TitleLink.title_b == pair[1],
            )
        )
        if row is not None:
            row.keeps += keeps
            row.applies += applies
            row.people_sketch = int(row.people_sketch or 0) | bit
            return
        try:
            async with db.begin_nested():
                db.add(
                    TitleLink(
                        id=uuid.uuid4(),
                        field=field,
                        title_a=pair[0],
                        title_b=pair[1],
                        keeps=keeps,
                        applies=applies,
                        people_sketch=bit,
                    )
                )
            return
        except IntegrityError:
            continue


async def harvest(db: AsyncSession, user_id: uuid.UUID) -> int:
    """Count the user's newly kept and applied search finds into the shared
    title links, once per job. Returns how many links were counted."""
    rows = (
        await db.execute(
            select(ScoutFinding, ScoutRun.criteria, SavedJob.applied_at)
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .join(SavedJob, SavedJob.id == ScoutFinding.saved_job_id)
            .where(
                ScoutFinding.user_id == user_id,
                ScoutFinding.outcome == SAVED,
                ScoutFinding.linked.in_((0, KEEP_COUNTED)),
            )
            .order_by(ScoutFinding.created_at.desc())
            .limit(HARVEST_FINDINGS)
        )
    ).all()
    counted = 0
    for finding, criteria, applied_at in rows:
        if finding.linked == KEEP_COUNTED and applied_at is None:
            continue
        searched = tl.searched_title(
            finding.title, _run_titles(criteria), finding.search_title
        )
        pair = tl.link_pair(searched, finding.title)
        if pair is None:
            finding.linked = NOTHING_TO_LINK
            continue
        keeps = int(finding.linked == 0)
        applies = int(applied_at is not None)
        await _count(db, field_of(criteria), pair, user_id, keeps, applies)
        finding.linked = APPLY_COUNTED if applies else KEEP_COUNTED
        counted += 1
    await db.flush()
    if counted:
        logger.info("title links counted n=%d", counted)
    return counted


async def related_titles(
    db: AsyncSession,
    title: str,
    field: str | None = None,
    min_count: int = 1,
    limit: int = 10,
) -> list[str]:
    """Titles people with ``title`` kept or applied to, from shared links at
    least ``K_FLOOR`` people made (``title_learning.related_from_links``)."""
    want = tl.clean_title(title)
    if not want:
        return []
    q = select(TitleLink).where(
        or_(TitleLink.title_a == want, TitleLink.title_b == want)
    )
    if field is not None:
        q = q.where(TitleLink.field == field)
    links = [
        tl.Link(r.field, r.title_a, r.title_b, r.keeps, r.applies, r.people_sketch)
        for r in await db.scalars(q.limit(500))
    ]
    return tl.related_from_links(title, field, min_count, links=links, limit=limit)
