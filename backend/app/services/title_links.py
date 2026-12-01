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

from sqlalchemy import func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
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


def _secret() -> bytes | None:
    """The sketch's hash key (``TITLE_LINKS_KEY``, its own secret); None
    when it isn't set: then nothing is counted."""
    raw = settings.title_links_key.strip()
    return raw.encode() if raw else None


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
    db: AsyncSession,
    secret: bytes,
    field: str,
    pair: tuple[str, str],
    user_id,
    keeps: int,
    applies: int,
) -> None:
    """One statement: a new pair is inserted, a known one gets the counts
    added and the person's bit OR'ed in — two people at once never lose a
    count (Postgres ON CONFLICT; SQLite has the same clause for tests)."""
    bit = tl.user_bit(secret, str(user_id), field, *pair)
    dialect = db.get_bind().dialect.name
    insert = pg_insert if dialect == "postgresql" else sqlite_insert
    stmt = insert(TitleLink).values(
        id=uuid.uuid4(),
        field=field,
        title_a=pair[0],
        title_b=pair[1],
        keeps=keeps,
        applies=applies,
        people_sketch=bit,
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=[TitleLink.field, TitleLink.title_a, TitleLink.title_b],
        set_={
            "keeps": TitleLink.keeps + stmt.excluded.keeps,
            "applies": TitleLink.applies + stmt.excluded.applies,
            "people_sketch": TitleLink.people_sketch.op("|")(
                stmt.excluded.people_sketch
            ),
            "updated_at": func.now(),
        },
    )
    await db.execute(stmt)


async def _claim(db: AsyncSession, finding_id, old: int, new: int) -> bool:
    """Move one find from ``old`` to ``new`` only if no one else did first:
    the find whose state really changed is the one that counts."""
    result = await db.execute(
        update(ScoutFinding)
        .where(ScoutFinding.id == finding_id, ScoutFinding.linked == old)
        .values(linked=new)
        .execution_options(synchronize_session=False)
    )
    return result.rowcount == 1


async def harvest(db: AsyncSession, user_id: uuid.UUID) -> int:
    """Count the user's newly kept and applied search finds into the shared
    title links, once per job. Off (counts nothing) without
    ``TITLE_LINKS_KEY``. Returns how many links were counted."""
    secret = _secret()
    if secret is None:
        return 0
    rows = (
        await db.execute(
            select(
                ScoutFinding.id,
                ScoutFinding.title,
                ScoutFinding.search_title,
                ScoutFinding.linked,
                ScoutRun.criteria,
                SavedJob.applied_at,
            )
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
    for fid, title, search_title, linked, criteria, applied_at in rows:
        if linked == KEEP_COUNTED and applied_at is None:
            continue
        searched = tl.searched_title(title, _run_titles(criteria), search_title)
        pair = tl.link_pair(searched, title)
        if pair is None:
            await _claim(db, fid, linked, NOTHING_TO_LINK)
            continue
        applies = int(applied_at is not None)
        if not await _claim(
            db, fid, linked, APPLY_COUNTED if applies else KEEP_COUNTED
        ):
            continue  # another harvest counted it
        keeps = int(linked == 0)
        await _count(db, secret, field_of(criteria), pair, user_id, keeps, applies)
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
