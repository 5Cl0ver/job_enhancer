"""Errors the app and Job Catcher catch themselves (spec 032, research R6),
and "Report a problem" from anyone signed in (spec 044, ``POST /v1/bugs/report``).

``POST /v1/bugs/caught`` takes a crash or a failure from anyone signed in
(the app) or a Job Catcher pass. It never stores who sent it, never returns
the report and never says who else hit it: only whether it was kept. 20 a
minute per person. New reports sent in here have caps of their own, apart
from the server's: 20 an hour in all and 5 from any one person (known only
in memory, as a hash); past that, only a "too many" report counts them
(repeats of a kept one always count).
"""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass
from app.models.user import User
from app.schemas.bug_reports import BugContext
from app.services import bug_reports as svc
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)
logger = logging.getLogger(__name__)


class CaughtIn(BaseModel):
    section: Literal["app", "job_catcher"] = "app"
    kind: Literal["crash", "save_failed", "resume_failed", "fill_failed", "other"]
    place: str = Field(default="", max_length=2000)
    message: str = Field(default="", max_length=300)
    context: BugContext = Field(default_factory=BugContext)


class CaughtOut(BaseModel):
    kept: bool


@router.post("/caught", status_code=202, response_model=CaughtOut)
@_limiter.limit("20/minute")
async def caught(
    request: Request,
    data: CaughtIn,
    _user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> CaughtOut:
    kept = await svc.catch_safely(
        db,
        section=data.section,
        kind=data.kind,
        place=data.place,
        message=data.message,
        context=data.context.model_dump(exclude_none=True),
        key=svc.caught_key(data.message) or None,
        sender=str(_user.id),
    )
    try:
        await db.commit()
    except Exception:  # noqa: BLE001 — a report that can't be kept isn't one
        logger.warning("Couldn't keep a caught error", exc_info=True)
        await db.rollback()
        kept = False
    return CaughtOut(kept=kept)


class ReportIn(BaseModel):
    """Report a problem (spec 044): what happened, in the user's words."""

    what: str = Field(min_length=1, max_length=2000)
    section: Literal["app", "job_catcher"] = "app"
    place: str = Field(default="", max_length=2000)
    context: BugContext = Field(default_factory=BugContext)


class ReportOut(BaseModel):
    sent: bool


@router.post("/report", status_code=201, response_model=ReportOut)
@_limiter.limit("5/minute")
async def report(
    request: Request,
    data: ReportIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> ReportOut:
    """Report a problem, from anyone signed in (the app, or Job Catcher with
    its pass), into the owner's Bugs & ideas with the reporter's id. Scrubbed
    like every report; 30 new ones an hour per person (the same one again
    counts up instead). Nothing is sent back: the inbox is the owner's to
    read."""
    # Nothing said is refused before it counts toward the hour's reports.
    if not data.what.strip():
        raise HTTPException(status_code=422, detail="Say what happened.")
    try:
        await svc.user_report(
            db,
            what=data.what,
            place=data.place or None,
            section=data.section,
            context=data.context.model_dump(exclude_none=True),
            reporter=str(user.id),
        )
    except svc.TooManyReports:
        raise HTTPException(
            status_code=429, detail="That's a lot of reports. Try again in an hour."
        ) from None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    await db.commit()
    return ReportOut(sent=True)
