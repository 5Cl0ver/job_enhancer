"""One interface for every server source a job bot reads (spec 046, FR-013).

A source turns a ``Query`` into ``Item``s:

- ``parse(payload, query)`` is pure: the source's JSON in, items out. Tests run
  it on recorded JSON fixtures, never the network.
- ``fetch(client, query)`` makes the request(s) and parses. It raises
  ``SourceError`` when the source can't be read (the engine retries, records
  the site's health and moves on: one source failing never stops a run).
- ``open(client, item)`` returns the item with its full posting, for sources
  whose list shows only rows (SmartRecruiters, Workday). The default returns
  the item as it is.

Every request names the app honestly (no made-up browser user agent).
"""

from __future__ import annotations

import html as html_lib
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

import httpx

from app.services.scout_rules import Posting, RowFacts
from app.services.sources.base import web_url
from app.version import api_version

FEED = "feed"
API = "api"
# Seconds a single request may take.
TIMEOUT = 15.0
# The most items one fetch returns (a big company's feed can list thousands).
MAX_ITEMS = 500
USER_AGENT = (
    f"JobEnhancerBot/{api_version()} "
    "(job search for one person; +https://github.com/5Cl0ver/job_enhancer)"
)

_TAG = re.compile(r"<[^>]+>")
_BLOCK = re.compile(r"</?(?:p|div|br|li|ul|ol|h[1-6]|tr|section)\b[^>]*>", re.I)
_SPACES = re.compile(r"[ \t\r\f\v]+")
_LINES = re.compile(r"\n\s*\n+")


class SourceError(Exception):
    """A source couldn't be read. ``retry``: worth trying again soon (a time
    out, a 429 or a 5xx); ``status``: the HTTP status when there was one."""

    def __init__(self, message: str, *, retry: bool = False, status: int | None = None):
        super().__init__(message)
        self.retry = retry
        self.status = status


@dataclass(frozen=True)
class Query:
    """What to look for. Feeds read one company's whole list (``board``);
    APIs search ``titles`` around ``location``."""

    titles: tuple[str, ...] = ()
    location: str | None = None
    country: str | None = None
    remote: str = "any"
    posted_within_days: int | None = None
    board: str = ""
    company: str = ""
    limit: int = 100


@dataclass(frozen=True)
class Item:
    """One job from a source. ``text`` is the posting's words; ``full`` says
    it's the whole posting (feeds), not a snippet (most APIs)."""

    source: str
    source_id: str
    title: str
    company: str
    url: str
    place: str = ""
    pay: str = ""
    posted: datetime | str | None = None
    level: str | None = None
    text: str = ""
    full: bool = False
    is_remote: bool = False
    salary_min: int | None = None
    salary_max: int | None = None
    # "yearly" / "hourly" (what a saved job can hold); None for anything else.
    salary_period: str | None = None
    job_type: str | None = None
    # Credit the source asks for ("Jobs by Adzuna").
    attribution: str | None = None
    # Where ``open`` reads the full posting (source-specific).
    ref: str | None = None
    extra: dict = field(default_factory=dict, compare=False)

    @property
    def site(self) -> str:
        return (urlsplit(self.url).hostname or "").removeprefix("www.")

    def row(self) -> RowFacts:
        return RowFacts(
            title=self.title,
            company=self.company,
            place=self.place,
            pay=self.pay,
            posted=self.posted,
            level=self.level,
            url=self.url,
            site=self.site,
            is_remote=self.is_remote,
        )

    def posting(self) -> Posting:
        row = self.row()
        fields = {k: getattr(row, k) for k in RowFacts.__dataclass_fields__}
        return Posting(**fields, text=self.text)

    def with_posting(self, **changes: Any) -> Item:
        return replace(self, **changes)


class Source(ABC):
    """A server source. Subclasses set ``name``, ``kind`` and ``label``."""

    name: str = ""
    kind: str = FEED
    label: str = ""
    attribution: str | None = None
    timeout: float = TIMEOUT
    # Can ``open`` add a posting's full text?
    opens: bool = False
    # Tries per request (with backoff on time outs, 429 and 5xx). A source
    # whose every request is paid from an allowance tries once.
    tries: int = 3

    @abstractmethod
    def parse(self, payload: Any, query: Query) -> list[Item]:
        """Items from the source's JSON. Pure."""

    @abstractmethod
    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        """Read the source. Raises ``SourceError``."""

    def ready(self, query: Query) -> str | None:
        """Why this source can't be used for this search (no key, another
        country…), or None."""
        return None

    async def open(self, client: httpx.AsyncClient, item: Item) -> Item:
        return item


# --------------------------------------------------------------------------- #
# Helpers shared by the sources
# --------------------------------------------------------------------------- #
async def get_json(
    client: httpx.AsyncClient,
    url: str,
    *,
    method: str = "GET",
    timeout: float = TIMEOUT,
    **kwargs: Any,
) -> Any:
    """One request, its JSON. Raises ``SourceError`` (retry on time outs,
    network errors, 429 and 5xx)."""
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    headers.update(kwargs.pop("headers", None) or {})
    try:
        # Never follow a redirect: a source's answer comes from its own host
        # (a redirect could point the server at any address, even inside).
        resp = await client.request(
            method,
            url,
            headers=headers,
            timeout=timeout,
            follow_redirects=False,
            **kwargs,
        )
    except httpx.TimeoutException as exc:
        raise SourceError("timed out", retry=True) from exc
    except httpx.HTTPError as exc:
        raise SourceError("couldn't connect", retry=True) from exc
    if resp.status_code == 429 or resp.status_code >= 500:
        raise SourceError(
            f"answered {resp.status_code}", retry=True, status=resp.status_code
        )
    if 300 <= resp.status_code < 400:
        raise SourceError(
            f"sent elsewhere ({resp.status_code}); not followed",
            status=resp.status_code,
        )
    if resp.status_code >= 400:
        raise SourceError(f"answered {resp.status_code}", status=resp.status_code)
    try:
        return resp.json()
    except ValueError as exc:
        raise SourceError("didn't answer with JSON") from exc


def plain(raw: str | None) -> str:
    """HTML (escaped or not) to plain text with its paragraphs kept."""
    text = html_lib.unescape(raw or "")
    if "<" in text:
        text = _BLOCK.sub("\n", text)
        text = _TAG.sub(" ", text)
        text = html_lib.unescape(text)
    lines = [_SPACES.sub(" ", line).strip() for line in text.splitlines()]
    return _LINES.sub("\n\n", "\n".join(lines)).strip()


def clean(value: Any, limit: int = 500) -> str:
    return " ".join(str(value or "").split())[:limit]


def link(value: Any) -> str:
    return web_url(value)


_PERIODS = {
    "year": "year",
    "yearly": "year",
    "annual": "year",
    "annually": "year",
    "per_year": "year",
    "per-year-salary": "year",
    "month": "month",
    "monthly": "month",
    "per_month": "month",
    "per-month-salary": "month",
    "week": "week",
    "weekly": "week",
    "per_week": "week",
    "day": "day",
    "daily": "day",
    "per_day": "day",
    "hour": "hour",
    "hourly": "hour",
    "per_hour": "hour",
    "per-hour-wage": "hour",
}


def period_of(value: Any) -> str | None:
    key = str(value or "").strip().lower().replace(" ", "_")
    return _PERIODS.get(key)


def pay_text(
    low: Any, high: Any, currency: Any, period: Any
) -> tuple[str, int | None, int | None, str | None]:
    """A source's structured pay as words the brain reads ("USD 60,000 -
    80,000 per year"), plus what a saved job holds (min, max, "yearly" /
    "hourly" or None)."""

    def num(v: Any) -> float | None:
        try:
            n = float(v)
        except (TypeError, ValueError):
            return None
        return n if n > 0 else None

    lo, hi = num(low), num(high)
    if lo is None and hi is None:
        return "", None, None, None
    per = period_of(period)
    cur = clean(currency, 3).upper() if currency else ""
    amounts = " - ".join(
        f"{v:,.0f}" if v >= 100 else f"{v:,.2f}" for v in (lo, hi) if v
    )
    words = " ".join(x for x in (cur, amounts) if x)
    if per:
        words += f" per {per}"
    saved_period = {"year": "yearly", "hour": "hourly"}.get(per or "")
    if saved_period is None:
        return words, None, None, None
    return (
        words,
        int(lo) if lo else None,
        int(hi) if hi else None,
        saved_period,
    )


def from_ms(value: Any) -> datetime | None:
    try:
        return datetime.fromtimestamp(int(value) / 1000, tz=UTC)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def from_iso(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def mentions_remote(*parts: Any) -> bool:
    return any("remote" in str(p or "").lower() for p in parts)
