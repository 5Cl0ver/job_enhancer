"""Greenhouse job boards: ``boards-api.greenhouse.io/v1/boards/{token}/jobs``.

Public and keyless. ``content=true`` adds each posting's full text (as
escaped HTML), so nothing needs opening.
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
    plain,
)

API = "https://boards-api.greenhouse.io/v1/boards/{board}/jobs"


class Greenhouse(Source):
    name = "greenhouse"
    kind = FEED
    label = "Greenhouse"

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        for job in (payload or {}).get("jobs") or []:
            title = clean(job.get("title"))
            url = link(job.get("absolute_url"))
            if not title or not url or job.get("id") is None:
                continue
            where = clean((job.get("location") or {}).get("name"), 255)
            text = plain(job.get("content"))
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{job['id']}",
                    title=title,
                    company=clean(job.get("company_name")) or query.company,
                    url=url,
                    place=where,
                    posted=from_iso(
                        job.get("first_published") or job.get("updated_at")
                    ),
                    text=text,
                    full=bool(text),
                    is_remote=mentions_remote(where),
                )
            )
            if len(out) >= MAX_ITEMS:
                break
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        payload = await get_json(
            client,
            API.format(board=query.board),
            params={"content": "true"},
            timeout=self.timeout,
        )
        return self.parse(payload, query)
