"""The job APIs the app already uses (``services/sources``), as bot sources.

Each keeps its own adapter's ``parse`` (one place that knows the API's
fields) but makes its request through ``get_json`` so a failure is seen, not
hidden as "no jobs". Budgets and terms:

- **Adzuna**: needs the app's key; searches the user's country when Adzuna
  covers it; ``CALLS`` a run; every job carries "Jobs by Adzuna" (its terms
  ask for credit).
- **JSearch**: needs the app's key; one call a run, taken from the shared
  monthly allowance (``allowance.jsearch_take``) by the engine.
- **Remotive**, **Jobicy**: keyless remote-job lists; skipped when the bot
  wants on-site jobs only. Their text is a 2,000-character snippet.

Keys never leave the server.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.config import settings
from app.services.bots.sources.base import (
    API,
    Item,
    Query,
    Source,
    clean,
    get_json,
    link,
    mentions_remote,
    pay_text,
)
from app.services.scout_rules import place
from app.services.sources.adzuna import AdzunaSource
from app.services.sources.base import JobSource
from app.services.sources.jobicy import JobicySource
from app.services.sources.jsearch import JSearchSource
from app.services.sources.remotive import RemotiveSource

# Requests one run may make, per API.
CALLS = {"adzuna": 3, "jsearch": 1, "remotive": 2, "jobicy": 2}
PER_CALL = 50
ADZUNA_COUNTRIES = frozenset(
    [
        "at",
        "au",
        "be",
        "br",
        "ca",
        "ch",
        "de",
        "es",
        "fr",
        "gb",
        "in",
        "it",
        "mx",
        "nl",
        "nz",
        "pl",
        "sg",
        "us",
        "za",
    ]
)


def _period(low: Any, high: Any) -> str | None:
    """A period only when the amount makes it clear."""
    top = high or low
    try:
        top = float(top)
    except (TypeError, ValueError):
        return None
    if top >= 1000:
        return "year"
    if top <= 200:
        return "hour"
    return None


class JobApi(Source):
    """One job API, its adapter's ``parse`` and its own request."""

    kind = API
    inner: JobSource
    # The posting text is the whole posting.
    full_text = False
    # Lists only remote jobs.
    remote_only = False

    @property
    def calls(self) -> int:
        return CALLS.get(self.name, 1)

    def ready(self, query: Query) -> str | None:
        """Why this API can't be used for this search, or None."""
        if self.remote_only and query.remote == "no":
            return "lists remote jobs only"
        return None

    def to_item(
        self, d: dict, query: Query, currency: str | None = None
    ) -> Item | None:
        url = link(d.get("apply_url"))
        title, company = clean(d.get("title")), clean(d.get("company"))
        if not url or not title or not company:
            return None
        lo, hi = d.get("salary_min"), d.get("salary_max")
        words, smin, smax, per = pay_text(
            lo,
            hi,
            currency or d.get("currency"),
            d.get("salary_period") or _period(lo, hi),
        )
        where = clean(d.get("location"), 255)
        if d.get("is_remote") and "remote" not in where.lower():
            where = f"Remote - {where}" if where else "Remote"
        text = (d.get("description") or "").strip()
        return Item(
            source=self.name,
            source_id=f"{self.name}:{d.get('external_id') or url}",
            title=title,
            company=company,
            url=url,
            place=where,
            pay=words,
            posted=d.get("posted_at"),
            text=text,
            full=self.full_text and bool(text),
            is_remote=bool(d.get("is_remote")) or mentions_remote(where),
            salary_min=smin,
            salary_max=smax,
            salary_period=per,
            job_type=clean(d.get("job_type"), 50) or None,
            attribution=self.attribution,
        )

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out = []
        for raw in self.records(payload):
            d = self.inner.parse(raw)
            item = self.to_item(d, query, self.currency(query)) if d else None
            if item is not None:
                out.append(item)
        return out

    def currency(self, query: Query) -> str | None:
        return None

    def records(self, payload: Any) -> list[dict]:
        return list((payload or {}).get("data") or [])

    async def request(self, client: httpx.AsyncClient, words: str, query: Query) -> Any:
        raise NotImplementedError

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        items: list[Item] = []
        seen: set[str] = set()
        for words in list(query.titles)[: self.calls]:
            for item in self.parse(await self.request(client, words, query), query):
                if item.source_id not in seen:
                    seen.add(item.source_id)
                    items.append(item)
        return items


class Adzuna(JobApi):
    name = "adzuna"
    label = "Adzuna"
    attribution = "Jobs by Adzuna"
    inner = AdzunaSource()
    base = "https://api.adzuna.com/v1/api/jobs"

    @staticmethod
    def country(query: Query) -> str:
        return (query.country or "us").lower()

    def ready(self, query: Query) -> str | None:
        if not settings.adzuna_app_id or not settings.adzuna_app_key:
            return "no key set up on the server"
        if self.country(query) not in ADZUNA_COUNTRIES:
            return "doesn't cover your country"
        return super().ready(query)

    def currency(self, query: Query) -> str | None:
        return place.currency_of(self.country(query).upper())

    def records(self, payload: Any) -> list[dict]:
        return list((payload or {}).get("results") or [])

    async def request(self, client: httpx.AsyncClient, words: str, query: Query):
        params: dict[str, Any] = {
            "app_id": settings.adzuna_app_id,
            "app_key": settings.adzuna_app_key,
            "results_per_page": PER_CALL,
            "what": words,
            "content-type": "application/json",
        }
        if query.location and query.remote != "only":
            params["where"] = query.location
        if query.posted_within_days:
            params["max_days_old"] = query.posted_within_days
        return await get_json(
            client,
            f"{self.base}/{self.country(query)}/search/1",
            params=params,
            timeout=self.timeout,
        )


class JSearch(JobApi):
    name = "jsearch"
    label = "JSearch"
    inner = JSearchSource()
    full_text = True
    # One request a run is taken from the monthly allowance: a retry would
    # spend a request that was never paid for.
    tries = 1
    base = "https://jsearch.p.rapidapi.com/search"

    def ready(self, query: Query) -> str | None:
        if not settings.jsearch_api_key:
            return "no key set up on the server"
        return super().ready(query)

    async def request(self, client: httpx.AsyncClient, words: str, query: Query):
        where = "" if query.remote == "only" else (query.location or "")
        params: dict[str, Any] = {
            "query": f"{words} {where}".strip(),
            "page": "1",
            "num_pages": "1",
        }
        days = query.posted_within_days or 0
        if days:
            params["date_posted"] = (
                "today"
                if days <= 1
                else "3days"
                if days <= 3
                else "week"
                if days <= 7
                else "month"
            )
        if query.remote == "only":
            params["remote_jobs_only"] = "true"
        if query.country:
            params["country"] = query.country.lower()
        return await get_json(
            client,
            self.base,
            params=params,
            headers={
                "x-rapidapi-host": "jsearch.p.rapidapi.com",
                "x-rapidapi-key": settings.jsearch_api_key,
            },
            timeout=self.timeout,
        )


class Remotive(JobApi):
    name = "remotive"
    label = "Remotive"
    inner = RemotiveSource()
    remote_only = True
    base = "https://remotive.com/api/remote-jobs"

    def records(self, payload: Any) -> list[dict]:
        return list((payload or {}).get("jobs") or [])

    async def request(self, client: httpx.AsyncClient, words: str, query: Query):
        return await get_json(
            client,
            self.base,
            params={"search": words, "limit": PER_CALL},
            timeout=self.timeout,
        )


class Jobicy(JobApi):
    name = "jobicy"
    label = "Jobicy"
    inner = JobicySource()
    remote_only = True
    base = "https://jobicy.com/api/v2/remote-jobs"

    def records(self, payload: Any) -> list[dict]:
        return list((payload or {}).get("jobs") or [])

    async def request(self, client: httpx.AsyncClient, words: str, query: Query):
        return await get_json(
            client,
            self.base,
            params={"count": PER_CALL, "tag": words},
            timeout=self.timeout,
        )
