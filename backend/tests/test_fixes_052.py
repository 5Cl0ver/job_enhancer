"""Spec 052 web app fixes. Invented data throughout.

- Remote / hybrid / on-site from the posting's own words; hybrid wins.
- Saved-job times always carry their UTC offset (a day off otherwise).
- POST /captures never a server error on a double send, a NUL or huge pay.
- A job's résumé and cover-letter uploads both stick, one after the other.
"""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient

from app.schemas.saved_job import ManualJobCreate, as_utc
from app.schemas.scout import CaptureIn
from app.services.workplace import is_remote, workplace

DESCRIPTION = "Bramblewood Outfitters is hiring a store analyst. " * 10


class TestWorkplace:
    @pytest.mark.parametrize(
        ("title", "location", "description", "claimed", "want"),
        [
            # The report: a posting marked "(Hybrid)" with the page's remote flag.
            ("Data Analyst (Hybrid)", "Riverton, CO", "", True, "hybrid"),
            ("Data Analyst - Hybrid", "", "", True, "hybrid"),
            ("Data Analyst", "Hybrid - Riverton, CO", "", True, "hybrid"),
            ("Data Analyst", "Remote or Hybrid", "", False, "hybrid"),
            ("Data Analyst", "Riverton, CO", "This is a hybrid role.", True, "hybrid"),
            ("Data Analyst", "", "Workplace type: Hybrid", True, "hybrid"),
            # Hybrid as part of the job's own name isn't the workplace.
            ("Hybrid Cloud Engineer", "Remote", "", False, "remote"),
            ("Data Analyst", "Remote (US)", "", False, "remote"),
            ("Data Analyst", "Riverton, CO", "", True, "remote"),
            ("Data Analyst", "Riverton, CO", "", False, "unknown"),
            ("Data Analyst (On-site)", "Riverton, CO", "", True, "onsite"),
            ("Data Analyst", "Non-remote, Riverton, CO", "", False, "unknown"),
            # A passing mention in the text doesn't make a remote job hybrid.
            (
                "Data Analyst",
                "Remote",
                "We support hybrid teams worldwide.",
                False,
                "remote",
            ),
        ],
    )
    def test_reads_the_posting(self, title, location, description, claimed, want):
        assert workplace(title, location, description, claimed) == want
        assert is_remote(title, location, description, claimed) == (want == "remote")

    def test_a_saved_hybrid_job_is_never_remote(self):
        data = ManualJobCreate(
            url="https://jobs.example.com/1",
            title="Store Analyst (Hybrid)",
            company="Bramblewood Outfitters",
            location="Riverton, CO",
            is_remote=True,
        )
        assert data.is_remote is False

    def test_a_captured_hybrid_job_is_never_remote(self):
        data = CaptureIn(
            url="https://jobs.example.com/1",
            title="Store Analyst",
            company="Bramblewood Outfitters",
            location="Hybrid in Riverton, CO",
            is_remote=True,
            description=DESCRIPTION,
        )
        assert data.is_remote is False


class TestTimes:
    def test_a_zoneless_time_is_sent_as_utc(self):
        naive = datetime(2026, 11, 30, 3, 15)
        assert as_utc(naive) == datetime(2026, 11, 30, 3, 15, tzinfo=UTC)
        aware = datetime(2026, 11, 30, 3, 15, tzinfo=UTC)
        assert as_utc(aware) is aware
        assert as_utc(None) is None

    @pytest.mark.asyncio
    async def test_saved_jobs_list_sends_offsets(self, client: AsyncClient):
        r = await client.post(
            "/v1/saved-jobs/manual",
            json={
                "url": "https://jobs.example.com/analyst",
                "title": "Store Analyst",
                "company": "Bramblewood Outfitters",
            },
        )
        assert r.status_code in (200, 201), r.text
        rows = (await client.get("/v1/saved-jobs/")).json()
        assert rows
        for key in ("last_stage_change", "created_at", "updated_at"):
            stamp = rows[0][key]
            assert stamp.endswith(("Z", "+00:00")), (key, stamp)


class TestCaptureIn:
    def test_nul_characters_and_impossible_pay_are_dropped(self):
        data = CaptureIn(
            url="https://jobs.example.com/1",
            title="Store\x00 Analyst",
            company="Bramblewood Outfitters",
            description=DESCRIPTION + "\x00",
            salary_min=55_000,
            salary_max=9_999_999_999,
            salary_period="yearly",
        )
        assert "\x00" not in data.title and "\x00" not in data.description
        assert data.salary_min == 55_000 and data.salary_max is None


@pytest.mark.asyncio
async def test_a_capture_sent_twice_at_once_updates_instead_of_failing(
    client: AsyncClient, db_session, test_user, monkeypatch
):
    """The second copy finds no row (the first wasn't in yet), then hits the
    unique key on insert: it updates the first copy instead of a 500."""
    from sqlalchemy import select

    from app.models.scout import ScoutCapture, ScoutRun
    from app.services import scout_runs
    from tests.api.test_scout_tracks import IT_ADMIN

    track_id = (await client.post("/v1/scout/tracks", json=IT_ADMIN)).json()["id"]
    mission = (
        await client.post(
            "/v1/scout/missions", json={"source": "linkedin", "track_id": track_id}
        )
    ).json()
    run = (await client.post(f"/v1/scout/missions/{mission['id']}/runs")).json()
    row = await db_session.get(ScoutRun, uuid.UUID(run["id"]))
    row.status = "running"
    await db_session.flush()

    body = CaptureIn(
        url="https://www.linkedin.com/jobs/view/5551234/",
        title="Store Analyst",
        company="Bramblewood Outfitters",
        description=DESCRIPTION,
    )
    assert await scout_runs.record_capture(db_session, test_user.id, body)

    # The race: the look-up misses once, as if the first copy weren't in yet.
    real_scalar = db_session.scalar
    missed = []

    async def scalar(stmt, *a, **kw):
        if not missed and "scout_captures" in str(stmt):
            missed.append(True)
            return None
        return await real_scalar(stmt, *a, **kw)

    monkeypatch.setattr(db_session, "scalar", scalar)
    again = body.model_copy(update={"title": "Store Analyst II"})
    assert await scout_runs.record_capture(db_session, test_user.id, again)
    assert missed
    monkeypatch.setattr(db_session, "scalar", real_scalar)

    rows = (await db_session.scalars(select(ScoutCapture))).all()
    assert len(rows) == 1 and rows[0].title == "Store Analyst II"


@pytest.mark.asyncio
async def test_a_jobs_resume_and_letter_uploads_both_stick(
    client: AsyncClient, db_session, test_user
):
    """Upload a résumé, then a cover letter, on one job: the job keeps both,
    and the saved-jobs list says so (what the job page picks them from)."""
    from tests.test_files_and_tabs_040 import _job
    from tests.test_job_files_upload_042 import DOCX, _docx, _pdf

    job = await _job(db_session, test_user)
    r1 = await client.post(
        f"/v1/saved-jobs/{job.id}/resume/upload",
        files={
            "file": ("Avery CV.pdf", _pdf("Avery Quill\nAnalyst"), "application/pdf")
        },
    )
    r2 = await client.post(
        f"/v1/saved-jobs/{job.id}/cover-letter/upload",
        files={"file": ("Avery letter.docx", _docx("Hello,\nAvery Quill"), DOCX)},
    )
    assert r1.status_code == 201 and r2.status_code == 201, (r1.text, r2.text)
    rows = (await client.get("/v1/saved-jobs/")).json()
    row = next(sj for sj in rows if sj["id"] == str(job.id))
    assert row["resume_id"] == r1.json()["resume_id"]
    assert row["cover_letter_id"] == r2.json()["id"]
