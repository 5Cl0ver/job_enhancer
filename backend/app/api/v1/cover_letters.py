"""A cover letter from the first day (spec 061, US9), in Me › Cover letters.

POST /cover-letters/upload: your own letter as a PDF, Word or plain-text
file, for no job yet (the same 10 MB cap and checks as a résumé upload). Pick
which job uses it on the job's page.

POST /cover-letters/draft: a first draft for one job without any stories.
With Smart boost on, it is written from the job and your Main résumé (your
name, email, phone, address and links are taken out first, as Smart boost
promises). Without it, or when the AI can't write one, a plain template to
fill in, with what's known already put in. Nothing is saved.

POST /cover-letters: save a letter you typed or finished from a draft.
"""

import logging
import uuid
from types import SimpleNamespace

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import (
    ai_boost,
    ai_service,
    allowance,
    cover_letters,
    master_profile,
    resume_parser,
)
from app.services import saved_jobs as sj_svc
from app.utils import uploads
from app.utils.company_name import clean_company
from app.utils.rate_limit import rate_limit_key

logger = logging.getLogger(__name__)
_limiter = Limiter(key_func=rate_limit_key)
router = APIRouter()

#: Smart boost's letter drafts: their own daily cap (allowance.DEFAULTS).
KIND = ai_boost.HELPERS["letter"]

NOT_A_LETTER = "Upload a PDF, a Word (.docx) or a plain-text (.txt) file."


class LetterOut(BaseModel):
    id: uuid.UUID
    file_name: str | None = None


class DraftIn(BaseModel):
    model_config = {"extra": "forbid"}

    saved_job_id: uuid.UUID | None = None


class DraftOut(BaseModel):
    text: str
    #: "smart_boost": written by the AI; "template": a plain letter to fill in.
    how: str
    #: One plain line on what happened, shown above the draft.
    note: str


class LetterIn(BaseModel):
    model_config = {"extra": "forbid"}

    text: str = Field(
        ..., min_length=1, max_length=cover_letters.MAX_EDIT_CHARS + 2_000
    )


@router.post("/upload", response_model=LetterOut, status_code=201)
@_limiter.limit("20/minute")
async def upload_letter(
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LetterOut:
    """Your own cover letter, kept in Me. PDF and Word files are kept as they
    are; a .txt file becomes a written letter."""
    content = await file.read(uploads.MAX_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail="That file is empty.")
    if len(content) > uploads.MAX_BYTES:
        raise HTTPException(status_code=400, detail="That file is over 10 MB.")
    try:
        mime = uploads.kind_of(content)
    except uploads.TooBig as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if mime is None:
        text = uploads.plain_text(content)
        if text is None:
            raise HTTPException(status_code=400, detail=NOT_A_LETTER)
        if len(text) > cover_letters.MAX_EDIT_CHARS:
            raise HTTPException(
                status_code=400,
                detail="That cover letter is too long (over 10,000 characters).",
            )
        doc = await cover_letters.upload_own(db, user.id, content, None, None, text)
    else:
        name = uploads.clean_name(file.filename, mime, "Cover letter")
        try:
            text = await resume_parser.parse_resume(content, mime)
        except Exception as e:  # a broken or locked file
            raise HTTPException(
                status_code=400, detail="Couldn't open that file. Try another copy."
            ) from e
        doc = await cover_letters.upload_own(db, user.id, content, mime, name, text)
    await db.commit()
    return LetterOut(id=doc.id, file_name=doc.file_name)


async def _job_of(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID | None
) -> tuple[str, str, str]:
    """The job's (title, company, posting text), the user's own names first."""
    if saved_job_id is None:
        return "", "", ""
    row = (
        await db.execute(
            select(SavedJob, JobListing)
            .join(JobListing, JobListing.id == SavedJob.job_listing_id)
            .where(SavedJob.id == saved_job_id, SavedJob.user_id == user.id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Saved job not found")
    listing = row[1]
    own = await sj_svc.own_names(db, user.id, listing.id)
    title = own.get("title") or listing.title or ""
    company = own.get("company") or clean_company(listing.company) or ""
    return title, company, listing.description or title


@router.post("/draft", response_model=DraftOut)
@_limiter.limit("10/minute")
async def draft_letter(
    request: Request,
    data: DraftIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DraftOut:
    """A first draft that needs no stories: Smart boost writes it from the
    job and your Main résumé, else a plain template to fill in."""
    title, company, posting = await _job_of(db, user, data.saved_job_id)
    name = await cover_letters.signer_name(db, user.id)
    plain = cover_letters.template(name, title, company)

    def template(note: str) -> DraftOut:
        return DraftOut(text=plain, how="template", note=note)

    # Smart boost's own gates, like every other helper (ai_boost.ask): the
    # switch (and the server having an AI at all), the server's pause on AI
    # writing, the switch as saved right now, then today's letter cap and the
    # app's day, given back when nothing was written.
    if not ai_boost.is_on(user):
        return template(
            "Smart boost is off, so here's a letter to fill in. Turn on Smart "
            "boost (or ask your connected AI) to get a draft written for you."
        )
    if not settings.ai_writing_on:
        return template(
            "AI letter writing is paused on this server for now, so here's a "
            "letter to fill in. Or ask your connected AI."
        )
    resume = await master_profile.master_resume(db, user.id)
    if data.saved_job_id is None or resume is None or not resume.extracted_text:
        missing = "a job" if data.saved_job_id is None else "your Main résumé"
        return template(
            f"Smart boost needs {missing} to write a draft, so here's a letter "
            "to fill in."
        )
    me = SimpleNamespace(id=user.id, role=user.role, name=user.name, email=user.email)
    if not await db.scalar(select(User.smart_boost).where(User.id == me.id)):
        return template("Smart boost is off, so here's a letter to fill in.")
    names, private = await ai_boost._personal(db, me)
    resume_text = ai_boost.strip_pii(resume.extracted_text, names, private)
    period = await allowance.boost_take(db, me, KIND)
    if period is None:
        return template(
            "Smart boost has written today's letters, so here's one to fill in. "
            "Try again tomorrow."
        )
    try:
        text, _, _ = await ai_service.generate_cover_letter(
            resume_text, posting, title, company
        )
    except Exception as exc:  # busy, rate-limited or down
        # A timeout may still have been done (and paid for): not given back.
        if not allowance._timed_out(exc):
            await allowance.boost_refund(db, me.id, KIND, period)
        logger.info("letter draft: Smart boost couldn't write one; template given")
        return template(
            "Smart boost couldn't write one just now, so here's a letter to fill in."
        )
    return DraftOut(
        text=cover_letters.signed(text, name),
        how="smart_boost",
        note="Smart boost wrote this from the job and your Main résumé. Read it "
        "over, and add a story of your own later: it makes a letter stand out.",
    )


@router.post("", response_model=LetterOut, status_code=201)
async def save_letter(
    data: LetterIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LetterOut:
    """A letter you typed, or finished from a draft, kept in Me."""
    try:
        doc = await cover_letters.save_own(db, user.id, data.text)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    await db.commit()
    return LetterOut(id=doc.id)
