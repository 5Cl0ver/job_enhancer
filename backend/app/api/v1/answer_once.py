"""Answer once (spec 086 A): a past answer reused by meaning on any site.

POST /v1/answers/answer-once — phase 1, one call a page from Job Catcher:
the open boxes (a short id, the question, the box kind, its choices) → per
box ``card`` / ``none`` with the user's own past answer and where and when
it was given, from the rules only (no AI call, fast). ``ai: "later"`` says
phase 2 may add cards.

POST /v1/answers/answer-once/ai — phase 2 (spec 087 FR-18): the same boxes,
the rules and then the AI's cards (8 s at most for the page). The AI sees
the new question and the user's past QUESTION wordings only, never a value,
and never fills (``app.profile.answer_once``). The switch is read again.

POST /v1/answers/answer-once/verdict — what the user (``you``: "Use it",
"Not the same question") or a kept fill (``ai``) says a pair means.

GET  /v1/answers/answer-once/pairs, DELETE …/pairs/{id} — the profile
page's list, and undo.

GET / PUT /v1/answers/answer-once/switch — the switch (``off`` / ``pilot`` /
``on``, ``ai``); PUT is admin only.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass, require_admin
from app.models.user import User
from app.profile import answer_once as svc
from app.profile import answer_once_switch as sw
from app.profile import switch as store_switch
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class BoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    question: str = Field(min_length=1, max_length=svc.WORDING_CHARS)
    kind: str = Field(default="text", max_length=20)
    options: list[str] = Field(default_factory=list, max_length=40)


class AnswerOnceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    boxes: list[BoxIn] = Field(min_length=1, max_length=svc.MAX_BOXES)
    saved_job_id: uuid.UUID | None = None
    company: str | None = Field(default=None, max_length=255)


@router.post("/answer-once")
@_limiter.limit("60/minute")
async def answer_once(
    request: Request,
    body: AnswerOnceIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return await _phase(db, user, body, svc.run_rules)


@router.post("/answer-once/ai")
@_limiter.limit("30/minute")
async def answer_once_ai(
    request: Request,
    body: AnswerOnceIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return await _phase(db, user, body, svc.run)


async def _phase(db, user: User, body: AnswerOnceIn, run) -> dict:
    # Read at every call (087): admin's switch or the AI kill takes effect
    # between a page's two calls.
    state = await sw.state_for(db, user)
    if not state["on"] or not await store_switch.uses_store(db, user):
        return {"on": False, "ai": "off", "past": 0, "boxes": []}
    boxes = [
        svc.Box(
            id=b.id,
            question=b.question,
            kind=b.kind,
            options=tuple(o[:120] for o in b.options if o and o.strip()),
        )
        for b in body.boxes
    ]
    out = await run(
        db,
        user,
        boxes,
        saved_job_id=body.saved_job_id,
        company=body.company,
        ai_on=state["ai"],
    )
    return {
        "on": True,
        "ai": out.ai,
        "past": out.past,
        "boxes": [r.out() for r in out.boxes],
    }


class VerdictIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=500)
    field_key: str = Field(min_length=1, max_length=80)
    verdict: Literal["same", "different"]
    by: Literal["ai", "you"]
    site: str | None = Field(default=None, max_length=255)


@router.post("/answer-once/verdict")
@_limiter.limit("120/minute")
async def answer_once_verdict(
    request: Request,
    body: VerdictIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await svc.remember(
        db,
        user.id,
        question=body.question,
        field_key=body.field_key,
        verdict=body.verdict,
        by=body.by,
        site=(body.site or "").split("/")[0] or None,
    )
    await db.commit()
    if row is None:
        return {"ok": False}
    return {"ok": True, "verdict": row.verdict, "by": row.by}


@router.get("/answer-once/pairs")
async def answer_once_pairs(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return {"pairs": await svc.pairs_for(db, user.id)}


@router.delete("/answer-once/pairs/{pair_id}")
async def answer_once_undo(
    pair_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not await svc.undo(db, user.id, pair_id):
        raise HTTPException(status_code=404, detail="Not found")
    await db.commit()
    return {"ok": True}


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=sw.MAX_PILOT_USERS)
    ai: Literal["off", "on"] | None = None


@router.get("/answer-once/switch")
async def get_answer_once_switch(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """This user's state; the setting itself for admin."""
    out = await sw.state_for(db, user)
    if user.role == "admin":
        out["setting"] = await sw.setting(db)
    return out


@router.put("/answer-once/switch")
async def put_answer_once_switch(
    body: SwitchIn,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pilot = None
    if body.pilot_users is not None:
        pilot = list(dict.fromkeys(body.pilot_users))
        found = set(
            await db.scalars(
                select(User.id).where(User.id.in_(pilot), User.deleted_at.is_(None))
            )
        )
        if len(found) != len(pilot):
            raise HTTPException(status_code=422, detail={"code": "UNKNOWN_USER"})
    setting = await sw.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        ai=body.ai,
    )
    await db.commit()
    return {"setting": setting}
