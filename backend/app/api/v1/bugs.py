"""Errors the app and Job Catcher catch themselves (spec 032, research R6),
and "Report a problem" from anyone signed in (spec 044, ``POST /v1/bugs/report``).

``POST /v1/bugs/report/{id}/shots`` adds up to 3 screenshots (JPEG, PNG or
WebP by their bytes, 5 MB each) to a report the user sent themselves, and
``GET /v1/bugs/shots/{id}`` gives one back to the person who sent it (the
owner reads them in Bugs & ideas); anyone else gets a 404 (spec 070 C).
Both take the app's sign-in only, never a Job Catcher pass.

``POST /v1/bugs/caught`` takes a crash or a failure from anyone signed in
(the app) or a Job Catcher pass. It never stores who sent it, never returns
the report and never says who else hit it: only whether it was kept. 20 a
minute per person. New reports sent in here have caps of their own, apart
from the server's: 20 an hour in all and 5 from any one person (known only
in memory, as a hash); past that, only a "too many" report counts them
(repeats of a kept one always count).
"""

import logging
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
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
    # The report, for its screenshots (spec 070 C); only ever the sender's own.
    id: uuid.UUID | None = None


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
        kept = await svc.user_report(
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
    return ReportOut(sent=True, id=kept.id)


class ShotOut(BaseModel):
    id: uuid.UUID
    size: int


@router.post("/report/{report_id}/shots", status_code=201, response_model=ShotOut)
@_limiter.limit("15/minute")
async def add_report_shot(
    request: Request,
    report_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ShotOut:
    """A screenshot on a report the user sent themselves (spec 070 C), sent
    as the picture itself: JPEG, PNG or WebP (by its bytes), 5 MB at most, 3
    a report. Another person's report is a 404, never "not yours"."""
    mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if mime not in svc.SHOT_TYPES:
        raise HTTPException(status_code=415, detail="Send a PNG, JPEG or WebP picture.")
    try:
        await svc.own_report(db, report_id, user.id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > svc.USER_SHOT_MAX_BYTES:
            raise HTTPException(
                status_code=413, detail="A screenshot must be under 5 MB."
            )
    try:
        shot = await svc.add_shot(
            db,
            report_id,
            mime,
            bytes(body),
            reporter_id=user.id,
            max_bytes=svc.USER_SHOT_MAX_BYTES,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except svc.NotAPicture as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc
    except svc.TooManyShots as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    await db.commit()
    return ShotOut(id=shot.id, size=shot.size)


@router.get("/shots/{shot_id}")
async def get_report_shot(
    shot_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """A screenshot the user sent with their own report (spec 070 C); never
    anyone else's. Never cached."""
    try:
        mime, data = await svc.own_shot_bytes(db, shot_id, user.id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(
        content=data,
        media_type=mime,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
