"""Spec 052: a Workday application for a job saved from a job board moves
that saved job to Applied; no copy is made. All names are invented."""

import pytest
from httpx import AsyncClient

from app.services.saved_jobs import site_could_be, title_core

POSTING = (
    "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/"
    "Applications-Developer-II_JR-1001"
)
CREATE = {
    "url": POSTING,
    "title": "Applications Developer II",
    "company": "Northwind",
    "location": "Portland, OR",
}


async def _jobs(client: AsyncClient) -> list[dict]:
    return (await client.get("/v1/saved-jobs/")).json()


async def _save(client: AsyncClient, **job) -> dict:
    r = await client.post("/v1/saved-jobs/manual", json=job)
    assert r.status_code in (200, 201), r.text
    return r.json()


@pytest.mark.asyncio
async def test_a_board_saved_job_with_a_longer_company_name_is_the_one(
    client: AsyncClient,
):
    """Saved from a job board as "Northwind Traders Inc" with "(Hybrid)" on
    its title; the Workday site is just "northwind": that job moves to
    Applied, nothing is created."""
    saved = await _save(
        client,
        url="https://www.linkedin.com/jobs/view/4000000001/",
        title="Applications Developer II (Hybrid)",
        company="Northwind Traders Inc",
        location="Portland, OR",
    )
    r = await client.post(
        "/v1/saved-jobs/mark-applied",
        json={"title": CREATE["title"], "company": "Northwind", "create": CREATE},
    )
    assert r.json() == {"matched": True, "created": False}
    jobs = await _jobs(client)
    assert [j["id"] for j in jobs] == [saved["id"]]
    assert jobs[0]["applied_at"] is not None


@pytest.mark.asyncio
async def test_a_different_title_at_that_company_is_never_the_one(
    client: AsyncClient,
):
    await _save(
        client,
        url="https://www.linkedin.com/jobs/view/4000000002/",
        title="Applications Developer I",
        company="Northwind Traders Inc",
    )
    r = await client.post(
        "/v1/saved-jobs/mark-applied",
        json={"title": CREATE["title"], "company": "Northwind", "create": CREATE},
    )
    assert r.json() == {"matched": True, "created": True}
    jobs = await _jobs(client)
    assert len(jobs) == 2
    assert [j["job_listing"]["title"] for j in jobs if j["applied_at"]] == [
        "Applications Developer II"
    ]


@pytest.mark.asyncio
async def test_two_board_jobs_that_fit_are_never_guessed(client: AsyncClient):
    for n in (3, 4):
        await _save(
            client,
            url=f"https://www.linkedin.com/jobs/view/400000000{n}/",
            title="Applications Developer II",
            company="Northwind Traders Inc",
            location=f"City {n}, OR",
        )
    r = await client.post(
        "/v1/saved-jobs/mark-applied",
        json={"title": CREATE["title"], "company": "Northwind", "create": CREATE},
    )
    assert r.json()["matched"] is True
    jobs = await _jobs(client)
    # Neither saved job was guessed at.
    assert sum(1 for j in jobs if j["applied_at"]) == 1
    assert len(jobs) == 3


@pytest.mark.asyncio
async def test_the_panel_named_job_is_moved_never_copied(client: AsyncClient):
    """The extension matched the page to a saved job: that id is sent and
    that job moves, even with a `create` on the side."""
    saved = await _save(
        client,
        url="https://www.linkedin.com/jobs/view/4000000005/",
        title="Platform Engineer",
        company="Brightwater Analytics",
    )
    r = await client.post(
        "/v1/saved-jobs/mark-applied",
        json={
            "title": "Platform Engineer",
            "company": "Brightwater",
            "saved_job_id": saved["id"],
            "create": {**CREATE, "title": "Platform Engineer"},
        },
    )
    assert r.json() == {"matched": True, "created": False}
    jobs = await _jobs(client)
    assert [j["id"] for j in jobs] == [saved["id"]]
    assert jobs[0]["applied_at"] is not None


def test_a_title_core_drops_extras():
    assert title_core("Applications Developer II (Hybrid)") == (
        "applications developer ii"
    )
    assert title_core("Applications Developer II - JR-1001") == (
        "applications developer ii"
    )
    assert title_core("Analyst [R12345]") == "analyst"
    # Never drops a word that is part of the title.
    assert title_core("Senior Engineer") == "senior engineer"
    assert title_core("Engineer 2") == "engineer 2"


def test_a_site_could_be_the_company_s_first_word():
    assert site_could_be("northwind", "Northwind Traders Inc")
    assert site_could_be("jj", "Juniper & Jasper")
    assert not site_could_be("nova", "Novaline Systems")
    assert not site_could_be("ge", "Ge Aerospace")
    assert not site_could_be("northwind", "Southwind Traders")
