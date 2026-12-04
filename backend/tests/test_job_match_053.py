"""Which saved job an application page is (spec 053), the server's half.
Invented data.

- A saved job carries its posting's own ids (a requisition id, a labelled
  job id) read from its text: Job Catcher knows the company's application by
  them, whatever each side calls the company.
- The extension's change check notices a résumé type given another résumé:
  Job Catcher never shows the job's old résumé.
- The user's "Yes, this is <job>" teaches the job its application link from
  a board, an aggregator or a careers page; never over the company's own
  applicant-system listing.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import saved_jobs as sj_svc
from app.services.posting_refs import posting_refs

DESCRIPTION = (
    "Full job description\nPosition Type\nFull Time\nLocation\n"
    "12 Example Way, Lakemont, Zedland 00000\nJob ID\nR-55123\n\n"
    "Become part of the Quillfeather Gear team. Since 2019 we pay $85,000."
)


async def _saved(
    db: AsyncSession,
    user: User,
    url: str = "https://www.indeed.com/viewjob?jk=aa11bb22cc33dd44",
    description: str = DESCRIPTION,
) -> SavedJob:
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=uuid.uuid4().hex,
        source="extension",
        title="Platform Engineer I",
        company="Quillfeather Gear",
        location="12 Example Way, Lakemont, ZZ 00000",
        description=description,
        apply_url=url,
        content_hash=uuid.uuid4().hex,
        company_normalized="quillfeather gear",
        title_normalized="platform engineer i",
    )
    db.add(listing)
    await db.flush()
    sj = SavedJob(id=uuid.uuid4(), user_id=user.id, job_listing_id=listing.id)
    db.add(sj)
    await db.commit()
    return sj


def test_posting_refs_read_like_the_extension():
    # The same cases as extension/test/job-match-053.spec.js.
    assert posting_refs("Location\nLakemont\nJob ID\nR-55123\n\nBecome part") == [
        "req:55123"
    ]
    assert posting_refs("Requisition ID: JR-1001-2") == ["req:1001-2"]
    assert posting_refs("Job ID: 48213 · posted today") == ["id:48213"]
    assert posting_refs("Position #: AB-9921") == ["id:ab9921"]
    assert posting_refs("Since 2019, $85,000 a year, Lakemont ZZ 00000, R2 unit") == []
    assert posting_refs("Senior Analyst (REQ-0042123)", None) == ["req:42123"]


@pytest.mark.asyncio
async def test_the_summary_carries_the_postings_ids(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    await _saved(db_session, test_user)
    (job,) = (await client.get("/v1/saved-jobs/summary")).json()["jobs"]
    assert job["refs"] == ["req:55123"]
    assert "description" not in job  # read for its ids, never sent


@pytest.mark.asyncio
async def test_a_resume_type_given_another_resume_changes_the_version(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _saved(db_session, test_user)
    first = Resume(
        id=uuid.uuid4(),
        user_id=test_user.id,
        filename="wren-one.pdf",
        mime_type="application/pdf",
        file_size_bytes=4,
        file_data=b"%PDF",
        is_active=False,
    )
    second = Resume(
        id=uuid.uuid4(),
        user_id=test_user.id,
        filename="wren-two.pdf",
        mime_type="application/pdf",
        file_size_bytes=4,
        file_data=b"%PDF",
        is_active=False,
    )
    track = ResumeTrack(user_id=test_user.id, name="Data", resume_id=first.id)
    db_session.add_all([first, second, track])
    await db_session.flush()
    row = await db_session.get(SavedJob, sj.id)
    row.track_id = track.id
    await db_session.commit()
    before = (await client.get("/v1/saved-jobs/summary")).json()
    assert before["jobs"][0]["resume_id"] == str(first.id)

    # Only the type changes (the saved job itself is untouched); a second
    # later, as SQLite keeps whole seconds.
    track.resume_id = second.id
    track.updated_at = datetime.now(UTC) + timedelta(seconds=2)
    await db_session.commit()
    after = (
        await client.get(f"/v1/saved-jobs/summary?version={before['version']}")
    ).json()
    assert after["changed"] is True
    assert after["jobs"][0]["resume_id"] == str(second.id)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "listing",
    [
        "https://www.indeed.com/viewjob?jk=aa11bb22cc33dd44",  # a board
        "https://www.jobs-aggregator.example/us/job/platform-engineer-i--e4631",  # an aggregator
        "https://quillfeather.example/careers/platform-engineer-i",  # a careers page
    ],
)
async def test_yes_teaches_the_job_its_application(
    db_session: AsyncSession, test_user: User, listing: str
):
    sj = await _saved(db_session, test_user, url=listing)
    page = "https://quillfeather.wd1.myworkdayjobs.com/en-US/careers/job/Lakemont-Zedland/Platform-Engineer-I_R-55123/apply/applyManually"
    assert await sj_svc.learn_company_link(db_session, test_user.id, sj.id, page)
    await db_session.refresh(sj)
    assert sj.custom_apply_url == page and sj.apply_url_learned is True


@pytest.mark.asyncio
async def test_a_listing_on_an_applicant_system_learns_nothing(
    db_session: AsyncSession, test_user: User
):
    sj = await _saved(
        db_session,
        test_user,
        url="https://quillmere.applytojob.com/apply/Ab3dE5fG7h/Mobile-App-Builder",
    )
    page = "https://jobs.jobvite.com/quillmere/job/oQwErTy1/apply"
    assert not await sj_svc.learn_company_link(db_session, test_user.id, sj.id, page)


PAGE = "https://quillfeather.wd1.myworkdayjobs.com/en-US/careers/job/Lakemont-Zedland/Platform-Engineer-I_R-55123/apply/applyManually"


@pytest.mark.asyncio
async def test_not_this_job_undoes_the_link_learned_from_that_page(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _saved(db_session, test_user)
    assert await sj_svc.learn_company_link(db_session, test_user.id, sj.id, PAGE)
    await db_session.commit()
    # Another page (another posting) never undoes it.
    other = PAGE.replace("R-55123", "R-55999")
    r = await client.post(
        f"/v1/saved-jobs/{sj.id}/company-link/forget", json={"url": other}
    )
    assert r.status_code == 200 and r.json() == {"forgot": False}
    # The same posting (another step of it) does.
    step = PAGE.replace("/applyManually", "/myInformation")
    r = await client.post(
        f"/v1/saved-jobs/{sj.id}/company-link/forget", json={"url": step}
    )
    assert r.json() == {"forgot": True}
    await db_session.refresh(sj)
    assert sj.custom_apply_url is None and sj.apply_url_learned is False


@pytest.mark.asyncio
async def test_not_this_job_never_touches_a_link_the_user_set(
    db_session: AsyncSession, test_user: User
):
    sj = await _saved(db_session, test_user)
    sj.custom_apply_url = PAGE
    sj.apply_url_learned = False
    await db_session.commit()
    assert not await sj_svc.forget_company_link(db_session, test_user.id, sj.id, PAGE)
    await db_session.refresh(sj)
    assert sj.custom_apply_url == PAGE


def test_jazzhr_names_its_posting():
    assert (
        sj_svc.posting_level_id(
            "https://quillmere.applytojob.com/apply/Ab3dE5fG7h/Mobile-App-Builder"
        )
        == "ab3de5fg7h"
    )
    assert sj_svc.posting_level_id("https://quillmere.applytojob.com/apply") is None
