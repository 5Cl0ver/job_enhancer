"""Employers near a bot's place, found by code (spec 046 D, FR-023).

Three ways, each optional, merged and de-duplicated by website:

- **Open map data** (OpenStreetMap): the place is turned into a map point once
  (Nominatim), then businesses near it are listed per field category
  (Overpass), from ``data/fields.json`` ("healthcare" -> hospitals, clinics…).
  Their usage policies ask for an honest User-Agent, light use and caching:
  every answer is cached ``CACHE_DAYS`` per place and category (not per
  user), one request per category per run, at most ``MAX_FIELDS`` categories.
- **A search engine** (Brave Search API) for "<title> employers near <place>",
  only when the app has a key (``BRAVE_SEARCH_API_KEY``); cached the same way.
- **The user's own companies**: ones Scout found, and the company sites behind
  saved jobs and Scout's kept jobs.

Only names and websites come out. Parsing is pure and tested on recorded JSON.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import time
import uuid
import weakref
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.bots import LocalCache
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.scout import PICKED, SAVED, ScoutCompany, ScoutFinding
from app.services.bots.local.careers import ats_of
from app.services.bots.sources.base import SourceError, clean, get_json, link
from app.services.scout_companies import _key as company_key_of
from app.services.scout_companies import site_key
from app.services.scout_dedupe import is_job_site
from app.services.scout_rules.text import fold

logger = logging.getLogger(__name__)

NOMINATIM = "https://nominatim.openstreetmap.org/search"
OVERPASS = "https://overpass-api.de/api/interpreter"
BRAVE = "https://api.search.brave.com/res/v1/web/search"
CACHE_DAYS = 7
MAX_FIELDS = 2
MAX_PER_CATEGORY = 150
SEARCH_COUNT = 20
OWN_LOOK = 300
# Search radius on the map, in km: the bot's own, kept to a city's reach.
RADIUS_KM = (2, 40)
DEFAULT_KM = 15
KM_PER_MILE = 1.609344
MAP_TIMEOUT = 30.0
# Sources of a company, in the order a run prefers new ones.
MAP, SEARCH, MY_JOBS, SCOUT = "map", "search", "my_jobs", "scout"
SOURCES = (MAP, SEARCH, MY_JOBS, SCOUT)

_TAG = re.compile(r"^[a-z_:]{1,40}$")
_VALUE = re.compile(r"^(?:\*|[a-z0-9_;:-]{1,40})$")
_SPLIT = re.compile(r"\s+[|\-–—:·•]\s+")
_LISTICLE = re.compile(r"^\d|\b(?:best|top \d*|list of|near me|jobs? in)\b", re.I)


@dataclass(frozen=True)
class Company:
    name: str
    website: str | None
    source: str

    @property
    def key(self) -> str | None:
        """The website's domain (Scout's company key), or for a company whose
        "website" is its board on an applicant system, that board."""
        hit = ats_of(self.website) if self.website else None
        if hit is not None:
            parts = urlsplit(hit.url)
            first = next((s for s in parts.path.split("/") if s), "")
            board = "|".join(hit.feed) if hit.feed else f"{parts.hostname}/{first}"
            return f"{hit.system}:{board}".lower()[:255]
        return company_key_of(self.name, self.website)


# --------------------------------------------------------------------------- #
# Fields and the map (pure)
# --------------------------------------------------------------------------- #
def _fields_table() -> dict:
    from app.services.bots.local import table

    return table("fields.json")


def fields_for(titles: Iterable[str], table: dict | None = None) -> list[str]:
    """The field categories the titles belong to (best first), at most
    ``MAX_FIELDS``; the table's default when none fits."""
    table = table or _fields_table()
    words = " " + " ".join(fold(t) for t in titles if t) + " "
    hits: list[tuple[int, str]] = []
    for name, spec in (table.get("fields") or {}).items():
        n = sum(1 for w in spec.get("words") or () if fold(w) in words)
        if n:
            hits.append((n, name))
    hits.sort(key=lambda h: -h[0])
    out = [name for _, name in hits][:MAX_FIELDS]
    return out or list(table.get("default") or [])[:MAX_FIELDS]


def radius_km(radius_miles: int | None) -> int:
    if not radius_miles:
        return DEFAULT_KM
    km = round(radius_miles * KM_PER_MILE)
    return max(RADIUS_KM[0], min(RADIUS_KM[1], km))


def overpass_query(lat: float, lon: float, km: int, filters: list) -> str:
    """Named places with these tags within ``km`` of the point (tags only)."""
    around = f"(around:{km * 1000},{lat:.5f},{lon:.5f})"
    lines = []
    for pair in filters:
        if not (isinstance(pair, (list, tuple)) and len(pair) == 2):
            continue
        key, value = str(pair[0]), str(pair[1])
        if not (_TAG.match(key) and _VALUE.match(value)):
            continue
        tag = f'["{key}"]' if value == "*" else f'["{key}"="{value}"]'
        lines.append(f'  nwr{tag}["name"]{around};')
    body = "\n".join(lines)
    return f"[out:json][timeout:25];\n(\n{body}\n);\nout tags {MAX_PER_CATEGORY};"


def _website(value: Any) -> str | None:
    w = str(value or "").strip().split(";")[0].strip()
    if not w:
        return None
    if "//" not in w:
        w = f"https://{w}"
    return link(w) or None


def parse_overpass(payload: Any) -> list[Company]:
    out: list[Company] = []
    seen: set[str] = set()
    for el in (payload or {}).get("elements") or []:
        tags = el.get("tags") if isinstance(el, dict) else None
        if not isinstance(tags, dict):
            continue
        name = clean(tags.get("name"), 255)
        if not name:
            continue
        website = next(
            (
                w
                for k in ("website", "contact:website", "url", "brand:website")
                if (w := _website(tags.get(k)))
            ),
            None,
        )
        if website and is_job_site(website):
            website = None
        c = Company(name=name, website=website, source=MAP)
        key = c.key
        if key and key not in seen:
            seen.add(key)
            out.append(c)
    return out


def parse_geocode(payload: Any) -> tuple[float, float] | None:
    rows = payload if isinstance(payload, list) else []
    for row in rows[:1]:
        try:
            return float(row["lat"]), float(row["lon"])
        except (KeyError, TypeError, ValueError):
            return None
    return None


def parse_search(payload: Any) -> list[Company]:
    """Company sites among a search engine's results: job boards,
    directories and "top 10" lists left out."""
    results = ((payload or {}).get("web") or {}).get("results") or []
    out: list[Company] = []
    seen: set[str] = set()
    for r in results if isinstance(results, list) else []:
        if not isinstance(r, dict):
            continue
        url = link(r.get("url"))
        title = clean(r.get("title"), 300)
        if not url or not title:
            continue
        on_ats = ats_of(url) is not None
        if not on_ats and is_job_site(url):
            continue
        name = clean(_SPLIT.split(title)[0], 255)
        if not name or _LISTICLE.search(name):
            continue
        if on_ats:
            website = url
        else:
            parts = urlsplit(url)
            website = f"{parts.scheme}://{parts.netloc}/"
        c = Company(name=name, website=website, source=SEARCH)
        key = c.key
        if key and key not in seen:
            seen.add(key)
            out.append(c)
    return out


# --------------------------------------------------------------------------- #
# The week-long cache
# --------------------------------------------------------------------------- #
def cache_key(*parts: Any) -> str:
    key = "|".join(" ".join(str(p or "").lower().split()) for p in parts)
    if len(key) <= 255:
        return key
    return f"{key[:230]}#{hashlib.sha256(key.encode()).hexdigest()[:16]}"


async def cached(
    db: AsyncSession,
    kind: str,
    key: str,
    fetch: Callable[[], Awaitable[dict]],
    *,
    now: datetime | None = None,
) -> tuple[dict, bool]:
    """(data, from_cache). Fresh within ``CACHE_DAYS``; otherwise ``fetch``ed
    and stored. When fetching fails, a stale copy is used if there is one."""
    now = now or datetime.now(UTC)
    row = await db.scalar(
        select(LocalCache).where(LocalCache.kind == kind, LocalCache.key == key)
    )
    if row is not None:
        at = (
            row.fetched_at
            if row.fetched_at.tzinfo
            else row.fetched_at.replace(tzinfo=UTC)
        )
        if now - at < timedelta(days=CACHE_DAYS):
            return dict(row.data or {}), True
    try:
        data = await fetch()
    except SourceError:
        if row is not None:
            return dict(row.data or {}), True
        raise
    if row is None:
        row = LocalCache(id=uuid.uuid4(), kind=kind, key=key, data=data, fetched_at=now)
        try:
            async with db.begin_nested():
                db.add(row)
                await db.flush()
        except IntegrityError:  # another run stored it first
            pass
    else:
        row.data, row.fetched_at = data, now
        await db.flush()
    return data, False


# --------------------------------------------------------------------------- #
# The requests (fixed hosts, no redirects: ``get_json``)
# --------------------------------------------------------------------------- #
_sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
_clock: Callable[[], float] = time.monotonic


class Pace:
    """App-wide spacing for one public service: requests from every run (and
    every user) start at least ``gap`` seconds apart (Nominatim's policy asks
    for at most one a second; Overpass for light use)."""

    def __init__(self, gap: float):
        self.gap = gap
        self.last: float | None = None
        # One lock per event loop (a lock belongs to the loop it waits in).
        self._locks: weakref.WeakKeyDictionary = weakref.WeakKeyDictionary()

    def _lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        lock = self._locks.get(loop)
        if lock is None:
            lock = self._locks[loop] = asyncio.Lock()
        return lock

    async def wait(self) -> None:
        async with self._lock():
            if self.last is not None:
                delay = self.last + self.gap - _clock()
                if delay > 0:
                    await _sleep(delay)
            self.last = _clock()


NOMINATIM_PACE = Pace(1.0)
OVERPASS_PACE = Pace(1.0)


async def _geocode(client: httpx.AsyncClient, place: str, country: str | None) -> dict:
    params = {"q": place, "format": "jsonv2", "limit": "1"}
    if country:
        params["countrycodes"] = country.lower()
    await NOMINATIM_PACE.wait()
    point = parse_geocode(await get_json(client, NOMINATIM, params=params))
    return {"lat": point[0], "lon": point[1]} if point else {"none": True}


async def _map(client: httpx.AsyncClient, query: str) -> dict:
    await OVERPASS_PACE.wait()
    payload = await get_json(
        client, OVERPASS, method="POST", data={"data": query}, timeout=MAP_TIMEOUT
    )
    return {
        "companies": [
            {"name": c.name, "website": c.website} for c in parse_overpass(payload)
        ]
    }


async def _search(client: httpx.AsyncClient, words: str, country: str | None) -> dict:
    params = {"q": words, "count": str(SEARCH_COUNT)}
    if country:
        params["country"] = country.lower()
    payload = await get_json(
        client,
        BRAVE,
        params=params,
        headers={"X-Subscription-Token": settings.brave_search_api_key},
    )
    return {
        "companies": [
            {"name": c.name, "website": c.website} for c in parse_search(payload)
        ]
    }


def _companies(data: dict, source: str) -> list[Company]:
    out = []
    for row in data.get("companies") or []:
        if isinstance(row, dict) and row.get("name"):
            out.append(
                Company(
                    name=clean(row["name"], 255),
                    website=_website(row.get("website")),
                    source=source,
                )
            )
    return out


async def nearby(
    db: AsyncSession,
    client: httpx.AsyncClient,
    *,
    place: str,
    country: str | None,
    titles: list[str],
    radius_miles: int | None,
) -> tuple[list[Company], dict[str, Any]]:
    """Companies near the place from the map and the search engine, plus a
    note per step (how many, or why it was skipped)."""
    notes: dict[str, Any] = {}
    out: list[Company] = []
    # The map.
    try:
        point, _ = await cached(
            db,
            "geo",
            cache_key(country, place),
            lambda: _geocode(client, place, country),
        )
        if point.get("none"):
            notes[MAP] = "couldn't find the place on the map"
        else:
            km = radius_km(radius_miles)
            table = _fields_table()
            got = 0
            for name in fields_for(titles, table):
                filters = (table["fields"].get(name) or {}).get("osm") or []
                lat, lon = float(point["lat"]), float(point["lon"])
                data, _ = await cached(
                    db,
                    "map",
                    cache_key(f"{lat:.2f},{lon:.2f}", km, name),
                    lambda f=filters, la=lat, lo=lon: _map(
                        client, overpass_query(la, lo, km, f)
                    ),
                )
                found = _companies(data, MAP)
                got += len(found)
                out.extend(found)
            notes[MAP] = got
    except SourceError as exc:
        notes[MAP] = f"map data couldn't be read ({exc})"
        logger.info("local map failed status=%s", exc.status)
    # The search engine, when the app has a key.
    if not settings.brave_search_api_key:
        notes[SEARCH] = "off (no search key)"
    elif titles:
        words = f"{titles[0]} employers near {place}"
        try:
            data, _ = await cached(
                db,
                "search",
                cache_key(country, titles[0], place),
                lambda: _search(client, words, country),
            )
            found = _companies(data, SEARCH)
            notes[SEARCH] = len(found)
            out.extend(found)
        except SourceError as exc:
            notes[SEARCH] = f"search couldn't be read ({exc})"
            logger.info("local search failed status=%s", exc.status)
    return out, notes


# --------------------------------------------------------------------------- #
# The user's own companies
# --------------------------------------------------------------------------- #
def _own_site(url: str | None) -> str | None:
    """A posting link on the company's own site -> the site; None for job
    boards and applicant systems (those are feeds already)."""
    url = link(url)
    if not url or is_job_site(url) or ats_of(url) is not None:
        return None
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}/" if site_key(url) else None


async def own_companies(db: AsyncSession, user_id: uuid.UUID) -> list[Company]:
    out: list[Company] = []
    scout = await db.scalars(
        select(ScoutCompany)
        .where(ScoutCompany.user_id == user_id, ScoutCompany.website.is_not(None))
        .order_by(ScoutCompany.created_at.desc())
        .limit(OWN_LOOK)
    )
    out.extend(Company(c.name, c.website, SCOUT) for c in scout)
    saved = (
        await db.execute(
            select(
                func.coalesce(SavedJob.custom_company, JobListing.company),
                func.coalesce(SavedJob.custom_apply_url, JobListing.apply_url),
            )
            .join(JobListing, SavedJob.job_listing_id == JobListing.id)
            .where(SavedJob.user_id == user_id)
            .order_by(SavedJob.created_at.desc())
            .limit(OWN_LOOK)
        )
    ).all()
    kept = (
        await db.execute(
            select(ScoutFinding.company, ScoutFinding.url)
            .where(
                ScoutFinding.user_id == user_id,
                ScoutFinding.outcome.in_((PICKED, SAVED)),
            )
            .order_by(ScoutFinding.created_at.desc())
            .limit(OWN_LOOK)
        )
    ).all()
    for source, rows in ((MY_JOBS, saved), (SCOUT, kept)):
        for name, url in rows:
            site = _own_site(url)
            if site and clean(name, 255):
                out.append(Company(clean(name, 255), site, source))
    return out
