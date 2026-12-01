"""Workday career sites, best effort: the site's own CXS job search.

``POST https://{tenant}.{wdN}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs``
with ``{"searchText", "limit", "offset", "appliedFacets": {}}`` answers rows
(title, place, "Posted 3 Days Ago"); a row that passes the rules is opened
(``GET …/wday/cxs/{tenant}/{site}{externalPath}``) for its full text.

This is the same search the site's own page runs, not a published API, so
paging is careful: 20 a page, at most ``PAGES`` pages per title, stopping at
the total the first page gave (later pages often say 0). The board is stored
as ``tenant|wdN|site``.
"""

from __future__ import annotations

import re
from typing import Any

import httpx

from app.services.bots.sources.base import (
    FEED,
    MAX_ITEMS,
    Item,
    Query,
    Source,
    SourceError,
    clean,
    get_json,
    link,
    mentions_remote,
    plain,
)

PAGE = 20
PAGES = 3
TITLES = 3
_PART = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")
_WD = re.compile(r"^wd\d{1,3}$")


def split_board(board: str) -> tuple[str, str, str]:
    """(tenant, wdN, site); raises SourceError when it isn't one."""
    parts = (board or "").split("|")
    if (
        len(parts) != 3
        or not _PART.match(parts[0])
        or not _WD.match(parts[1])
        or not _PART.match(parts[2])
    ):
        raise SourceError("not a Workday site")
    return parts[0], parts[1], parts[2]


def host(board: str) -> str:
    tenant, wd, _ = split_board(board)
    return f"https://{tenant}.{wd}.myworkdayjobs.com"


def api(board: str) -> str:
    tenant, _, site = split_board(board)
    return f"{host(board)}/wday/cxs/{tenant}/{site}"


def posting_text(payload: Any) -> tuple[str, str, str]:
    """(full text, place, company) from one opened posting's JSON."""
    info = (payload or {}).get("jobPostingInfo") or {}
    company = clean(((payload or {}).get("hiringOrganization") or {}).get("name"))
    where = clean(info.get("location"), 255)
    remote = clean(info.get("remoteType"))
    if remote and remote.lower() not in where.lower():
        where = f"{remote} - {where}" if where else remote
    return plain(info.get("jobDescription")), where[:255], company


class Workday(Source):
    name = "workday"
    kind = FEED
    label = "Workday"
    opens = True

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        _, _, site = split_board(query.board)
        base = host(query.board)
        for job in (payload or {}).get("jobPostings") or []:
            title = clean(job.get("title"))
            path = str(job.get("externalPath") or "")
            if not title or not path.startswith("/"):
                continue
            url = link(f"{base}/{site}{path}")
            if not url:
                continue
            where = clean(job.get("locationsText"), 255)
            bullets = job.get("bulletFields") or []
            req = clean(bullets[0], 64) if bullets else path.rsplit("_", 1)[-1]
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{req or path}",
                    title=title,
                    company=query.company,
                    url=url,
                    place=where,
                    # "Posted 3 Days Ago": the brain reads these words.
                    posted=clean(job.get("postedOn"), 40).removeprefix("Posted ")
                    or None,
                    is_remote=mentions_remote(where),
                    ref=f"{api(query.board)}{path}",
                )
            )
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        items: list[Item] = []
        seen: set[str] = set()
        for words in list(query.titles)[:TITLES] or [""]:
            total: int | None = None
            for page in range(PAGES):
                payload = await get_json(
                    client,
                    f"{api(query.board)}/jobs",
                    method="POST",
                    json={
                        "appliedFacets": {},
                        "limit": PAGE,
                        "offset": page * PAGE,
                        "searchText": words,
                    },
                    timeout=self.timeout,
                )
                if total is None:
                    total = int((payload or {}).get("total") or 0)
                got = self.parse(payload, query)
                for item in got:
                    if item.source_id not in seen:
                        seen.add(item.source_id)
                        items.append(item)
                if len(got) < PAGE or (page + 1) * PAGE >= total:
                    break
            if len(items) >= MAX_ITEMS:
                break
        return items[:MAX_ITEMS]

    async def open(self, client: httpx.AsyncClient, item: Item) -> Item:
        if not item.ref:
            return item
        payload = await get_json(client, item.ref, timeout=self.timeout)
        text, where, company = posting_text(payload)
        if not text:
            return item
        return item.with_posting(
            text=text,
            full=True,
            place=where or item.place,
            company=item.company or company,
        )
