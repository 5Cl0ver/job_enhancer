"""Board search finds what's in the app however it's typed (new-user UX test
2026-12-09: "IT help desk" in "Portland OR" found nothing while 48 Portland
jobs were in the app, stored as "Portland, OR"). Invented data."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job_listing import JobListing
from app.models.usage import UsageCounter
from app.services import job_search
from app.services.dedup import job_content_hash, normalize

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    from app.api.v1 import jobs as jobs_api

    jobs_api._limiter.reset()
    yield


async def _job(
    db: AsyncSession, title: str, location: str, description: str = ""
) -> None:
    tn, cn, ln = normalize(title), normalize("Acme"), normalize(location)
    db.add(
        JobListing(
            id=uuid.uuid4(),
            external_id=f"manual:{uuid.uuid4()}",
            source="manual",
            title=title,
            company="Acme",
            location=location,
            description=description,
            is_remote=False,
            apply_url="https://example.com/job",
            content_hash=job_content_hash(tn, cn, ln),
            title_normalized=tn,
            company_normalized=cn,
        )
    )
    await db.flush()


async def _titles(client: AsyncClient, q: str, location: str | None = None) -> set[str]:
    params = {"q": q} | ({"location": location} if location else {})
    r = await client.get("/v1/jobs/", params=params)
    assert r.status_code == 200
    return {j["title"] for j in r.json()["results"]}


@pytest.fixture(autouse=True)
def _no_live(monkeypatch):
    """Nothing here is fetched from a job site."""

    async def nothing(*_a, **_k):
        return None

    monkeypatch.setattr(job_search, "_ingest_live", nothing)


@pytest.mark.parametrize(
    "typed",
    [
        "Portland OR",
        "Portland, OR",
        "portland or",
        "Portland, Oregon",
        "Portland Oregon",
        "Portland, OR 97201",
    ],
)
async def test_a_city_and_state_however_typed(
    client: AsyncClient, db_session: AsyncSession, typed
):
    await _job(db_session, "Help Desk Technician", "Portland, OR")
    await _job(db_session, "Help Desk Analyst", "Portland, OR, US")
    await _job(db_session, "Help Desk Lead", "Portland, Oregon")
    await _job(db_session, "Help Desk Agent", "Portland, ME")
    await _job(db_session, "Help Desk Tech", "Salem, OR")
    assert await _titles(client, "help desk", typed) == {
        "Help Desk Technician",
        "Help Desk Analyst",
        "Help Desk Lead",
    }


async def test_a_state_alone(client: AsyncClient, db_session: AsyncSession):
    await _job(db_session, "Help Desk Technician", "Portland, OR")
    await _job(db_session, "Help Desk Tech", "Salem, Oregon")
    await _job(db_session, "Help Desk Agent", "Portland, ME")
    assert await _titles(client, "help desk", "OR") == {
        "Help Desk Technician",
        "Help Desk Tech",
    }


async def test_a_place_without_a_state_is_matched_as_typed(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(db_session, "Analyst", "Portland, OR")
    await _job(db_session, "Analyst II", "Remote")
    assert await _titles(client, "analyst", "Remote") == {"Analyst II"}
    assert await _titles(client, "analyst", "Portland") == {"Analyst"}


@pytest.mark.parametrize(
    ("typed", "title"),
    [
        ("women's health", "Women's Health Nurse"),
        ("McDonald's crew", "McDonald's Crew Member"),
        ("R&D engineer", "R&D Engineer"),
        ("AT&T", "AT&T Retail Associate"),
    ],
)
async def test_an_apostrophe_or_ampersand_is_part_of_the_word(
    client: AsyncClient, db_session: AsyncSession, typed, title
):
    await _job(db_session, title, "Austin, TX")
    await _job(db_session, "Line Cook", "Austin, TX")
    assert await _titles(client, typed) == {title}


async def test_a_short_word_at_the_end_of_a_line(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(
        db_session, "Support Analyst", "Austin, TX", "Help desk work in\nIT\nand more."
    )
    assert await _titles(client, "IT support") == {"Support Analyst"}


async def test_a_place_typed_like_it_is_stored(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(db_session, "Analyst", "Washington, D.C.")
    assert await _titles(client, "analyst", "Washington, D.C.") == {"Analyst"}


async def test_every_word_not_the_exact_phrase(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(db_session, "Help Desk Technician (IT)", "Portland, OR")
    await _job(db_session, "IT Support - Help Desk", "Portland, OR")
    await _job(db_session, "Service Desk Analyst", "Portland, OR", "Join our IT team.")
    await _job(db_session, "Desk Clerk", "Portland, OR")
    assert await _titles(client, "IT help desk", "Portland OR") == {
        "Help Desk Technician (IT)",
        "IT Support - Help Desk",
    }


async def test_a_short_word_is_a_whole_word(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(db_session, "QA Engineer", "Austin, TX")
    await _job(db_session, "Aquatics Engineer", "Austin, TX")
    assert await _titles(client, "QA engineer") == {"QA Engineer"}


async def test_titles_that_match_come_first(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(
        db_session, "Office Manager", "Portland, OR", "You will run our help desk."
    )
    await _job(db_session, "Help Desk Technician", "Portland, OR")
    r = await client.get(
        "/v1/jobs/", params={"q": "help desk", "location": "Portland OR"}
    )
    assert [j["title"] for j in r.json()["results"]] == [
        "Help Desk Technician",
        "Office Manager",
    ]


async def test_a_live_search_that_finds_nothing_is_given_back(
    client: AsyncClient, db_session: AsyncSession
):
    r = await client.get("/v1/jobs/", params={"q": "zz-nothing", "refresh": "true"})
    assert r.status_code == 200
    assert r.json()["results"] == []
    assert "didn't use" in r.json()["note"]
    counts = (await db_session.scalars(select(UsageCounter.count))).all()
    assert sum(counts) == 0
    used = (await client.get("/v1/usage")).json()["kinds"]["live_search"]["used"]
    assert used == 0


async def test_a_live_search_that_finds_jobs_is_spent(
    client: AsyncClient, db_session: AsyncSession
):
    await _job(db_session, "Help Desk Technician", "Portland, OR")
    r = await client.get("/v1/jobs/", params={"q": "help desk", "refresh": "true"})
    assert r.status_code == 200 and r.json()["note"] is None
    used = (await client.get("/v1/usage")).json()["kinds"]["live_search"]["used"]
    assert used == 1
