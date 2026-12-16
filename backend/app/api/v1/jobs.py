"""Job search endpoints (US1 — Search and Discover Jobs)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.user import User
from app.profile import read as profile_read
from app.profile import switch as profile_switch
from app.schemas.job import JobListingSchema, JobSearchResponse, MatchResponse
from app.services import effective_settings as eff_svc
from app.services import saved_jobs as sj_svc
from app.services.job_search import aggregate_and_deduplicate
from app.services.match import match_resume
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


@router.get("/", response_model=JobSearchResponse)
@_limiter.limit("30/minute")
async def search_jobs(
    request: Request,
    q: str = Query(..., min_length=1, max_length=255, description="Search query"),
    location: str | None = Query(None, max_length=255),
    remote_only: bool = Query(False),
    salary_min: int | None = Query(None, ge=0),
    salary_max: int | None = Query(None, ge=0),
    experience: str | None = Query(None, pattern="^(entry|mid|senior)$"),
    job_type: str | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=50),
    refresh: bool = Query(
        False, description="Fetch live from sources, not just the cached pool"
    ),
    country: str | None = Query(
        None,
        max_length=60,
        description='Keep jobs in this country ("US", "Canada"); "any" for '
        "anywhere. Default: the profile's country when no place is typed.",
    ),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobSearchResponse:
    """Cache-first job search: reads the shared pool; fetches live on refresh or
    when the pool has no matches (one of today's live searches, spec 019).
    Deduplicated and paginated. Kept to one country (spec 082 R3): the one
    asked for, else the profile's when no place is typed; the response says
    which."""
    return await aggregate_and_deduplicate(
        db=db,
        q=q,
        location=location,
        remote_only=remote_only,
        salary_min=salary_min,
        salary_max=salary_max,
        experience=experience,
        job_type=job_type,
        page=page,
        page_size=page_size,
        refresh=refresh,
        user=user,
        country=await search_country(db, user, location, country),
    )


async def search_country(
    db: AsyncSession, user: User, location: str | None, asked: str | None
) -> str | None:
    """The country a search keeps to (spec 082 R3): the one asked for ("any":
    none), else the profile's when no place is typed (so jobs in Spain or
    Thailand don't show for someone in the US); a typed place narrows by
    itself."""
    if asked and asked.strip():
        if asked.strip().lower() == "any":
            return None
        return eff_svc.country_code(asked)
    if location and location.strip():
        return None
    return eff_svc.home_country(await eff_svc.load_profile(db, user.id))


@router.get("/{job_id}", response_model=JobListingSchema)
async def get_job(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobListingSchema:
    """Fetch a single job listing by ID, under the name this user gave it if
    they saved it and fixed its name."""
    listing = await db.scalar(select(JobListing).where(JobListing.id == job_id))
    if not listing:
        raise HTTPException(status_code=404, detail="Job not found")
    out = JobListingSchema.model_validate(listing)
    for field, value in (await sj_svc.own_names(db, user.id, job_id)).items():
        setattr(out, field, value)
    return out


@router.get("/{job_id}/match", response_model=MatchResponse)
async def get_match(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MatchResponse:
    """Resume ↔ job keyword coverage: which skills the job names does the
    user's active resume already show, and which are missing?"""
    listing = await db.scalar(select(JobListing).where(JobListing.id == job_id))
    if not listing:
        raise HTTPException(status_code=404, detail="Job not found")

    resume = await db.scalar(
        select(Resume).where(Resume.user_id == user.id, Resume.is_active.is_(True))
    )
    if await profile_switch.uses_store(db, user):
        # Spec 083, R19 (D12): matched against the master résumé.
        resume = (await profile_read.experience(db, user.id)).resume or resume
    has_resume = bool(resume and resume.extracted_text)
    has_description = bool(listing.description)
    if not has_resume or not has_description:
        return MatchResponse(
            has_resume=has_resume, has_description=has_description, score=0
        )

    result = match_resume(resume.extracted_text, listing.description)
    return MatchResponse(
        has_resume=True,
        has_description=True,
        score=result.score,
        matched=result.matched,
        missing=result.missing,
    )
