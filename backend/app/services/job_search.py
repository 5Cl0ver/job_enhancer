"""Job search + aggregation service.

Fetches from pluggable job **sources** (``app/services/sources/``), deduplicates
across them, persists to the shared ``job_listings`` pool, and serves paginated,
filtered results from the DB. This module is source-agnostic — new boards are
added as adapters in the sources package, not here.

See docs/job-data-architecture.md for the ingestion-vs-search design.
"""

import asyncio
import logging
import re
import time
import uuid
from contextlib import suppress
from datetime import UTC, datetime
from functools import cache
from typing import Any

import httpx
from sqlalchemy import Select, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from app.config import settings
from app.models.job_listing import JobListing
from app.models.user import User
from app.schemas.job import JobListingSchema, JobSearchResponse, PaginatedMeta
from app.services import allowance
from app.services.dedup import is_duplicate, job_content_hash, normalize
from app.services.scout_rules import place as place_mod
from app.services.scout_rules.facts import Criteria
from app.services.scout_rules.text import table
from app.services.sources import get_sources
from app.services.sources.base import web_url

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Persistence (dedup + upsert)
# ---------------------------------------------------------------------------


async def _upsert_listing(db: AsyncSession, data: dict[str, Any]) -> uuid.UUID | None:
    """Insert a job listing if not already present (exact or fuzzy duplicate).

    Returns the listing's id (existing or new), or None for a fuzzy duplicate.
    A re-seen listing is refreshed with one ``UPDATE … RETURNING id`` — the row
    (and its description) is never read back.
    """
    # Every feed's link goes through here: only web addresses (spec 040).
    # And no feed's junk number in front of the company (069 A).
    data = {
        **data,
        "apply_url": web_url(data.get("apply_url")),
        "company": data.get("company"),
    }
    title_norm = normalize(data["title"])
    company_norm = normalize(data["company"])
    location_norm = normalize(data["location"])
    content_hash = job_content_hash(title_norm, company_norm, location_norm)

    # Exact duplicate via content_hash: re-seen in a source feed, so it's alive.
    existing_id = await db.scalar(
        update(JobListing)
        .where(JobListing.content_hash == content_hash)
        .values(refreshed_at=datetime.now(UTC), is_expired=False)
        .returning(JobListing.id)
        .execution_options(synchronize_session=False)
    )
    if existing_id is not None:
        return existing_id

    # Check fuzzy duplicate
    if await is_duplicate(db, title_norm, company_norm):
        return None

    listing = JobListing(
        id=uuid.uuid4(),
        content_hash=content_hash,
        title_normalized=title_norm,
        company_normalized=company_norm,
        **data,
    )
    db.add(listing)
    try:
        await db.flush()
    except Exception as exc:
        # Unique constraint violation on concurrent insert — treat as duplicate
        logger.debug("Upsert conflict (concurrent insert): %s", exc)
        await db.rollback()
        return None
    return listing.id


# ---------------------------------------------------------------------------
# Filtered query (shared by search + saved-search feeds)
# ---------------------------------------------------------------------------

# Title markers used for the experience-level filter (FR-003). Sources don't
# expose a reliable seniority field, so we classify by title keywords.
_SENIOR_MARKERS = [
    "senior",
    "sr.",
    "sr ",
    "lead ",
    "principal",
    "staff ",
    "head of",
    "director",
]
_JUNIOR_MARKERS = ["junior", "jr.", "jr ", "entry", "intern", "graduate", "trainee"]


# What was typed (new-user UX test 2026-12-09: "IT help desk" in "Portland
# OR" found none of the 48 Portland jobs, stored as "Portland, OR"): every
# word, in any order, and a place however either side writes it.

# Words that say nothing about the job ("manager OF operations").
_FILLER_WORDS = {
    "a",
    "an",
    "and",
    "at",
    "for",
    "in",
    "of",
    "on",
    "or",
    "the",
    "to",
    "&",
}


def _search_words(q: str) -> list[str]:
    """The words typed, lowercased: "IT help desk" → ["it", "help", "desk"].
    Keeps "c++", "c#", ".net", "node.js", "r&d" and "women's" whole; drops
    filler."""
    words = [w.strip("&'’").rstrip(".") for w in re.split(r"[^\w+#.&'’]+", q.lower())]
    return [w for w in words if w and w not in _FILLER_WORDS]


def _spaced(column: Any) -> Any:
    """A column as " words between spaces ", lowercased, punctuation as
    spaces, so a short word is matched whole ("QA" in "QA Engineer (Remote)",
    never in "Aquatics"; "OR" in "Portland, OR, US")."""
    text = func.lower(column)
    for mark in "/,-()|:.\n\r\t":
        text = func.replace(text, mark, " ")
    return " " + text + " "


def _word_in(column: Any, word: str) -> "ColumnElement[bool]":
    """A word of one or two letters ("IT", "QA", "HR") whole; longer ones
    anywhere ("desk" in "Helpdesk")."""
    if len(word) <= 2:
        return _spaced(column).like(f"% {word} %")
    return column.ilike(f"%{word}%")


def _words_clause(q: str) -> "ColumnElement[bool]":
    """Every word typed is in the title or description, in any order: "IT help
    desk" finds "Help Desk Technician (IT)"."""
    from sqlalchemy import and_

    words = _search_words(q)
    if not words:  # only filler: the phrase as typed
        return JobListing.title.ilike(f"%{q}%") | JobListing.description.ilike(f"%{q}%")
    return and_(
        *(
            _word_in(JobListing.title, w) | _word_in(JobListing.description, w)
            for w in words
        )
    )


def title_first(q: str) -> Any:
    """0 when every word typed is in the title, else 1: those jobs first."""
    from sqlalchemy import and_, case

    words = _search_words(q)
    if not words:
        return case((JobListing.title.ilike(f"%{q}%"), 0), else_=1)
    return case((and_(*(_word_in(JobListing.title, w) for w in words)), 0), else_=1)


@cache
def _states() -> tuple[dict[str, tuple[str, ...]], dict[str, str]]:
    """State and province abbreviations ("or") with their names ("oregon"),
    and each name with its abbreviation, from the bots' place table (US,
    Canada, Australia)."""
    data = table("regions.json")
    names: dict[str, list[str]] = {}
    for country in data["abbreviations"]:
        for abbr, said in data["states"].get(country, {}).items():
            names.setdefault(abbr.lower(), []).extend(said)
    by_name = {name: abbr for abbr, said in names.items() for name in said}
    return {abbr: tuple(said) for abbr, said in names.items()}, by_name


def _place_parts(location: str) -> tuple[list[str], str | None]:
    """A place as typed → its city words and its state's abbreviation, when
    it ends in one: "Portland OR", "Portland, OR 97201" and "Portland,
    Oregon" are all (["portland"], "or"). No state named: (words, None)."""
    words = [w for w in re.split(r"[^\w]+", location.lower()) if w]
    while words and words[-1].isdigit():  # a ZIP code
        words.pop()
    abbrs, by_name = _states()
    for n in range(min(4, len(words)), 0, -1):
        name = " ".join(words[-n:])
        if name in by_name:
            return words[:-n], by_name[name]
    if words and words[-1] in abbrs:
        return words[:-1], words[-1]
    return words, None


def _place_clause(location: str) -> "ColumnElement[bool]":
    """Jobs in the place typed: the city's words, and the state as a whole
    word ("Portland, OR", "Portland, OR, US", "Portland OR") or by name
    ("Portland, Oregon"). Written just as it's stored ("Washington, D.C."):
    always found."""
    from sqlalchemy import and_, or_

    as_typed = JobListing.location.ilike(f"%{location.strip()}%")
    city, abbr = _place_parts(location)
    if abbr is None:
        return as_typed
    state = or_(
        _spaced(JobListing.location).like(f"% {abbr} %"),
        *(JobListing.location.ilike(f"%{name}%") for name in _states()[0][abbr]),
    )
    parsed = and_(state, *(JobListing.location.ilike(f"%{w}%") for w in city))
    # A bare "OR" as typed is in "Portland, ME": only the state counts.
    return parsed if location.strip().lower() == abbr else or_(as_typed, parsed)


def _experience_clause(experience: str) -> "ColumnElement[bool]":
    """SQLAlchemy filter clause for entry/mid/senior title classification."""
    from sqlalchemy import and_, not_, or_

    senior = or_(*[JobListing.title.ilike(f"%{m}%") for m in _SENIOR_MARKERS])
    junior = or_(*[JobListing.title.ilike(f"%{m}%") for m in _JUNIOR_MARKERS])

    if experience == "senior":
        return senior
    if experience == "entry":
        return not_(senior)
    # mid: no explicit seniority marker either way
    return and_(not_(senior), not_(junior))


def build_listing_query(
    q: str | None = None,
    location: str | None = None,
    remote_only: bool = False,
    salary_min: int | None = None,
    salary_max: int | None = None,
    experience: str | None = None,
    job_type: str | None = None,
) -> Select[tuple[JobListing]]:
    """Filtered SELECT over non-expired listings (shared by search + feeds)."""
    stmt = select(JobListing).where(JobListing.is_expired.is_(False))

    if q:
        stmt = stmt.where(_words_clause(q))
    if location:
        stmt = stmt.where(_place_clause(location))
    if remote_only:
        stmt = stmt.where(JobListing.is_remote.is_(True))
    if salary_min is not None:
        stmt = stmt.where(JobListing.salary_min >= salary_min)
    if salary_max is not None:
        # Range overlap: exclude jobs whose floor already exceeds the cap
        stmt = stmt.where(
            (JobListing.salary_min <= salary_max) | (JobListing.salary_min.is_(None))
        )
    if experience:
        stmt = stmt.where(_experience_clause(experience))
    if job_type:
        stmt = stmt.where(JobListing.job_type == job_type)
    return stmt


# ---------------------------------------------------------------------------
# Aggregation (ingest from sources) + paginated search
# ---------------------------------------------------------------------------


async def _ingest_live(
    db: AsyncSession,
    q: str,
    location: str | None,
    page: int,
    page_size: int,
    sources: frozenset[str],
    who: "User | allowance._System | None" = None,
) -> None:
    """Fetch the selected sources in parallel and upsert them into the pool.
    JSearch only for someone the shared month allows (spec 019); with no one
    named, never."""
    if "jsearch" in sources and (
        who is None
        or not settings.jsearch_api_key
        or not await allowance.jsearch_take(db, who)
    ):
        sources = sources - {"jsearch"}
    active = get_sources(sources)
    if not active:
        return
    async with httpx.AsyncClient() as client:
        raw_lists = await asyncio.gather(
            *(source.fetch(client, q, location, page, page_size) for source in active)
        )
    for source, raw_list in zip(active, raw_lists, strict=True):
        for raw in raw_list:
            item = source.parse(raw)
            if item:
                await _upsert_listing(db, item)
    await db.commit()


#: How many matching listings the country rule reads at most (ids and places
#: only), newest first among equally good titles.
MAX_PLACE_READ = 3000


def place_fits(
    location: str | None, is_remote: bool, country: str
) -> bool | str | None:
    """A listing's place against a country (spec 082 R3), as the bots read
    it: False when every place it names is outside, None when it can't be
    read; "unclear" (kept, marked "Place unclear") when it names a place
    that can't be told."""
    read = place_mod.read_place(location, country)
    if read.mode == place_mod.UNKNOWN and is_remote:
        read = place_mod.PlaceRead(
            place_mod.REMOTE, read.spots, read.regions, read.worldwide
        )
    ok = place_mod.fits(read, Criteria(country=country)).ok
    return "unclear" if ok is None and read.unreadable else ok


async def _in_country(
    db: AsyncSession, stmt: Select, q: str, country: str, page: int, page_size: int
) -> tuple[int, list[JobListing], set[uuid.UUID]]:
    """(total, page rows, unclear ids) of the listings that fit the country.
    The places are read in Python, so the order and the count are worked out
    from every match's id and place first."""
    rows = (
        await db.execute(
            stmt.with_only_columns(
                JobListing.id, JobListing.location, JobListing.is_remote
            )
            .order_by(title_first(q), JobListing.posted_at.desc().nullslast())
            .limit(MAX_PLACE_READ)
        )
    ).all()
    seen: dict[tuple[str, bool], bool | str | None] = {}
    kept: list[uuid.UUID] = []
    unclear: set[uuid.UUID] = set()
    for listing_id, location, is_remote in rows:
        key = (location or "", bool(is_remote))
        if key not in seen:
            seen[key] = place_fits(location, bool(is_remote), country)
        if seen[key] is False:
            continue
        kept.append(listing_id)
        if seen[key] == "unclear":
            unclear.add(listing_id)
    ids = kept[(page - 1) * page_size : page * page_size]
    found: dict[uuid.UUID, JobListing] = {}
    if ids:
        listed = await db.scalars(select(JobListing).where(JobListing.id.in_(ids)))
        found = {r.id: r for r in listed}
    return len(kept), [found[i] for i in ids if i in found], unclear


async def _query_page(
    db: AsyncSession,
    q: str,
    location: str | None,
    remote_only: bool,
    salary_min: int | None,
    salary_max: int | None,
    experience: str | None,
    job_type: str | None,
    page: int,
    page_size: int,
    country: str | None = None,
) -> JobSearchResponse:
    """Filtered, paginated read from the shared pool: jobs with every word in
    the title first, then newest first. With a ``country``, jobs whose named
    places are all outside it are left out (spec 082 R3)."""
    stmt = build_listing_query(
        q=q,
        location=location,
        remote_only=remote_only,
        salary_min=salary_min,
        salary_max=salary_max,
        experience=experience,
        job_type=job_type,
    )
    if country:
        total, rows, unclear = await _in_country(db, stmt, q, country, page, page_size)
        results = []
        for r in rows:
            out = JobListingSchema.model_validate(r)
            out.place_unclear = r.id in unclear
            results.append(out)
        return JobSearchResponse(
            results=results,
            meta=PaginatedMeta(
                page=page,
                page_size=page_size,
                total=total,
                total_pages=max(1, -(-total // page_size)),
            ),
            country=country,
        )

    count_stmt = stmt.with_only_columns(func.count()).order_by(None)
    total = (await db.scalar(count_stmt)) or 0

    offset = (page - 1) * page_size
    stmt = (
        stmt.order_by(title_first(q), JobListing.posted_at.desc().nullslast())
        .offset(offset)
        .limit(page_size)
    )
    rows = (await db.execute(stmt)).scalars().all()

    total_pages = max(1, -(-total // page_size))  # ceiling division
    return JobSearchResponse(
        results=[JobListingSchema.model_validate(r) for r in rows],
        meta=PaginatedMeta(
            page=page,
            page_size=page_size,
            total=total,
            total_pages=total_pages,
        ),
    )


# When each search last fetched live because nothing was here yet (per
# process): a search with no results, refetched on every tab switch, doesn't
# hit the job boards each time.
_EMPTY_FETCHED: dict[tuple[str, str], float] = {}
_EMPTY_EVERY_S = 600


def _first_look(q: str, location: str | None) -> bool:
    key = (q.strip().lower(), (location or "").strip().lower())
    now = time.monotonic()
    if now - _EMPTY_FETCHED.get(key, -_EMPTY_EVERY_S) < _EMPTY_EVERY_S:
        return False
    if len(_EMPTY_FETCHED) > 5000:
        _EMPTY_FETCHED.clear()
    _EMPTY_FETCHED[key] = now
    return True


async def aggregate_and_deduplicate(
    db: AsyncSession,
    q: str,
    location: str | None = None,
    remote_only: bool = False,
    salary_min: int | None = None,
    salary_max: int | None = None,
    experience: str | None = None,
    job_type: str | None = None,
    page: int = 1,
    page_size: int = 20,
    refresh: bool = False,
    sources: frozenset[str] = frozenset({"adzuna", "jsearch", "remotive", "jobicy"}),
    user: User | None = None,
    country: str | None = None,
) -> JobSearchResponse:
    """Cache-first job search.

    Reads from the shared pool (fast). Fetches live from external sources ONLY
    when ``refresh`` is requested or the pool has nothing for this query — keeping
    the request path fast and reserving API budgets for scheduled ingestion.
    See docs/job-data-architecture.md.

    With a ``user`` (an interactive search), Refresh spends one of their live
    searches today and may use JSearch (spec 019). Over the allowance, the
    results come from the pool only, with ``live`` false and a note; searching
    never errors. A search with nothing here yet fetches the free sources
    once, spending nothing.

    With a ``country`` (spec 082 R3), jobs whose named places are all outside
    it are left out, and those whose place can't be read are marked.
    """
    result = await _query_page(
        db,
        q,
        location,
        remote_only,
        salary_min,
        salary_max,
        experience,
        job_type,
        page,
        page_size,
        country,
    )
    spent: str | None = None
    if refresh and user is not None:
        # Refresh live: one of this person's live searches today (spec 019).
        try:
            user_id = user.id
            spent = await allowance.spend(db, user, "live_search")
        except allowance.AllowanceExceeded as over:
            result.live = False
            result.note = (
                f"You've used today's {over.limit} live searches, so these are "
                "jobs already in the app. Live searches come back at midnight "
                "(Pacific)."
            )
            return result
        try:
            await _ingest_live(db, q, location, page, page_size, sources, user)
        except BaseException:  # nothing fetched: give the live search back
            user_id = user.id
            with suppress(Exception):
                await db.rollback()
            await allowance.refund(
                db, user_id, "live_search", allowance.period_for("live_search")
            )
            raise
    elif refresh or (
        result.meta.total == 0
        and _first_look(q, location)
        and (user is None or await allowance.take_auto_fetch(db, user))
    ):
        # A scheduled refresh, or nothing here yet for this search: the free
        # sources only (never JSearch), no live search spent, at most every 10
        # minutes for the same search and 30 a day for one person.
        await _ingest_live(db, q, location, page, page_size, sources, None)
    else:
        return result
    fresh = await _query_page(
        db,
        q,
        location,
        remote_only,
        salary_min,
        salary_max,
        experience,
        job_type,
        page,
        page_size,
        country,
    )
    if spent is not None and fresh.meta.total == 0:
        # Nothing live either: the live search is given back, and said so
        # (new-user UX test 2026-12-09).
        await allowance.refund(db, user_id, "live_search", spent)
        fresh.note = (
            "The job sites had nothing for this search either, so it didn't use "
            "one of your live searches. Try fewer words or a wider place."
        )
    return fresh


# ---------------------------------------------------------------------------
# Scheduled background ingestion (populate the pool off the request path)
# ---------------------------------------------------------------------------

#: Common searches used to keep the pool broadly populated across many fields
#: (keyword sources). Deliberately not tech-only — this is a general job app.
CURATED_QUERIES = [
    "software engineer",
    "web developer",
    "data analyst",
    "product manager",
    "graphic designer",
    "marketing manager",
    "sales representative",
    "customer support",
    "accountant",
    "registered nurse",
    "project manager",
    "writer",
]

#: Keyword-searchable sources run per curated query. JSearch is excluded — its
#: ~200/month free quota is too small for a scheduled fan-out.
_INGEST_QUERY_SOURCES = frozenset({"adzuna", "remotive", "jobicy"})

#: Feed sources (no keyword search) fetched once per run.
_INGEST_FEED_SOURCES = frozenset({"themuse", "remoteok"})


async def ingest_curated_jobs(
    session_factory: async_sessionmaker[AsyncSession],
) -> int:
    """Populate the shared job pool in the background (cache-first search).

    Runs each curated query through the keyword sources and pulls the feed
    sources once, deduplicating everything into ``job_listings``. This moves API
    fetching OFF the user's request path so searches read a fast, pre-populated
    DB. Runs on a schedule via APScheduler; see docs/job-data-architecture.md.
    """
    query_sources = get_sources(_INGEST_QUERY_SOURCES)
    feed_sources = get_sources(_INGEST_FEED_SOURCES)

    async with session_factory() as db, httpx.AsyncClient() as client:
        before = await db.scalar(select(func.count()).select_from(JobListing)) or 0

        # Keyword sources: one pass per curated query
        for query in CURATED_QUERIES:
            if not query_sources:
                break
            raw_lists = await asyncio.gather(
                *(s.fetch(client, query, None, 1, 50) for s in query_sources)
            )
            for source, raw_list in zip(query_sources, raw_lists, strict=True):
                for raw in raw_list:
                    item = source.parse(raw)
                    if item:
                        await _upsert_listing(db, item)
            await db.commit()

        # Feed sources: fetched once (query is ignored by these sources)
        for source in feed_sources:
            for raw in await source.fetch(client, "", None, 1, 50):
                item = source.parse(raw)
                if item:
                    await _upsert_listing(db, item)
            await db.commit()

        after = await db.scalar(select(func.count()).select_from(JobListing)) or 0

    new_count = after - before
    logger.info(
        "Curated ingest: %d new listing(s) added (pool now %d)", new_count, after
    )
    return new_count


# ---------------------------------------------------------------------------
# Listing freshness / expiry (scheduled)
# ---------------------------------------------------------------------------

#: Listings not seen in any source feed for this long are marked expired.
EXPIRY_STALE_DAYS = 30


async def mark_expired_listings(
    session_factory: async_sessionmaker[AsyncSession],
) -> int:
    """Mark listings expired when past `expires_at` or stale (spec Edge Case).

    Saved jobs and tracking data are preserved — expired listings simply
    drop out of search/feeds and show a "Listing expired" badge.
    Runs daily via APScheduler.
    """
    from datetime import timedelta

    from sqlalchemy import or_, update

    now = datetime.now(UTC)
    stale_cutoff = now - timedelta(days=EXPIRY_STALE_DAYS)

    async with session_factory() as db:
        result = await db.execute(
            update(JobListing)
            .where(
                JobListing.is_expired.is_(False),
                or_(
                    JobListing.expires_at.is_not(None) & (JobListing.expires_at < now),
                    JobListing.refreshed_at < stale_cutoff,
                ),
            )
            .values(is_expired=True)
        )
        await db.commit()

    count = result.rowcount or 0
    if count:
        logger.info("Marked %d listing(s) as expired", count)
    return count
