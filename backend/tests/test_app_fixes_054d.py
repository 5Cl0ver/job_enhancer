"""Spec 054 D: the app's fixes from the 0.59.0 tester run (D2 is in
tests/bots/test_onsite_only_054.py).

- D3: a job site's name ("LinkedIn Jobs") is never saved as the company; a
  copy saved that way can be folded into the real job with "Same job as…".
- D5: Report a problem allows a real test session's reports in an hour, and
  the same report again counts up instead of adding (or counting) another.

Invented people, companies and places throughout; no network, no AI.
"""

import uuid

import pytest
from sqlalchemy import select

from app.api.v1 import bugs as bugs_api
from app.models.bug_report import BugReport
from app.models.saved_job import SavedJob
from app.services import bug_reports as svc
from app.services.site_names import fix_site_company, is_site_name, site_listing_name


# --------------------------------------------------------------------------- #
# D3: a job site's name is never the company
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "name",
    ["LinkedIn Jobs", "linkedin jobs", "Indeed Careers", "LinkedIn Jobs - Orbitly"],
)
def test_a_site_listing_name_is_never_a_company(name):
    assert site_listing_name(name) and is_site_name(name)


@pytest.mark.parametrize("name", ["LinkedIn", "Indeed", "indeed.com"])
def test_a_bare_site_name_may_be_an_employer(name):
    assert is_site_name(name) and not site_listing_name(name)


@pytest.mark.parametrize("name", ["Orbitly", "Linkwell Jobs Co", "Diceworth Labs", ""])
def test_employers_are_not_site_names(name):
    assert not is_site_name(name)


@pytest.mark.parametrize(
    ("title", "company", "want"),
    [
        (
            "Desk Technician I at Brightline Electric — Vewynmi, OR | LinkedIn",
            "LinkedIn Jobs",
            ("Desk Technician I", "Brightline Electric"),
        ),
        (
            "IT Tech - Level 2 at Orbitly - Lakemont, ZZ | LinkedIn",
            "LinkedIn",
            ("IT Tech - Level 2", "Orbitly"),
        ),
        # A bare site name may be the employer: split only on the site's tab.
        ("Product Manager at Scale", "Indeed", ("Product Manager at Scale", "Indeed")),
        (
            "Product Manager at Scale - Lakemont, ZZ",
            "LinkedIn",
            ("Product Manager at Scale - Lakemont, ZZ", "LinkedIn"),
        ),
        # Nothing to read it from: as it was (the save then refuses it).
        ("Desk Technician I", "LinkedIn Jobs", ("Desk Technician I", "LinkedIn Jobs")),
        # A real company is never touched.
        ("Analyst at Scale", "Orbitly", ("Analyst at Scale", "Orbitly")),
    ],
)
def test_the_real_company_is_read_from_the_title(title, company, want):
    assert fix_site_company(title, company) == want


def _job(**kw):
    return {
        "url": "https://www.linkedin.com/jobs/view/4400000001/",
        "title": "Desk Technician I at Brightline Electric — Vewynmi, OR",
        "company": "LinkedIn Jobs",
        "location": "Vewynmi, OR",
        "origin": "extension",
        **kw,
    }


@pytest.mark.asyncio
async def test_a_site_name_save_keeps_the_real_company(client):
    r = await client.post("/v1/saved-jobs/manual", json=_job())
    assert r.status_code == 201, r.text
    listing = r.json()["job_listing"]
    assert (listing["title"], listing["company"]) == (
        "Desk Technician I",
        "Brightline Electric",
    )


@pytest.mark.asyncio
async def test_a_site_name_with_no_company_to_read_is_refused(client):
    r = await client.post("/v1/saved-jobs/manual", json=_job(title="Desk Technician I"))
    assert r.status_code == 422
    assert "job site's name" in r.json()["detail"]


async def _saved(client, **kw) -> dict:
    r = await client.post("/v1/saved-jobs/manual", json=kw)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.asyncio
async def test_a_site_name_copy_links_as_the_same_job(client, db_session):
    real = await _saved(
        client,
        url="https://careers-brightline.icims.com/jobs/1234/desk-technician-i/job",
        title="Desk Technician I",
        company="Brightline Electric",
        location="Vewynmi, OR",
    )
    # A copy an older Job Catcher made, as it is stored (no longer savable).
    copy = await _saved(
        client,
        url="https://www.linkedin.com/jobs/view/4400000002/",
        title="Desk Technician I",
        company="Brightline Electric",
        location="Vewynmi, OR, United States",
    )
    sj = await db_session.get(SavedJob, uuid.UUID(copy["id"]))
    sj.custom_company = "LinkedIn Jobs"
    await db_session.commit()

    options = await client.get(f"/v1/saved-jobs/{copy['id']}/link-options")
    assert options.status_code == 200
    assert real["id"] in [o["saved_job_id"] for o in options.json()]
    r = await client.post(
        f"/v1/saved-jobs/{copy['id']}/link", json={"target_id": real["id"]}
    )
    assert r.status_code == 200, r.text
    await db_session.refresh(sj)
    assert sj.is_archived
    # Undo brings it back.
    r = await client.post(f"/v1/saved-jobs/{copy['id']}/unlink", json=r.json()["undo"])
    assert r.status_code == 204
    await db_session.refresh(sj)
    assert not sj.is_archived


@pytest.mark.asyncio
async def test_a_real_job_is_still_never_folded_away(client):
    a = await _saved(
        client,
        url="https://jobs.example.com/a",
        title="Desk Technician I",
        company="Brightline Electric",
    )
    b = await _saved(
        client,
        url="https://jobs.example.com/b",
        title="Desk Technician II",
        company="Brightline Electric",
    )
    r = await client.post(f"/v1/saved-jobs/{a['id']}/link", json={"target_id": b["id"]})
    assert r.status_code == 409


# --------------------------------------------------------------------------- #
# D5: Report a problem fits a real test session; repeats merge
# --------------------------------------------------------------------------- #
@pytest.fixture
def _fresh_limits():
    bugs_api._limiter.reset()
    svc._user_sent.clear()
    yield
    bugs_api._limiter.reset()
    svc._user_sent.clear()


async def _user_reports(db) -> list[BugReport]:
    return list(
        (await db.scalars(select(BugReport).where(BugReport.source == "user"))).all()
    )


def test_the_hourly_cap_fits_a_test_session():
    # The tester filed ~35 over 5 hours, up to 10+ in one hour.
    assert svc.USER_PER_HOUR >= 30


@pytest.mark.asyncio
async def test_the_same_report_again_counts_up(client, db_session, _fresh_limits):
    body = {
        "what": "The phone box stayed empty\nOn step 2",
        "section": "job_catcher",
        "place": "jobs.example.com/apply/step-2",
    }
    for _ in range(3):
        assert (await client.post("/v1/bugs/report", json=body)).status_code == 201
    [report] = await _user_reports(db_session)
    await db_session.refresh(report)
    assert report.count == 3
    # Only the first was a new report against the hour's cap.
    assert sum(len(v) for v in svc._user_sent.values()) == 1


@pytest.mark.asyncio
async def test_another_page_or_problem_is_its_own_report(
    client, db_session, _fresh_limits
):
    base = {"what": "The phone box stayed empty", "section": "job_catcher"}
    await client.post("/v1/bugs/report", json={**base, "place": "jobs.example.com/a"})
    await client.post("/v1/bugs/report", json={**base, "place": "jobs.example.com/b"})
    await client.post(
        "/v1/bugs/report",
        json={
            **base,
            "what": "The email box stayed empty",
            "place": "jobs.example.com/a",
        },
    )
    assert len(await _user_reports(db_session)) == 3


@pytest.mark.asyncio
async def test_repeats_still_merge_past_the_cap(
    client, db_session, test_user, _fresh_limits
):
    body = {"what": "Résumé didn't attach", "place": "jobs.example.com/apply"}
    assert (await client.post("/v1/bugs/report", json=body)).status_code == 201
    for _ in range(svc.USER_PER_HOUR):
        svc.user_can_report(str(test_user.id))
    # A new one past the cap is refused; the same one again still counts up.
    new = await client.post("/v1/bugs/report", json={"what": "Something else"})
    assert new.status_code == 429
    assert (await client.post("/v1/bugs/report", json=body)).status_code == 201
    [report] = await _user_reports(db_session)
    await db_session.refresh(report)
    assert report.count == 2


@pytest.mark.asyncio
async def test_a_report_with_new_details_is_its_own(client, db_session, _fresh_limits):
    first = {"what": "The phone box stayed empty", "place": "jobs.example.com/a"}
    # Same first line, a new detail: never merged away (spec 054 review).
    more = {**first, "what": "The phone box stayed empty\nAlso the extension box"}
    assert (await client.post("/v1/bugs/report", json=first)).status_code == 201
    assert (await client.post("/v1/bugs/report", json=more)).status_code == 201
    reports = await _user_reports(db_session)
    assert sorted(r.actual for r in reports) == sorted([first["what"], more["what"]])
