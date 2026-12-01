"""Résumé builder endpoints (spec 047 B): a résumé for one saved job, built
from the user's own pieces, owner only.

POST /saved-jobs/{id}/resume/build gives a preview (the Markdown, the PDF, the
match before and after, every piece with why it is in or out); the user's
toggles and order go in the body and the preview follows them.
POST …/resume/build/approve builds the same way and makes it the job's résumé
(``apply_resume.save_for_job``, ``model_used="builder"``). Approving again
updates that résumé instead of adding another. Nothing is saved that fails
the no-invention check.
"""

import base64
import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.resume_block import (
    BuildApproved,
    BuildChoices,
    BuildGroup,
    BuildPick,
    BuildPreview,
    BuildScore,
    SkillOut,
)
from app.services import apply_resume, master_profile
from app.services import resume_blocks as blocks_svc
from app.services import resume_builder as svc
from app.services import skill_inventory as skills_svc
from app.utils.rate_limit import rate_limit_key

logger = logging.getLogger(__name__)
_limiter = Limiter(key_func=rate_limit_key)

router = APIRouter()

MODEL = "builder"


async def _job(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID
) -> tuple[SavedJob, JobListing]:
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user.id)
    )
    listing = await db.get(JobListing, sj.job_listing_id) if sj else None
    if sj is None or listing is None:
        raise HTTPException(status_code=404, detail="That job isn't yours.")
    return sj, listing


async def _pieces(db: AsyncSession, user: User) -> list:
    """The master's pieces, read again first when there are none yet or the
    master changed since they were read (a new job, a corrected fact): a
    résumé is never built from an old master. Reading again keeps the user's
    edits, tags, on/off and order."""
    rows = await blocks_svc.list_blocks(db, user.id)
    master = await master_profile.master_resume(db, user.id)
    stale = master is None or any(
        b.in_master and b.source_resume_id != master.id for b in rows
    )
    if rows and not stale:
        return rows
    try:
        await blocks_svc.import_master(db, user.id, master)
    except blocks_svc.NoMaster as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    return await blocks_svc.list_blocks(db, user.id)


async def _build(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID, data: BuildChoices
) -> tuple[SavedJob, JobListing, svc.Built]:
    sj, listing = await _job(db, user, saved_job_id)
    rows = await _pieces(db, user)
    choices = svc.Choices(
        on=dict(data.on), order=list(data.order), skills_off=list(data.skills_off)
    )
    have = skills_svc.have(await skills_svc.list_skills(db, user.id))
    try:
        # Drawing the pages to fit the budget takes a moment: off the loop.
        built = await run_in_threadpool(
            svc.build,
            rows,
            listing.description or "",
            title=listing.title or "",
            choices=choices,
            have=have,
        )
    except svc.Invented as exc:
        logger.error("resume builder: no-invention check failed")
        raise HTTPException(
            status_code=422,
            detail="Something went wrong building it, so nothing was saved.",
        ) from exc
    return sj, listing, built


def _pdf(built: svc.Built) -> bytes:
    return built.pdf


def _score(m) -> BuildScore:
    return BuildScore(score=m.score, matched=m.matched, missing=m.missing)


@router.post("/{saved_job_id}/resume/build", response_model=BuildPreview)
@_limiter.limit("40/minute")
async def build_preview(
    request: Request,
    saved_job_id: uuid.UUID,
    data: BuildChoices | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BuildPreview:
    """The résumé for this job from your pieces, as it would be saved."""
    _, listing, built = await _build(db, user, saved_job_id, data or BuildChoices())
    pdf = await run_in_threadpool(_pdf, built)
    person = await apply_resume.person_name(db, user)
    posting = listing.description or ""
    answered = [r.skill for r in await skills_svc.list_skills(db, user.id)]
    ask = skills_svc.to_ask(built.before.missing, answered)
    return BuildPreview(
        ask=[SkillOut(skill=k, label=skills_svc.label(k, posting)) for k in ask],
        added=[SkillOut(skill=k, label=w) for k, w in built.added],
        left_out=[SkillOut(skill=k, label=w) for k, w in built.left_out],
        markdown=built.markdown,
        pdf_base64=base64.b64encode(pdf).decode(),
        pages=built.pages,
        before=_score(built.before),
        after=_score(built.after),
        groups=[BuildGroup(key=g.key, title=g.title) for g in built.groups],
        picks=[
            BuildPick(
                hash=p.hash,
                kind=p.kind,
                text=p.text,
                group=p.group,
                on=p.on,
                choosable=p.choosable,
                reason=p.reason,
                skills=p.skills,
                user_set=p.user_set,
            )
            for p in built.picks
        ],
        file_name=svc.file_name(person, listing.title or ""),
        layout_problem=built.layout_problem,
        notes=built.notes,
    )


async def _made_before(
    db: AsyncSession, user: User, listing: JobListing
) -> tuple[uuid.UUID | None, uuid.UUID | None]:
    """The (document, résumé) the builder made for this job before, if any."""
    doc = await db.scalar(
        select(GeneratedDocument)
        .where(
            GeneratedDocument.user_id == user.id,
            GeneratedDocument.job_listing_id == listing.id,
            GeneratedDocument.document_type == "resume",
            GeneratedDocument.model_used == MODEL,
        )
        .order_by(GeneratedDocument.created_at.desc())
        .limit(1)
    )
    if doc is None:
        return None, None
    resume_id = await db.scalar(
        select(Resume.id).where(Resume.user_id == user.id, Resume.document_id == doc.id)
    )
    return doc.id, resume_id


@router.post("/{saved_job_id}/resume/build/approve", response_model=BuildApproved)
@_limiter.limit("10/minute")
async def approve(
    request: Request,
    saved_job_id: uuid.UUID,
    data: BuildChoices | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BuildApproved:
    """Make the built résumé (with your choices) this job's résumé."""
    sj, listing, built = await _build(db, user, saved_job_id, data or BuildChoices())
    if built.layout_problem:
        raise HTTPException(status_code=422, detail=built.layout_problem)
    person = await apply_resume.person_name(db, user)
    resume, doc = await apply_resume.save_for_job(
        db,
        user,
        sj,
        built.markdown,
        None,
        model=MODEL,
        filename=svc.file_name(person, listing.title or ""),
        reuse=await _made_before(db, user, listing),
    )
    await db.commit()
    logger.info("resume builder: approved for a job (score %d)", built.after.score)
    return BuildApproved(
        resume_id=resume.id,
        document_id=doc.id,
        filename=resume.filename,
        score=built.after.score,
    )
