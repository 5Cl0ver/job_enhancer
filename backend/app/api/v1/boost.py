"""Smart boost helpers (spec 049 J, contracts/smart-boost.md).

POST /v1/boost/titles, /answer, /reword: suggestions the person taps to
accept. Each answers ``{available: false}`` (never an error) when the switch
is off, the AI fails, a cap is hit or the answer breaks a rule; the screen
then shows its rules-only result. The second look runs by itself after a bot
run (``smart_helpers.second_look``); POST /v1/boost/look runs it on demand on
the results on screen, any run (050 F).
"""

import uuid

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.user import User
from app.services import scout_tracks, smart_helpers
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class TitlesIn(BaseModel):
    model_config = {"extra": "forbid"}

    resume_type_id: uuid.UUID | None = None


class TitleIdeaOut(BaseModel):
    title: str
    why: str


class TitlesOut(BaseModel):
    available: bool
    titles: list[TitleIdeaOut] = Field(default_factory=list)
    # Why none: "off", "nothing_read" (no titles or skills read from the
    # résumé), "none_new" (all repeats or licensed work), "unavailable".
    reason: str | None = None


class LookIn(BaseModel):
    model_config = {"extra": "forbid"}

    # The results on screen, top first (≤5 are looked at a press).
    finding_ids: list[uuid.UUID] = Field(min_length=1, max_length=50)


class LookOut(BaseModel):
    available: bool
    noted: int = 0
    # Why none (or not all): "off", "all_noted", "more" (press again for
    # the rest: ≤5 and ~25 s a press), "unavailable" (a cap or a failure).
    reason: str | None = None


class AnswerIn(BaseModel):
    model_config = {"extra": "forbid"}

    question: str = Field(min_length=1, max_length=500)
    choices: list[str] = Field(default_factory=list, max_length=50)
    run_id: uuid.UUID | None = None
    job_id: uuid.UUID | None = None


class AnswerOut(BaseModel):
    available: bool
    draft: str = ""
    why: str = ""
    # Why there's no draft: "off", "private" (self-ID, consent, legal, age,
    # pay), "known" (the answer bank has it) or "unavailable".
    reason: str | None = None
    # The profile's own answer to a private question (no AI).
    from_profile: bool = False


class RewordIn(BaseModel):
    model_config = {"extra": "forbid"}

    job_id: uuid.UUID  # the saved job the résumé is built for
    piece_id: str = Field(min_length=1, max_length=64)  # the bullet's hash


class RewordOut(BaseModel):
    available: bool
    text: str = ""
    reason: str | None = None


@router.post("/titles", response_model=TitlesOut)
@_limiter.limit("20/minute")
async def boost_titles(
    request: Request,
    data: TitlesIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TitlesOut:
    """More titles you'd be good at, suggested by AI."""
    track = (
        await scout_tracks.get_track(db, data.resume_type_id, user.id)
        if data.resume_type_id
        else None
    )
    out = await smart_helpers.title_ideas(db, user, track)
    return TitlesOut(
        available=bool(out.ideas),
        titles=[TitleIdeaOut(title=i.title, why=i.why) for i in out.ideas],
        reason=out.reason,
    )


@router.post("/look", response_model=LookOut)
@_limiter.limit("10/minute")
async def boost_look(
    request: Request,
    data: LookIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LookOut:
    """A second look at the results on screen, now."""
    out = await smart_helpers.look_now(db, user, data.finding_ids)
    return LookOut(available=out.available, noted=out.noted, reason=out.reason)


@router.post("/answer", response_model=AnswerOut)
@_limiter.limit("30/minute")
async def boost_answer(
    request: Request,
    data: AnswerIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AnswerOut:
    """A draft for a question your answers don't cover yet."""
    out = await smart_helpers.answer_draft(
        db, user, data.question, data.choices, run_id=data.run_id, job_id=data.job_id
    )
    return AnswerOut(
        available=out.available,
        draft=out.draft,
        why=out.why,
        reason=out.reason,
        from_profile=out.from_profile,
    )


@router.post("/reword", response_model=RewordOut)
@_limiter.limit("30/minute")
async def boost_reword(
    request: Request,
    data: RewordIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RewordOut:
    """One résumé bullet reworded toward the job, with no new facts."""
    out = await smart_helpers.reword(db, user, data.job_id, data.piece_id)
    return RewordOut(available=out.available, text=out.text, reason=out.reason)
