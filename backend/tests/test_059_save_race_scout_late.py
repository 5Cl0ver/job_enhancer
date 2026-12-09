"""Spec 059: a job saved twice at once, a long list of places, and Scout's
last calls just after it finished."""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.scout import ScoutFinding
from app.schemas.saved_job import ManualJobCreate
from app.services import job_facts, scout_runs
from app.services import saved_jobs as svc
from tests.test_scout_results_levels import _report, _run

MANY_PLACES = "; ".join(f"Springfield {n}, IL" for n in range(40))


class TestFitLocation:
    def test_short_place_kept(self):
        assert job_facts.fit_location("Springfield, IL") == "Springfield, IL"

    def test_long_list_cut_after_a_whole_place(self):
        out = job_facts.fit_location(MANY_PLACES)
        assert len(out) <= 255
        assert out.endswith(" and more")
        kept = out.removesuffix(" and more").split("; ")
        assert all(p.startswith("Springfield ") and p.endswith(", IL") for p in kept)

    def test_one_long_name_still_fits(self):
        assert len(job_facts.fit_location("x" * 600)) <= 255


async def test_save_with_many_places(client: AsyncClient):
    job = {
        "url": "https://job-boards.example.com/acme/jobs/123",
        "title": "Desk Technician",
        "company": "Vellacor",
        "location": MANY_PLACES,
    }
    r = await client.post("/v1/saved-jobs/manual", json=job)
    assert r.status_code == 201, r.text
    assert len(r.json()["job_listing"]["location"]) <= 255
    check = await client.post("/v1/saved-jobs/check", json=job)
    assert check.status_code == 200 and check.json()["saved"] is True


async def test_two_saves_at_once_are_one_job(db_session, test_user, monkeypatch):
    data = ManualJobCreate(
        url="https://careers.example.com/jobs",
        title="Desk Technician",
        company="Vellacor",
        location="Springfield, IL",
    )
    first = await svc.save_manual_job(db_session, test_user.id, data)
    await db_session.commit()

    # The second save looked before the first one's listing was there.
    real = db_session.scalar
    looked = []

    async def missed_once(stmt, *a, **kw):
        if not looked and "job_listings.content_hash" in str(stmt):
            looked.append(stmt)
            return None
        return await real(stmt, *a, **kw)

    monkeypatch.setattr(db_session, "scalar", missed_once)
    second = await svc.save_manual_job(db_session, test_user.id, data)
    await db_session.commit()
    monkeypatch.undo()

    assert looked, "the second save never looked for the listing"
    assert second.id == first.id
    count = await db_session.scalar(
        select(func.count())
        .select_from(SavedJob)
        .where(SavedJob.user_id == test_user.id)
    )
    assert count == 1
    listings = await db_session.scalar(select(func.count()).select_from(JobListing))
    assert listings == 1


class TestScoutLateCalls:
    async def test_finish_twice_is_fine(self, db_session, test_user):
        run = await _run(db_session, test_user)
        await scout_runs.finish_run(db_session, test_user.id, str(run.id), "first")
        await db_session.commit()
        again = await scout_runs.finish_run(db_session, test_user.id, str(run.id), "")
        assert again["status"] == "done"
        await db_session.refresh(run)
        assert run.note == "first"

    async def test_job_reported_just_after_finish_is_kept(self, db_session, test_user):
        run = await _run(db_session, test_user)
        await scout_runs.finish_run(db_session, test_user.id, str(run.id), "")
        await db_session.commit()
        await _report(db_session, test_user, run, 1, 8, copy=False)
        found = await db_session.scalar(
            select(func.count())
            .select_from(ScoutFinding)
            .where(ScoutFinding.run_id == run.id)
        )
        assert found == 1

    async def test_long_after_finish_is_refused(self, db_session, test_user):
        run = await _run(db_session, test_user)
        await scout_runs.finish_run(db_session, test_user.id, str(run.id), "")
        run.finished_at = run.finished_at - timedelta(minutes=10)
        await db_session.commit()
        with pytest.raises(ValueError, match="This run is done"):
            await _report(db_session, test_user, run, 1, 8, copy=False)

    async def test_stopped_run_is_refused(self, db_session, test_user):
        run = await _run(db_session, test_user)
        await scout_runs.stop_run(db_session, run.id, test_user.id)
        await db_session.commit()
        with pytest.raises(ValueError, match="This run is stopped"):
            await _report(db_session, test_user, run, 1, 8, copy=False)
