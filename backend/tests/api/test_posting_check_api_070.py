"""POST /v1/saved-jobs/{id}/posting-check (spec 070 B): the on-demand check,
what the job list then carries, and the per-user rate limit. The network is
always faked (``posting_check.fetch``); invented data only."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.services import posting_check as pc
from app.services.users import create_user
from tests.services.test_posting_check_070 import ICIMS, FakeGet, _job, ans, fx

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    from app.api.v1 import saved_jobs as api

    api._limiter.reset()
    yield
    api._limiter.reset()


@pytest.fixture
def closed_site(monkeypatch):
    get = FakeGet({ICIMS: ans(ICIMS, 200, fx("icims_closed.html"))})
    monkeypatch.setattr(pc, "fetch", get)
    return get


async def test_check_finds_a_closed_posting_and_the_list_shows_it(
    client: AsyncClient, db_session: AsyncSession, test_user: User, closed_site
):
    sj = await _job(db_session, test_user, ICIMS)
    r = await client.post(f"/v1/saved-jobs/{sj.id}/posting-check")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["posting_status"] == "closed"
    assert "The requested job could not be found" in body["posting_closed_reason"]
    checked = datetime.fromisoformat(body["posting_checked_at"])
    assert checked.tzinfo is not None
    assert abs(checked - datetime.now(UTC)) < timedelta(minutes=1)
    assert closed_site.asked == [ICIMS]

    listed = (await client.get("/v1/saved-jobs/")).json()
    row = next(j for j in listed if j["id"] == str(sj.id))
    assert row["posting_status"] == "closed"
    assert row["posting_closed_reason"].startswith("iCIMS says")


async def test_the_users_own_link_is_the_one_checked(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    own = "https://careers.harbor-example.org/jobs/88123"
    sj = await _job(db_session, test_user, ICIMS, custom_apply_url=own)
    get = FakeGet({own: ans(own, 200, fx("generic_open.html"))})
    monkeypatch.setattr(pc, "fetch", get)
    r = await client.post(f"/v1/saved-jobs/{sj.id}/posting-check")
    assert r.json()["posting_status"] == "open"
    assert get.asked == [own]


async def test_changing_the_link_forgets_the_old_check(
    client: AsyncClient, db_session: AsyncSession, test_user: User, closed_site
):
    sj = await _job(db_session, test_user, ICIMS)
    await client.post(f"/v1/saved-jobs/{sj.id}/posting-check")
    r = await client.patch(
        f"/v1/saved-jobs/{sj.id}/listing",
        json={"apply_url": "https://careers.harbor-example.org/jobs/99001"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["posting_status"] is None
    assert r.json()["posting_checked_at"] is None


async def test_someone_elses_job_is_not_found(
    client: AsyncClient, db_session: AsyncSession, closed_site
):
    other = await create_user(db_session, email="other@test.dev", name="Other")
    theirs = await _job(db_session, other, ICIMS)
    r = await client.post(f"/v1/saved-jobs/{theirs.id}/posting-check")
    assert r.status_code == 404
    assert closed_site.asked == []
    r = await client.post(f"/v1/saved-jobs/{uuid.uuid4()}/posting-check")
    assert r.status_code == 404


async def test_rate_limited_per_user(
    client: AsyncClient, db_session: AsyncSession, test_user: User, closed_site
):
    sj = await _job(db_session, test_user, ICIMS)
    codes = [
        (await client.post(f"/v1/saved-jobs/{sj.id}/posting-check")).status_code
        for _ in range(7)
    ]
    assert codes[:6] == [200] * 6
    assert codes[6] == 429
    assert len(closed_site.asked) == 6  # the refused one never reached the site


async def test_never_checked_jobs_list_as_null(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, ICIMS)
    row = next(
        j for j in (await client.get("/v1/saved-jobs/")).json() if j["id"] == str(sj.id)
    )
    assert row["posting_status"] is None
    assert row["posting_checked_at"] is None
