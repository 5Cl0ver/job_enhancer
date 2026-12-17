"""Job Catcher's answers from the AI (spec 060 B, 071 C).

POST /v1/answers/fill-assist: ONE sealed AI pass for a page (071 C). The
questions a fill press left (local ids q1…/o1…, their choices), the résumé
chosen for this job and the saved job (both checked to be the caller's) or
the posting text read on the page → answers as choice ids from each
question's own list or short typed text, each "sure" only with a quote from
what was sent, plus exactly what the AI saw. The request has no field for
the profile or any kept answer. Never an error for off / no résumé / over a
cap / a timeout: ``{available: false, reason}``. The rules are in
``services/fill_assist``.

POST /v1/answers/suggest: retired (071 C) — always ``{available: false,
reason: "off", suggestions: []}``, so an older Job Catcher stops asking. No
AI ever sees the user's earlier questions.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass
from app.models.user import User
from app.services import answer_suggest as svc
from app.services import fill_assist as fa
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class QuestionIn(BaseModel):
    model_config = {"extra": "forbid"}

    # Job Catcher's own short id for the box: handed back, never sent to the AI.
    # `options`: the box's choices, read only to tell a personal question
    # (a list of genders under "Please select"): never sent to the AI either.
    id: str = Field(min_length=1, max_length=64)
    question: str = Field(min_length=1, max_length=svc.QUESTION_CHARS)
    options: list[str] = Field(default_factory=list, max_length=svc.MAX_OPTIONS)
    widget: str = Field(default="", max_length=20)

    @field_validator("options")
    @classmethod
    def _short_options(cls, v: list[str]) -> list[str]:
        if any(len(o) > svc.OPTION_CHARS for o in v):
            raise ValueError("a choice is too long")
        return v


class SuggestIn(BaseModel):
    model_config = {"extra": "forbid"}

    # The site the questions are on. Not used and never sent to the AI: a
    # question means the same on every site.
    host: str | None = Field(default=None, max_length=255)
    questions: list[QuestionIn] = Field(min_length=1, max_length=svc.MAX_QUESTIONS)


class SuggestionOut(BaseModel):
    id: str
    # The user's earlier question that asks the same: its key in their kept
    # answers (Job Catcher looks the answer up itself) and its wording.
    from_ref: str
    from_question: str


class SuggestOut(BaseModel):
    available: bool
    # Why nothing (or nothing more): "off", "unavailable" (a cap or a
    # failure), "nothing_known" (no earlier questions to compare with),
    # "private" (every question was personal: none was sent).
    reason: str | None = None
    suggestions: list[SuggestionOut] = Field(default_factory=list)


@router.post("/suggest", response_model=SuggestOut)
@_limiter.limit("30/minute")
async def suggest_answers(
    request: Request,
    data: SuggestIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> SuggestOut:
    """Retired (071 C): always "off". The request is still checked."""
    asked = [
        svc.Asked(
            id=q.id, question=q.question, options=tuple(q.options), widget=q.widget
        )
        for q in data.questions
    ]
    out = await svc.suggest(db, user, asked)
    return SuggestOut(
        available=out.available,
        reason=out.reason,
        suggestions=[
            SuggestionOut(id=s.id, from_ref=s.from_ref, from_question=s.from_question)
            for s in out.suggestions
        ],
    )


# --------------------------------------------------------------------------- #
# One sealed AI pass per page (071 C)
# --------------------------------------------------------------------------- #
class OptionIn(BaseModel):
    model_config = {"extra": "forbid"}

    # Local to the packet ("o1"): never the page's own value or id.
    id: str = Field(pattern=r"^o\d{1,3}$")
    label: str = Field(min_length=1, max_length=fa.OPTION_CHARS)


class FillQuestionIn(BaseModel):
    model_config = {"extra": "forbid"}

    # Local to the packet ("q1"): never the page's own id.
    id: str = Field(pattern=r"^q\d{1,3}$")
    text: str = Field(min_length=1, max_length=fa.QUESTION_CHARS)
    kind: Literal["choice", "multi", "text", "number", "date"]
    options: list[OptionIn] = Field(default_factory=list, max_length=fa.MAX_OPTIONS)
    max_len: int = Field(default=120, ge=1, le=fa.MAX_LEN)

    @model_validator(mode="after")
    def _choices_fit_the_kind(self) -> "FillQuestionIn":
        if self.kind in fa.CHOICE_KINDS and not self.options:
            raise ValueError("a choice question needs its choices")
        if self.kind in fa.TEXT_KINDS and self.options:
            raise ValueError("a typed question has no choices")
        if len({o.id for o in self.options}) != len(self.options):
            raise ValueError("the same choice id twice")
        return self


class FillAssistIn(BaseModel):
    """The sealed packet. Nothing about the user but which résumé and which
    saved job: no profile, no kept answer, no site, no address."""

    model_config = {"extra": "forbid"}

    v: Literal[1] = 1
    # The applicant system ("greenhouse", "workday", "other"): only part of
    # the cache key, never sent to the AI.
    ats: str = Field(default="other", pattern=r"^[a-z0-9_-]{1,20}$")
    resume_id: uuid.UUID | None = None
    saved_job_id: uuid.UUID | None = None
    # The posting as read on the page, only when no saved job is linked.
    posting_text: str | None = Field(default=None, max_length=fa.POSTING_CHARS)
    questions: list[FillQuestionIn] = Field(min_length=1, max_length=fa.MAX_QUESTIONS)


class FillAnswerOut(BaseModel):
    id: str
    option_ids: list[str]
    text: str | None
    sure: bool
    basis: str
    evidence: str
    cached: bool


class SkippedOut(BaseModel):
    id: str
    why: str


class SeenOut(BaseModel):
    """What the AI saw: the résumé by name, where the posting came from, the
    exact text sent (after personal details were taken out)."""

    resume: dict | None
    posting: dict
    prompt: str
    tokens_est: int
    # The résumé's own header name was taken out too (071 C review).
    name_removed: bool = False
    # How many need-to-know profile facts went with the questions (085 A).
    facts: int = 0


class FillAssistOut(BaseModel):
    available: bool
    # "off", "cap", "timeout", "unavailable", "no_resume", or null.
    reason: str | None = None
    answers: list[FillAnswerOut] = Field(default_factory=list)
    skipped: list[SkippedOut] = Field(default_factory=list)
    seen: SeenOut


@router.post("/fill-assist", response_model=FillAssistOut)
@_limiter.limit("30/minute")
async def fill_assist(
    request: Request,
    data: FillAssistIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> FillAssistOut:
    """One AI pass over a page's open questions, from this job's résumé, its
    posting and each question's need-to-know profile facts (085 A)."""
    questions = [
        fa.Question(
            q.id,
            q.text,
            q.kind,
            tuple((o.id, o.label) for o in q.options),
            q.max_len,
        )
        for q in data.questions
    ]
    try:
        out = await fa.fill_assist(
            db,
            user,
            ats=data.ats,
            resume_id=data.resume_id,
            saved_job_id=data.saved_job_id,
            posting_text=data.posting_text,
            questions=questions,
        )
    except fa.NotYours as exc:
        raise HTTPException(status_code=404, detail=f"{exc} not found") from None
    return FillAssistOut(
        available=out.available,
        reason=out.reason,
        answers=[
            FillAnswerOut(
                id=a.id,
                option_ids=a.option_ids,
                text=a.text,
                sure=a.sure,
                basis=a.basis,
                evidence=a.evidence,
                cached=a.cached,
            )
            for a in out.result.answers
        ],
        skipped=[SkippedOut(id=s.id, why=s.why) for s in out.result.skipped],
        seen=SeenOut(
            resume=out.seen.resume,
            posting=out.seen.posting,
            prompt=out.seen.prompt,
            tokens_est=out.seen.tokens_est,
            name_removed=out.seen.name_removed,
            facts=out.seen.facts,
        ),
    )
