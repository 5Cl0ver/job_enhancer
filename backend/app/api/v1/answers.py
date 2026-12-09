"""Quick-card suggestions for Job Catcher (spec 060 B).

POST /v1/answers/suggest: the questions a fill left for the user → for each,
at most one suggestion taken from the user's OWN kept answers and everyday
profile facts, with the earlier question it came from. Built on Smart boost
(the person's switch, the caps, the cache, personal details stripped). It
answers ``{available: false, reason, suggestions: []}`` (never an error) when
the switch is off, a cap is hit or the AI fails: the cards work without it.
The rules are in ``services/answer_suggest``.
"""

from typing import Literal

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

    # The site the questions are on. Not used for the suggestion and never
    # sent to the AI: a question means the same on every site.
    host: str | None = Field(default=None, max_length=255)
    questions: list[QuestionIn] = Field(min_length=1, max_length=svc.MAX_QUESTIONS)


class SuggestionOut(BaseModel):
    id: str
    answer: str
    # The user's earlier question (or the profile fact) it came from, and
    # what they answered then.
    from_question: str
    from_answer: str
    source: Literal["answer", "profile"]
    confidence: Literal["high", "medium"]


class SuggestOut(BaseModel):
    available: bool
    # Why nothing (or nothing more): "off", "unavailable" (a cap or a
    # failure), "nothing_known" (no kept answers yet), "private" (every
    # question was personal: none was sent).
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
            SuggestionOut(
                id=s.id,
                answer=s.answer,
                from_question=s.from_question,
                from_answer=s.from_answer,
                source=s.source,
                confidence=s.confidence,
            )
            for s in out.suggestions
        ],
    )
