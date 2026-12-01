"""Recruitee careers sites: ``{company}.recruitee.com/api/offers/``.

Public and keyless. Each offer has its full text (description and
requirements), the remote/hybrid/on-site setting and, when shared, a salary.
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
    from_iso,
    get_json,
    link,
    pay_text,
    plain,
)

API = "https://{board}.recruitee.com/api/offers/"
_BOARD = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")


def _place(offer: dict) -> str:
    where = clean(offer.get("location"), 255) or ", ".join(
        clean(offer.get(k)) for k in ("city", "country") if offer.get(k)
    )
    if offer.get("remote") and "remote" not in where.lower():
        where = f"Remote - {where}" if where else "Remote"
    elif offer.get("hybrid") and "hybrid" not in where.lower():
        where = f"Hybrid - {where}" if where else "Hybrid"
    return where[:255]


class Recruitee(Source):
    name = "recruitee"
    kind = FEED
    label = "Recruitee"

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        for offer in (payload or {}).get("offers") or []:
            title = clean(offer.get("title"))
            url = link(offer.get("careers_url"))
            if not title or not url or offer.get("id") is None:
                continue
            salary = offer.get("salary") or {}
            words, lo, hi, per = pay_text(
                salary.get("min"),
                salary.get("max"),
                salary.get("currency"),
                salary.get("period"),
            )
            text = "\n\n".join(
                x
                for x in (
                    plain(offer.get("description")),
                    plain(offer.get("requirements")),
                )
                if x
            )
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{offer['id']}",
                    title=title,
                    company=clean(offer.get("company_name")) or query.company,
                    url=url,
                    place=_place(offer),
                    pay=words,
                    posted=from_iso(
                        offer.get("published_at") or offer.get("created_at")
                    ),
                    level=clean(offer.get("experience_code"), 40) or None,
                    text=text,
                    full=bool(text),
                    is_remote=bool(offer.get("remote")),
                    salary_min=lo,
                    salary_max=hi,
                    salary_period=per,
                    job_type=clean(offer.get("employment_type_code"), 50) or None,
                )
            )
            if len(out) >= MAX_ITEMS:
                break
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        if not _BOARD.match(query.board):
            raise SourceError("not a Recruitee site name")
        payload = await get_json(
            client, API.format(board=query.board), timeout=self.timeout
        )
        return self.parse(payload, query)
