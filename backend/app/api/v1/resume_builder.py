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

from fastapi import APIRouter, Depends, Request
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.resume_block import (
    AnsweredSkill,
    BuildApproved,
    BuildChoices,
    BuildGroup,
    BuildPick,
    BuildPreview,
    BuildScore,
    SkillOut,
)
from app.services import apply_resume
from app.services import resume_builder as svc
from app.services import skill_inventory as skills_svc
from app.services.actions import prepare
from app.utils.rate_limit import rate_limit_key

logger = logging.getLogger(__name__)
_limiter = Limiter(key_func=rate_limit_key)

router = APIRouter()

MODEL = prepare.BUILDER


async def _build(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID, data: BuildChoices
) -> tuple[SavedJob, JobListing, svc.Built]:
    return await prepare.build_resume_for(db, user, saved_job_id, data)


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
    inventory = await skills_svc.list_skills(db, user.id)
    ask = skills_svc.to_ask(built.before.missing, [r.skill for r in inventory])
    chosen = {s.lower() for s in (data.skills_on if data else [])}
    return BuildPreview(
        ask=[SkillOut(skill=k, label=skills_svc.label(k, posting)) for k in ask],
        answered=[
            AnsweredSkill(
                skill=k,
                label=skills_svc.label(k, posting),
                level=level,
                added=level == "some" and k.lower() in chosen,
            )
            for k, level in skills_svc.answered(built.before.missing, inventory)
        ],
        no_skills_row=built.no_skills_row,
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
                reworded=p.reworded,
            )
            for p in built.picks
        ],
        file_name=svc.file_name(person, listing.title or ""),
        layout_problem=built.layout_problem,
        # The sheet says "no skills line" on its own (``no_skills_row``).
        notes=[n for n in built.notes if n != svc.NO_SKILLS_ROW],
    )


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
    resume, doc, built = await prepare.approve_resume_for(
        db, user, saved_job_id, data or BuildChoices()
    )
    await db.commit()
    logger.info("resume builder: approved for a job (score %d)", built.after.score)
    return BuildApproved(
        resume_id=resume.id,
        document_id=doc.id,
        filename=resume.filename,
        score=built.after.score,
    )
