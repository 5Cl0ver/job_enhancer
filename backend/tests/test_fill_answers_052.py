"""Spec 052: what Job Catcher needs to answer choice questions right.

- The saved-jobs summary carries each job's pay, so a pay expectation outside
  the job's range (or a yearly one for an hourly job) is left for the user.
- The autofill bundle carries the years the résumé's dated jobs add up to
  (the app's one years value, 050 C) for "How many years of experience?".

Invented people and companies only.
"""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User


async def _job(db: AsyncSession, user: User, **pay) -> SavedJob:
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=f"x_{uuid.uuid4().hex[:8]}",
        source="manual",
        title="Support Technician",
        company="Northwind Labs",
        location="Harborview, OR",
        apply_url=f"https://example.com/jobs/{uuid.uuid4().hex[:6]}",
        content_hash=uuid.uuid4().hex,
        title_normalized="support technician",
        company_normalized="northwind labs",
        **pay,
    )
    db.add(listing)
    await db.flush()
    sj = SavedJob(user_id=user.id, job_listing_id=listing.id)
    db.add(sj)
    await db.commit()
    return sj


@pytest.mark.asyncio
async def test_the_summary_carries_each_jobs_pay(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    hourly = await _job(
        db_session, test_user, salary_min=28, salary_max=38, salary_period="hourly"
    )
    unknown = await _job(db_session, test_user)
    jobs = {
        j["id"]: j for j in (await client.get("/v1/saved-jobs/summary")).json()["jobs"]
    }
    assert jobs[str(hourly.id)]["salary_min"] == 28
    assert jobs[str(hourly.id)]["salary_max"] == 38
    assert jobs[str(hourly.id)]["salary_period"] == "hourly"
    assert jobs[str(unknown.id)]["salary_min"] is None
    assert jobs[str(unknown.id)]["salary_period"] is None


@pytest.mark.asyncio
async def test_the_bundle_carries_the_resumes_years(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    # No résumé: unknown, never 0.
    assert (await client.get("/v1/autofill/bundle")).json()["years_experience"] is None
    db_session.add(
        Resume(
            id=uuid.uuid4(),
            user_id=test_user.id,
            filename="wren.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text="WREN CALLOWAY",
            is_active=True,
            parsed_history={
                "work": [
                    # Jobs at the same time count once (2018-03 … 2023-02 = 5 years).
                    {
                        "title": "Technician",
                        "company": "Tidewell Labs",
                        "start_year": 2018,
                        "start_month": 3,
                        "end_year": 2023,
                        "end_month": 2,
                    },
                    {
                        "title": "Weekend Help Desk",
                        "company": "Brightwater Co",
                        "start_year": 2019,
                        "start_month": 1,
                        "end_year": 2020,
                        "end_month": 12,
                    },
                ],
                "education": [],
            },
            parsed_history_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    b = (await client.get("/v1/autofill/bundle")).json()
    assert b["years_experience"] == 5
