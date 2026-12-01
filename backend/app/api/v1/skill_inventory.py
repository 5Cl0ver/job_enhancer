"""Skills I have (spec 047 C), owner only.

GET/PUT/DELETE /skill-inventory: the user's answers (have, some, no), one per
skill, edited in Settings or answered on a quick card. GET
/saved-jobs/{id}/skills: the posting's skills the master résumé doesn't show
and the user hasn't answered yet (the cards on the job's page).
"""

import logging
import uuid

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.resume_block import SkillOut
from app.schemas.skill_inventory import JobSkillsOut, SkillItem, SkillSet
from app.services import master_profile, match
from app.services import skill_inventory as svc
from app.services.bots import rescore
from app.utils.rate_limit import rate_limit_key

logger = logging.getLogger(__name__)
_limiter = Limiter(key_func=rate_limit_key)

router = APIRouter()
job_router = APIRouter()


def _item(row) -> SkillItem:
    return SkillItem(
        skill=row.skill,
        label=svc.label(row.skill),
        level=row.level,
        updated_at=row.updated_at,
    )


@router.get("", response_model=list[SkillItem])
async def list_skills(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[SkillItem]:
    """Your answers, A to Z."""
    return [_item(r) for r in await svc.list_skills(db, user.id)]


@router.put("", response_model=SkillItem)
@_limiter.limit("60/minute")
async def set_skill(
    request: Request,
    data: SkillSet,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SkillItem:
    """Keep (or change) your answer for one skill."""
    try:
        row = await svc.set_level(db, user.id, data.skill, data.level)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    await db.refresh(row)
    background.add_task(rescore.after_change, user.id, rescore.AFTER_SKILL)  # 050 C
    return _item(row)


@router.delete("", status_code=204)
@_limiter.limit("60/minute")
async def remove_skill(
    request: Request,
    background: BackgroundTasks,
    skill: str = Query(min_length=1, max_length=40),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Forget one answer: the skill is asked again when a job names it."""
    if not await svc.remove(db, user.id, skill):
        raise HTTPException(status_code=404, detail="That skill isn't in your list.")
    await db.commit()
    background.add_task(rescore.after_change, user.id, rescore.AFTER_SKILL)  # 050 C
    return Response(status_code=204)


@job_router.get("/{saved_job_id}/skills", response_model=JobSkillsOut)
@_limiter.limit("60/minute")
async def skills_to_ask(
    request: Request,
    saved_job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobSkillsOut:
    """The posting's skills your master résumé doesn't show, not answered yet."""
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user.id)
    )
    listing = await db.get(JobListing, sj.job_listing_id) if sj else None
    if sj is None or listing is None:
        raise HTTPException(status_code=404, detail="That job isn't yours.")
    master = await master_profile.master_resume(db, user.id)
    if master is None or not (master.extracted_text or "").strip():
        return JobSkillsOut(ask=[], no_master=True)
    posting = listing.description or ""
    missing = match.match_resume(master.extracted_text, posting).missing
    answered = [r.skill for r in await svc.list_skills(db, user.id)]
    return JobSkillsOut(
        ask=[
            SkillOut(skill=k, label=svc.label(k, posting))
            for k in svc.to_ask(missing, answered)
        ]
    )
