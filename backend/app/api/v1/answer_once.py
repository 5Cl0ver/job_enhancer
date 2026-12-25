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
"Not the same question") or a kept fill (``ai``) says a pair means. 087 PR 4
(``app.profile.learning``): ``from_ai`` / ``score`` mark a weak link (it
links only after a second "Use it" on another site), ``past_wording`` makes
the user's word a vote for a shared link.

POST …/answer-once/edited — the user changed a value a "same" link filled:
card-only from now on. POST …/answer-once/typed — the user typed a past
answer into a box nothing filled: a soft link (a card, never a fill). POST
…/answer-once/update-answer — the user's own tap on "Use this new answer
everywhere?" / "Update your profile?": the only way learning changes a value.

GET  /v1/answers/answer-once/pairs, DELETE …/pairs/{id} — the profile
page's list, and undo.

GET / PUT /v1/answers/answer-once/switch — the switch (``off`` / ``pilot`` /
``on``, ``ai``); PUT is admin only.

GET / PUT /v1/answers/answer-anywhere/switch — spec 087 PR 2's rules engine
(``AppSetting`` ``answer_anywhere``, same shape; ``pilot`` by default: the
owner only). With it on, phase 1 may FILL (``app.profile.answer_anywhere``);
off, answer once gives #264's cards exactly as before. PUT is admin only.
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
from app.profile import answer_anywhere as aa
from app.profile import answer_once as svc
from app.profile import answer_once_switch as sw
from app.profile import learning
from app.profile import switch as store_switch
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class CtxIn(BaseModel):
    """What the page says about a box (087 T209, Job Catcher's
    ``boxContext.js``): words of the page, never a value."""

    model_config = ConfigDict(extra="forbid")

    section: str = Field(default="", max_length=120)
    row: int | None = Field(default=None, ge=0, le=50)
    repeatable: bool = False
    hidden: bool = False
    autocomplete: str = Field(default="", max_length=60)
    dial: bool = False
    neighbours: list[str] = Field(default_factory=list, max_length=4)


class BoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    question: str = Field(min_length=1, max_length=svc.WORDING_CHARS)
    kind: str = Field(default="text", max_length=20)
    options: list[str] = Field(default_factory=list, max_length=40)
    ctx: CtxIn | None = None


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


ENGINE_KEY = "answer_anywhere"


def _ctx(c: CtxIn | None) -> aa.Ctx:
    if c is None:
        return aa.Ctx()
    return aa.Ctx(
        section=" ".join(c.section.split())[:120],
        row=c.row,
        repeatable=c.repeatable,
        hidden=c.hidden,
        autocomplete=c.autocomplete.strip().lower()[:60],
        dial=c.dial,
        neighbours=tuple(" ".join(n.split())[:80] for n in c.neighbours[:4]),
    )


async def _phase(db, user: User, body: AnswerOnceIn, run) -> dict:
    # Read at every call (087): admin's switch or the AI kill takes effect
    # between a page's two calls.
    state = await sw.state_for(db, user)
    if not state["on"] or not await store_switch.uses_store(db, user):
        return {"on": False, "ai": "off", "past": 0, "boxes": []}
    engine = (await sw.state_for(db, user, key=ENGINE_KEY))["on"]
    boxes = [
        svc.Box(
            id=b.id,
            question=b.question,
            kind=b.kind,
            options=tuple(o[:120] for o in b.options if o and o.strip()),
            ctx=_ctx(b.ctx),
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
        engine=engine,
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
    # 087 PR 4: a card the AI raised, and the card's likeness (FR-8).
    from_ai: bool = False
    score: float | None = Field(default=None, ge=0.0, le=1.0)
    # The past question's wording the card showed (a shared-link vote).
    past_wording: str | None = Field(default=None, max_length=500)


@router.post("/answer-once/verdict")
@_limiter.limit("120/minute")
async def answer_once_verdict(
    request: Request,
    body: VerdictIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row, linked = await learning.verdict(
        db,
        user.id,
        question=body.question,
        field_key=body.field_key,
        verdict=body.verdict,
        by=body.by,
        site=(body.site or "").split("/")[0] or None,
        from_ai=body.from_ai,
        score=body.score,
        past_wording=body.past_wording,
    )
    await db.commit()
    if row is None:
        return {"ok": False}
    return {"ok": True, "verdict": row.verdict, "by": row.by, "linked": linked}


class EditedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=500)


@router.post("/answer-once/edited")
@_limiter.limit("120/minute")
async def answer_once_edited(
    request: Request,
    body: EditedIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    n = await learning.edited(db, user.id, question=body.question)
    await db.commit()
    return {"ok": True, "card_only": n}


class TypedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=svc.WORDING_CHARS)
    kind: str = Field(default="text", max_length=20)
    options: list[str] = Field(default_factory=list, max_length=40)
    value: str = Field(min_length=1, max_length=2000)
    saved_job_id: uuid.UUID | None = None
    company: str | None = Field(default=None, max_length=255)


@router.post("/answer-once/typed")
@_limiter.limit("120/minute")
async def answer_once_typed(
    request: Request,
    body: TypedIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    state = await sw.state_for(db, user)
    if not state["on"] or not await store_switch.uses_store(db, user):
        return {"soft": False}
    soft = await learning.typed(
        db,
        user,
        question=body.question,
        kind=body.kind,
        options=tuple(o[:120] for o in body.options if o and o.strip()),
        value=body.value,
        saved_job_id=body.saved_job_id,
        company=body.company,
    )
    await db.commit()
    return {"soft": soft}


class UpdateAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field_key: str = Field(min_length=1, max_length=80)
    question: str = Field(min_length=1, max_length=500)
    value: str = Field(min_length=1, max_length=2000)
    site: str | None = Field(default=None, max_length=255)


@router.post("/answer-once/update-answer")
@_limiter.limit("60/minute")
async def answer_once_update_answer(
    request: Request,
    body: UpdateAnswerIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ok = await learning.update_answer(
        db,
        user.id,
        field_key=body.field_key,
        question=body.question,
        value=body.value,
        site=body.site,
    )
    await db.commit()
    return {"ok": ok}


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


class EngineSwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=sw.MAX_PILOT_USERS)


@router.get("/carry/switch")
async def get_carry_switch(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Spec 091 FR-1005: is 0.99.0's new learning on for this user (on by
    default for everyone); the setting itself for admin."""
    out = {"on": (await sw.state_for(db, user, key=sw.CARRY_KEY))["on"]}
    if user.role == "admin":
        out["setting"] = {"mode": (await sw.setting(db, key=sw.CARRY_KEY))["mode"]}
    return out


class CarrySwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "on"]


@router.put("/carry/switch")
async def put_carry_switch(
    body: CarrySwitchIn,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    full = await sw.set_setting(db, mode=body.mode, key=sw.CARRY_KEY)
    await db.commit()
    return {"setting": {"mode": full["mode"]}}


@router.get("/answer-anywhere/switch")
async def get_answer_anywhere_switch(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Is the 087 rules engine on for this user; the setting itself for admin."""
    out = {"on": (await sw.state_for(db, user, key=ENGINE_KEY))["on"]}
    if user.role == "admin":
        full = await sw.setting(db, key=ENGINE_KEY)
        out["setting"] = {"mode": full["mode"], "pilot_users": full["pilot_users"]}
    return out


@router.put("/answer-anywhere/switch")
async def put_answer_anywhere_switch(
    body: EngineSwitchIn,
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
    full = await sw.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        key=ENGINE_KEY,
    )
    await db.commit()
    return {"setting": {"mode": full["mode"], "pilot_users": full["pilot_users"]}}
