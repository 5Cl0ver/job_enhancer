"""SmartRecruiters: ``api.smartrecruiters.com/v1/companies/{id}/postings``.

Public and keyless. The list shows rows only (title, place, level); a posting
that passes the row rules is opened (``/postings/{postingId}``) for its text.
The list is read in pages of 100, up to ``PAGES``.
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
    plain,
)

API = "https://api.smartrecruiters.com/v1/companies/{board}/postings"
PUBLIC = "https://jobs.smartrecruiters.com/{board}/{id}"
PAGE = 100
PAGES = 3


def _place(loc: dict) -> str:
    where = clean(loc.get("fullLocation"), 255) or ", ".join(
        clean(loc.get(k)) for k in ("city", "region", "country") if loc.get(k)
    )
    if loc.get("remote") and "remote" not in where.lower():
        where = f"Remote - {where}" if where else "Remote"
    elif loc.get("hybrid") and "hybrid" not in where.lower():
        where = f"Hybrid - {where}" if where else "Hybrid"
    return where[:255]


def posting_text(payload: Any) -> tuple[str, str]:
    """(the posting's full text, its public link) from one posting's JSON."""
    ad = ((payload or {}).get("jobAd") or {}).get("sections") or {}
    parts = []
    for key in (
        "companyDescription",
        "jobDescription",
        "qualifications",
        "additionalInformation",
    ):
        section = ad.get(key) or {}
        body = plain(section.get("text"))
        if body:
            heading = clean(section.get("title"))
            parts.append(f"{heading}\n{body}".strip())
    return "\n\n".join(parts), link((payload or {}).get("postingUrl"))


class SmartRecruiters(Source):
    name = "smartrecruiters"
    kind = FEED
    label = "SmartRecruiters"
    opens = True

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        for job in (payload or {}).get("content") or []:
            title = clean(job.get("name"))
            job_id = clean(job.get("id"), 64)
            if not title or not job_id:
                continue
            loc = job.get("location") or {}
            where = _place(loc)
            company = clean((job.get("company") or {}).get("name")) or query.company
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{job_id}",
                    title=title,
                    company=company,
                    url=PUBLIC.format(board=query.board, id=job_id),
                    place=where,
                    posted=from_iso(job.get("releasedDate")),
                    level=clean((job.get("experienceLevel") or {}).get("label"), 40)
                    or None,
                    is_remote=bool(loc.get("remote")),
                    job_type=clean((job.get("typeOfEmployment") or {}).get("label"), 50)
                    or None,
                    ref=f"{API.format(board=query.board)}/{job_id}",
                )
            )
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        items: list[Item] = []
        for page in range(PAGES):
            payload = await get_json(
                client,
                API.format(board=query.board),
                params={"limit": PAGE, "offset": page * PAGE},
                timeout=self.timeout,
            )
            got = self.parse(payload, query)
            items += got
            total = int((payload or {}).get("totalFound") or 0)
            if len(got) < PAGE or len(items) >= min(total, MAX_ITEMS):
                break
        return items[:MAX_ITEMS]

    async def open(self, client: httpx.AsyncClient, item: Item) -> Item:
        if not item.ref:
            return item
        payload = await get_json(client, item.ref, timeout=self.timeout)
        text, url = posting_text(payload)
        if not text:
            return item
        return item.with_posting(text=text, full=True, url=url or item.url)
