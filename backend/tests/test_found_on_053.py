"""Spec 053: "How did you hear about us?" comes only from where the job was
found. The apply brief says which job board a job was saved from, or nothing
when its link is the company's own page (then the user answers it). The
saved-jobs summary carries each job's pay currency, so a pay in another
currency is never filled. Invented companies only."""

import uuid
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services.apply_runs import found_on


@pytest.mark.parametrize(
    ("url", "board"),
    [
        ("https://www.indeed.com/viewjob?jk=0123abcd", "Indeed"),
        ("https://www.linkedin.com/jobs/view/4000000001/", "LinkedIn"),
        ("https://www.ziprecruiter.com/c/Northwind/Job/Clerk", "ZipRecruiter"),
        ("https://builtin.com/job/clerk/123", "Built In"),
        ("https://app.joinhandshake.com/jobs/123", "Handshake"),
        ("https://northwind.joinhandshake.com/jobs/123", "Handshake"),
        ("https://northwind.wd5.myworkdayjobs.com/en-US/External/job/X_JR-1", ""),
        ("https://job-boards.greenhouse.io/northwind/jobs/123", ""),
        ("https://notindeed.com/job/1", ""),
        ("", ""),
        (None, ""),
    ],
)
def test_found_on(url: str | None, board: str) -> None:
    assert found_on(url) == board


def test_playbook_never_guesses_pay_how_heard_or_signatures() -> None:
    text = (Path(__file__).parents[1] / "app" / "apply" / "playbook.md").read_text(
        encoding="utf-8"
    )
    assert "job.found_on" in text
    assert "middle of the posting's range" not in text
    assert "never type a number yourself" in text
    assert "A signature is the user's" in text
    assert "Keep going" in text and "same single `ask_questions`" in text


@pytest.mark.asyncio
async def test_the_summary_carries_each_jobs_currency(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    async def job(**pay) -> SavedJob:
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
            salary_min=90000,
            salary_max=110000,
            **pay,
        )
        db_session.add(listing)
        await db_session.flush()
        sj = SavedJob(user_id=test_user.id, job_listing_id=listing.id)
        db_session.add(sj)
        await db_session.commit()
        return sj

    cad = await job(currency="CAD")
    usd = await job()
    jobs = {
        j["id"]: j for j in (await client.get("/v1/saved-jobs/summary")).json()["jobs"]
    }
    assert jobs[str(cad.id)]["currency"] == "CAD"
    assert jobs[str(usd.id)]["currency"] == "USD"  # the listing's default
