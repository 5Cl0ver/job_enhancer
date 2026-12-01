"""Lever postings: ``api.lever.co/v0/postings/{site}?mode=json``.

Public and keyless. Companies hosted in the EU live on ``api.eu.lever.co``;
their board is stored as ``eu:{site}``. Each posting has its full text, the
workplace type and, when the company shares it, a salary range.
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
    from_ms,
    get_json,
    link,
    mentions_remote,
    pay_text,
    plain,
)

HOSTS = {"global": "https://api.lever.co", "eu": "https://api.eu.lever.co"}
EU = "eu:"


def split_board(board: str) -> tuple[str, str]:
    """("eu" or "global", the site name)."""
    if board.startswith(EU):
        return "eu", board[len(EU) :]
    return "global", board


def _text(job: dict) -> str:
    parts = [plain(job.get("descriptionPlain") or job.get("description"))]
    for block in job.get("lists") or []:
        heading = clean(block.get("text"))
        body = plain(block.get("content"))
        if heading or body:
            parts.append(f"{heading}\n{body}".strip())
    parts.append(plain(job.get("additionalPlain") or job.get("additional")))
    return "\n\n".join(p for p in parts if p).strip()


class Lever(Source):
    name = "lever"
    kind = FEED
    label = "Lever"

    def parse(self, payload: Any, query: Query) -> list[Item]:
        out: list[Item] = []
        for job in payload if isinstance(payload, list) else []:
            title = clean(job.get("text"))
            url = link(job.get("hostedUrl"))
            if not title or not url or not job.get("id"):
                continue
            cats = job.get("categories") or {}
            where = clean(cats.get("location"), 255)
            workplace = clean(job.get("workplaceType")).lower()
            if workplace == "remote" and "remote" not in where.lower():
                where = f"Remote - {where}" if where else "Remote"
            elif workplace == "hybrid" and "hybrid" not in where.lower():
                where = f"Hybrid - {where}" if where else "Hybrid"
            salary = job.get("salaryRange") or {}
            words, lo, hi, per = pay_text(
                salary.get("min"),
                salary.get("max"),
                salary.get("currency"),
                salary.get("interval"),
            )
            text = _text(job)
            out.append(
                Item(
                    source=self.name,
                    source_id=f"{self.name}:{query.board}:{job['id']}",
                    title=title,
                    company=query.company,
                    url=url,
                    place=where,
                    pay=words,
                    posted=from_ms(job.get("createdAt")),
                    text=text,
                    full=bool(text),
                    is_remote=workplace == "remote" or mentions_remote(where),
                    salary_min=lo,
                    salary_max=hi,
                    salary_period=per,
                    job_type=clean(cats.get("commitment"), 50) or None,
                )
            )
            if len(out) >= MAX_ITEMS:
                break
        return out

    async def fetch(self, client: httpx.AsyncClient, query: Query) -> list[Item]:
        region, site = split_board(query.board)
        payload = await get_json(
            client,
            f"{HOSTS[region]}/v0/postings/{site}",
            params={"mode": "json"},
            timeout=self.timeout,
        )
        return self.parse(payload, query)
