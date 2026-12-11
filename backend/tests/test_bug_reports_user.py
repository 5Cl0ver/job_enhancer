"""Report a problem from anyone signed in (spec 044, FR-020): into the
owner's Bugs & ideas with the reporter's id, scrubbed, capped, and never
readable back by the user. Invented people and companies throughout."""

import pytest
from sqlalchemy import select

from app.api.v1 import bugs as bugs_api
from app.models.bug_report import BugReport
from app.services import bug_reports as svc


@pytest.fixture(autouse=True)
def _fresh():
    bugs_api._limiter.reset()
    svc._user_sent.clear()
    yield
    bugs_api._limiter.reset()
    svc._user_sent.clear()


async def _reports(db) -> list[BugReport]:
    return list(
        (await db.scalars(select(BugReport).where(BugReport.source == "user"))).all()
    )


@pytest.mark.asyncio
async def test_a_signed_in_user_can_report_a_problem(client, db_session, test_user):
    r = await client.post(
        "/v1/bugs/report",
        json={
            "what": "The résumé didn't attach\nOn the second page",
            "section": "job_catcher",
            "place": "https://jobs.acme.example/apply/R0012345?token=abc#x",
            "context": {"job_catcher": "0.53.0", "device": "computer"},
        },
    )
    assert r.status_code == 201, r.text
    # Nothing of the inbox comes back: only the sender's own report's id,
    # for its screenshots (spec 070 C).
    [report] = await _reports(db_session)
    assert r.json() == {"sent": True, "id": str(report.id)}
    assert report.title == "The résumé didn't attach"
    assert report.actual == "The résumé didn't attach\nOn the second page"
    assert report.section == "job_catcher" and report.type == "bug"
    assert report.place == "jobs.acme.example/apply/R0012345"
    assert report.context == {
        "job_catcher": "0.53.0",
        "device": "computer",
        "reporter": str(test_user.id),
    }


@pytest.mark.asyncio
async def test_a_report_is_scrubbed(client, db_session):
    await client.post(
        "/v1/bugs/report",
        json={"what": "Failed for jamie.north@example.com, code 482913"},
    )
    [report] = await _reports(db_session)
    assert "jamie.north" not in report.actual and "482913" not in report.actual
    assert "jamie.north" not in report.title


@pytest.mark.asyncio
async def test_a_report_takes_a_job_catcher_pass(anon_client, db_session, test_user):
    from tests.api.test_pass_routes import _a_pass

    token = await _a_pass(db_session, test_user)
    r = await anon_client.post(
        "/v1/bugs/report",
        json={"what": "Autofill missed the phone box", "section": "job_catcher"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r.status_code == 201, r.text


@pytest.mark.asyncio
async def test_a_report_needs_a_sign_in(anon_client):
    assert (
        await anon_client.post("/v1/bugs/report", json={"what": "x"})
    ).status_code == 401


@pytest.mark.asyncio
async def test_a_report_needs_words(client):
    assert (await client.post("/v1/bugs/report", json={"what": ""})).status_code == 422
    assert (
        await client.post("/v1/bugs/report", json={"what": "   \n  "})
    ).status_code == 422
    assert (
        await client.post("/v1/bugs/report", json={"what": "x", "section": "email"})
    ).status_code == 422
    # A blank one never counts toward the hourly cap.
    assert svc._user_sent == {}


@pytest.mark.asyncio
async def test_five_a_minute(client):
    for n in range(5):
        r = await client.post("/v1/bugs/report", json={"what": f"Problem {n}"})
        assert r.status_code == 201
    assert (
        await client.post("/v1/bugs/report", json={"what": "One more"})
    ).status_code == 429


@pytest.mark.asyncio
async def test_ten_an_hour_per_person(client, test_user):
    for _ in range(svc.USER_PER_HOUR):
        assert svc.user_can_report(str(test_user.id))
    r = await client.post("/v1/bugs/report", json={"what": "Past the cap"})
    assert r.status_code == 429
    # Someone else still can.
    assert svc.user_can_report("someone-else")


@pytest.mark.asyncio
async def test_a_user_cant_read_the_inbox(client):
    await client.post("/v1/bugs/report", json={"what": "Mine"})
    assert (await client.get("/v1/admin/bugs")).status_code == 403


@pytest.mark.asyncio
async def test_the_owner_sees_it_as_from_a_user(client, admin_client):
    await client.post("/v1/bugs/report", json={"what": "Board looks odd"})
    items = (await admin_client.get("/v1/admin/bugs?source=user")).json()["items"]
    assert [i["title"] for i in items] == ["Board looks odd"]
