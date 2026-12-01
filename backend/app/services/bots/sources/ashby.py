"""Ashby job boards: ``api.ashbyhq.com/posting-api/job-board/{name}``.

Public and keyless. ``includeCompensation=true`` adds the pay the company
lists. Each posting has its full text.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.services.bots.sources.base import (
    FEED,
    MAX_ITEMS,
    Item,
    Query,
    Source,
    clean,
    from_iso,
    get_json,
    link,
    mentions_remote,
    pay_text,
    plain,
)

API = "https://api.ashbyhq.com/posting-api/job-board/{board}"


def _pay(job: dict) -> tuple[str, int | None, int | None, str | None]:
    comp = job.get("compensation") or {}
    for tier in comp.get("summaryComponents") or []:
        if str(tier.get("compensationType") or "").lower() == "salary":
            return pay_text(
                tier.get("minValue"),
                tier.get("maxValue"),
                tier.get("currencyCode"),
                str(tier.get("interval") or "").replace("1 ", ""),
            )
    summary = clean(
        comp.get("scrapeableCompensationSalarySummary")
        or comp.get("compensationTierSummary"),
        120,
    )
    return summary, None, None, None


def _place(job: dict) -> str:
    where = clean(job.get("location"), 255)
    others = [
        clean(x.get("location"))
        for x in job.get("secondaryLocations") or []
        if isinstance(x, dict) and x.get("location")
    ]
    if others:
        where = "; ".join([where, *others])[:255] if where else "; ".join(others)[:255]
    workplace = clean(job.get("workplaceType")).lower()
    if (job.get("isRemote") or workplace == "remote") and "remote" not in where.lower():
        where = f"Remote - {where}" if where else "Remote"
    elif workplace == "hybrid" and "hybrid" not in where.lower():
        where = f"Hybrid - {where}" if where else "Hybrid"
    return where[:255]


class Ashby(Source):
    name = "ashby"
    kind = FEED
    label = "Ashby"

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        for job in (payload or {}).get("jobs") or []:
            if job.get("isListed") is False:
                continue
            title = clean(job.get("title"))
            url = link(job.get("jobUrl"))
            if not title or not url:
                continue
            where = _place(job)
            words, lo, hi, per = _pay(job)
            text = plain(job.get("descriptionPlain") or job.get("descriptionHtml"))
            job_id = job.get("id") or url.rstrip("/").rsplit("/", 1)[-1]
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{job_id}",
                    title=title,
                    company=query.company,
                    url=url,
                    place=where,
                    pay=words,
                    posted=from_iso(job.get("publishedAt")),
                    text=text,
                    full=bool(text),
                    is_remote=bool(job.get("isRemote")) or mentions_remote(where),
                    salary_min=lo,
                    salary_max=hi,
                    salary_period=per,
                    job_type=clean(job.get("employmentType"), 50) or None,
                )
            )
            if len(out) >= MAX_ITEMS:
                break
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        payload = await get_json(
            client,
            API.format(board=query.board),
            params={"includeCompensation": "true"},
            timeout=self.timeout,
        )
        return self.parse(payload, query)
