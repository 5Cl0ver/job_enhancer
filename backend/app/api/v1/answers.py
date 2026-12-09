"""Quick-card suggestions for Job Catcher (spec 060 B).

POST /v1/answers/suggest: the questions a fill left for the user → for each,
the user's own EARLIER QUESTION that asks the same thing, if any (its key
and its wording). No answer is returned and none is ever sent to the AI:
only the wording of questions is compared. Job Catcher looks the answer up
in its own copy. Built on Smart boost (the person's switch, the caps, the
cache, personal details stripped). It answers ``{available: false, reason,
suggestions: []}`` (never an error) when the switch is off, a cap is hit or
the AI fails: the cards work without it. The rules are in
``services/answer_suggest``.
"""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass
from app.models.user import User
from app.services import answer_suggest as svc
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
    """Suggestions for a step's open questions, from your own answers."""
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
