"""Write it for me (spec 086 B): an AI draft for one essay box.

POST /v1/answers/essay-draft: a draft from the job picked for this fill and
the résumé confirmed for that job (``services/essay_draft``). Every outcome
is a status (``ok``, ``no_job``, ``needs_tap``, ``refused``, ``off``,
``ai_failed``, ``limit``), never an error, except another person's job or
résumé (404).

POST /v1/answers/essay-used: the text the user put in the box, kept for
that job only.

POST /v1/answers/ai-answer (spec 087 US8): "Use AI" on any question row, a
short answer or one of the box's choices (``services/ai_answer``).

POST /v1/answers/history-help (spec 087 US9): which part of the confirmed
résumé goes in each box of an "enter your résumé" page; the values are built
from the résumé's reading, never by the AI (``services/history_help``).

Both are behind the same switch as the essay drafts and fill nothing: the
user taps each suggestion in Job Catcher.

GET /v1/answers/essay/switch: whether this person has it (and, for the
admin, the whole setting). PUT: the admin changes it.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass, require_admin
from app.models.user import User
from app.services import ai_answer, essay_switch, history_help
from app.services import essay_draft as svc
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class DraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    saved_job_id: uuid.UUID | None = None
    question: str = Field(min_length=1, max_length=svc.QUESTION_CHARS)
    box_limit_chars: int | None = Field(default=None, ge=1, le=svc.MAX_LIMIT)
    resume_id: uuid.UUID | None = None
    resume_tapped: bool = False
    again: bool = False


class DraftOutModel(BaseModel):
    status: Literal["ok", "no_job", "needs_tap", "refused", "off", "ai_failed", "limit"]
    draft: str = ""
    flags: list[str] = Field(default_factory=list)
    used: dict | None = None
    offer: dict | None = None
    cached: bool = False
    # 090 FR-207: why nothing came back ("no_resume_text", "timeout",
    # "invented", "empty", "no_pick", "busy", "failed", "switch", "ai").
    why: str | None = None
    # 090 FR-206: what a refused question asks ("pay", "how_heard"…).
    topic: str | None = None


@router.post("/essay-draft", response_model=DraftOutModel)
@_limiter.limit("20/minute")
async def essay_draft(
    request: Request,
    data: DraftIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> DraftOutModel:
    try:
        out = await svc.draft(
            db,
            user,
            saved_job_id=data.saved_job_id,
            question=data.question,
            box_limit_chars=data.box_limit_chars,
            resume_id=data.resume_id,
            resume_tapped=data.resume_tapped,
            again=data.again,
        )
    except svc.NotYours as exc:
        raise HTTPException(status_code=404, detail=f"{exc} not found") from None
    return DraftOutModel(
        status=out.status,
        draft=out.draft,
        flags=out.flags,
        used=out.used,
        offer=out.offer,
        cached=out.cached,
        why=out.why if out.status != "ok" else None,
        topic=out.topic,
    )


class UsedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    saved_job_id: uuid.UUID
    question: str = Field(min_length=1, max_length=svc.QUESTION_CHARS)
    text: str = Field(min_length=1, max_length=svc.MAX_LIMIT)
    edited: bool = False


@router.post("/essay-used")
@_limiter.limit("30/minute")
async def essay_used(
    request: Request,
    data: UsedIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        out = await svc.save_used(
            db,
            user,
            saved_job_id=data.saved_job_id,
            question=data.question,
            text=data.text,
            edited=data.edited,
        )
    except svc.NotYours as exc:
        raise HTTPException(status_code=404, detail=f"{exc} not found") from None
    return {"status": out.status, "field_key": out.field_key}


class AiAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    saved_job_id: uuid.UUID | None = None
    question: str = Field(min_length=1, max_length=ai_answer.QUESTION_CHARS)
    options: list[str] = Field(default_factory=list, max_length=200)
    box_limit_chars: int | None = Field(default=None, ge=1, le=100_000)
    resume_id: uuid.UUID | None = None
    resume_tapped: bool = False
    again: bool = False


class AiAnswerOut(BaseModel):
    status: Literal["ok", "no_job", "needs_tap", "refused", "off", "ai_failed", "limit"]
    pick: str | None = None
    text: str = ""
    flags: list[str] = Field(default_factory=list)
    used: dict | None = None
    offer: dict | None = None
    cached: bool = False
    # 090 FR-207: why nothing came back ("no_resume_text", "timeout",
    # "invented", "empty", "no_pick", "busy", "failed", "switch", "ai").
    why: str | None = None
    # 090 FR-206: what a refused question asks ("pay", "how_heard"…).
    topic: str | None = None


@router.post("/ai-answer", response_model=AiAnswerOut)
@_limiter.limit("30/minute")
async def ai_answer_route(
    request: Request,
    data: AiAnswerIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> AiAnswerOut:
    try:
        out = await ai_answer.suggest(
            db,
            user,
            saved_job_id=data.saved_job_id,
            question=data.question,
            options=[str(o)[:500] for o in data.options],
            box_limit_chars=data.box_limit_chars,
            resume_id=data.resume_id,
            resume_tapped=data.resume_tapped,
            again=data.again,
        )
    except ai_answer.NotYours as exc:
        raise HTTPException(status_code=404, detail=f"{exc} not found") from None
    return AiAnswerOut(
        status=out.status,
        pick=out.pick,
        text=out.text,
        flags=out.flags,
        used=out.used,
        offer=out.offer,
        cached=out.cached,
        why=out.why if out.status != "ok" else None,
        topic=out.topic,
    )


class HistoryHelpIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    saved_job_id: uuid.UUID | None = None
    boxes: list[history_help.Box] = Field(default_factory=list, max_length=200)
    resume_id: uuid.UUID | None = None
    resume_tapped: bool = False


class ProposalOut(BaseModel):
    handle: str
    value: str
    entry: str
    parts: list[str]


class HistoryHelpOut(BaseModel):
    status: Literal[
        "ok",
        "no_job",
        "needs_tap",
        "refused",
        "off",
        "ai_failed",
        "limit",
        "no_history",
    ]
    proposals: list[ProposalOut] = Field(default_factory=list)
    used: dict | None = None
    offer: dict | None = None


@router.post("/history-help", response_model=HistoryHelpOut)
@_limiter.limit("10/minute")
async def history_help_route(
    request: Request,
    data: HistoryHelpIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> HistoryHelpOut:
    try:
        out = await history_help.place(
            db,
            user,
            saved_job_id=data.saved_job_id,
            boxes=data.boxes,
            resume_id=data.resume_id,
            resume_tapped=data.resume_tapped,
        )
    except ai_answer.NotYours as exc:
        raise HTTPException(status_code=404, detail=f"{exc} not found") from None
    return HistoryHelpOut(
        status=out.status,
        proposals=[ProposalOut(**p.__dict__) for p in out.proposals],
        used=out.used,
        offer=out.offer,
    )


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=50)
    ai: Literal["off", "on"] | None = None


@router.get("/essay/switch")
async def get_switch(
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """``on``: this person gets the "Write a draft" button (the switch is on
    for them and its AI is on). The admin also sees the whole setting."""
    s = await essay_switch.setting(db)
    on = essay_switch.on_for_setting(s, user) and s["ai"] == "on"
    out: dict = {"on": on, "ai": s["ai"]}
    if user.role == "admin":
        out["setting"] = s
    return out


@router.put("/essay/switch")
async def put_switch(
    body: SwitchIn,
    _user: User = Depends(require_admin),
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
    setting = await essay_switch.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        ai=body.ai,
    )
    await db.commit()
    return {"setting": setting}
