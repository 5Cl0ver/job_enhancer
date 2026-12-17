"""Job Catcher's rule map (072 D1). Public: the map is the same for everyone
and holds no one's data (which box asks for which profile answer, never an
answer). ``If-None-Match`` with the current ETag answers 304."""

import json
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass
from app.models.user import User
from app.services import allowance, fill_know_how
from app.services.fill_rules import service as svc
from app.services.fill_rules import votes
from app.services.fill_rules.schema import ALLOWED_MEANINGS, GENERIC
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)

# no-cache: a browser may keep the map but must ask (a 304 when unchanged), so a
# map the owner turned off is never served from an old copy.
CACHE = "no-cache"


@router.get("")
@_limiter.limit("60/minute")
async def get_fill_rules(
    request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    body, etag = await svc.build_map(db)
    headers = {"ETag": etag, "Cache-Control": CACHE}
    wanted = [t.strip() for t in request.headers.get("if-none-match", "").split(",")]
    if etag in wanted or f"W/{etag}" in wanted:
        return Response(status_code=304, headers=headers)
    return Response(
        content=json.dumps(body, separators=(",", ":"), ensure_ascii=False),
        media_type="application/json",
        headers=headers,
    )


@router.get("/know-how")
@_limiter.limit("60/minute")
async def get_know_how(
    request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """Shared know-how (085-D): on which hiring system a kind of box holds
    only when typed. Public like the map: system, widget, driver and the rung
    to start at, never anyone's data. ``{"enabled": false, "hints": []}``
    while the owner's switch is off (the default)."""
    body, etag = await fill_know_how.build(db)
    headers = {"ETag": etag, "Cache-Control": CACHE}
    wanted = [t.strip() for t in request.headers.get("if-none-match", "").split(",")]
    if etag in wanted or f"W/{etag}" in wanted:
        return Response(status_code=304, headers=headers)
    return Response(
        content=json.dumps(body, separators=(",", ":")),
        media_type="application/json",
        headers=headers,
    )


_SHA = r"^[0-9a-f]{64}$"


class VoteIn(BaseModel):
    """One vote (072 D4): hashes and ids only — never a question's words, a
    choice or an answer (unknown fields are refused)."""

    model_config = ConfigDict(extra="forbid", strict=True)

    system: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,31}$")]
    label_sha: Annotated[str, StringConstraints(pattern=_SHA)]
    options_sha: Annotated[str, StringConstraints(pattern=r"^([0-9a-f]{64})?$")]
    kind: Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,20}$")]
    meaning: str
    polarity: Literal[1, -1]

    @field_validator("system")
    @classmethod
    def _known_system(cls, v: str) -> str:
        # The map's systems (every applicant system Job Catcher names) or "generic".
        if v != GENERIC and v not in {s.id for s in svc.curated().systems}:
            raise ValueError("not a system the rule map knows")
        return v

    @field_validator("meaning")
    @classmethod
    def _allowed(cls, v: str) -> str:
        if v not in ALLOWED_MEANINGS:
            raise ValueError("not a meaning votes may name")
        return v


class VotesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    votes: list[VoteIn] = Field(min_length=1, max_length=votes.MAX_PER_CALL)


@router.post("/votes")
@_limiter.limit("30/minute")
async def add_votes(
    request: Request,
    data: VotesIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Which profile answer a question asked for, as this person saw it."""
    period = allowance.period_for(votes.USAGE_KIND)
    if not await allowance._bump(
        db, user.id, votes.USAGE_KIND, period, votes.DAILY_CALLS
    ):
        await db.rollback()
        raise HTTPException(status_code=429, detail="Enough votes for today")
    kept = await votes.record(db, user.id, [v.model_dump() for v in data.votes])
    await db.commit()
    return {"kept": kept}
