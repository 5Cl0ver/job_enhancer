"""Tester fixes (069 A), each seen failing first. Invented data throughout.

- Skip then Undo on a bot's result: the job is new again.
- A save from Find lands in the default folder, and says it came from Find.
- A feed's junk number in front of a company name is dropped ("100 Intel
  Corporation"), never a real one ("3M", "7-Eleven", "84 Lumber").
- A bot's kept job carries when its posting went up.
- One stage per name, whatever its capitals or spaces.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.collection import Collection
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.schemas.pipeline_stage import PipelineStageCreate, PipelineStageUpdate
from app.services import job_search, tracker
from app.services.saved_jobs import posted_on
from app.utils.company_name import clean_company
from tests.bots.test_bots_api import body, bots_engine_execute
from tests.bots.test_bots_api import track as track  # noqa: F401 — fixture
from tests.bots.test_engine import Fake, item

pytestmark = pytest.mark.asyncio


async def _listing(db, *, source="adzuna", company="Brightwater Systems", **kw):
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=uuid.uuid4().hex,
        source=source,
        title=kw.pop("title", "Help Desk Analyst"),
        company=company,
        location="Maplecrest, TX",
        apply_url="https://jobs.example.com/" + uuid.uuid4().hex[:6],
        content_hash=uuid.uuid4().hex,
        company_normalized=company.lower(),
        title_normalized="help desk analyst",
        **kw,
    )
    db.add(listing)
    await db.commit()
    return listing


async def _bot_result(client, engine, track, **kw):  # noqa: F811
    """Run a bot with one fake result; returns the run id and that result."""
    bot = (await client.post("/v1/bots", json=body(track))).json()
    run_id = (await client.post(f"/v1/bots/{bot['id']}/runs")).json()["id"]
    src = Fake("remotive", [item("remotive", 1, **kw)])
    sessions = async_sessionmaker(bind=engine, expire_on_commit=False)
    await bots_engine_execute(uuid.UUID(run_id), sessions, src)
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    return run_id, found["items"][0]


# --------------------------------------------------------------------------- #
# 1. Skip, then Undo
# --------------------------------------------------------------------------- #
async def test_skip_then_undo_puts_a_bot_result_back(client, db_session, engine, track):  # noqa: F811
    run_id, job = await _bot_result(client, engine, track)
    db_session.expunge_all()
    new = f"/v1/scout/findings?run={run_id}&status=new"
    r = await client.post(f"/v1/scout/findings/{job['id']}/pass", json={})
    assert r.status_code == 200, r.text
    assert (await client.get(new)).json()["items"] == []
    r = await client.post(f"/v1/scout/findings/{job['id']}/restore", json={})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "new"
    assert [i["id"] for i in (await client.get(new)).json()["items"]] == [job["id"]]


# --------------------------------------------------------------------------- #
# 2 + 3. A save from Find: its folder, and how it was found
# --------------------------------------------------------------------------- #
async def test_a_find_save_goes_in_the_default_folder_and_says_find(
    client, db_session, test_user
):
    default = await db_session.scalar(
        select(Collection).where(
            Collection.user_id == test_user.id, Collection.is_default.is_(True)
        )
    )
    # Find lists any job in the app, a person-made one too (source "manual").
    for source in ("adzuna", "manual"):
        listing = await _listing(db_session, source=source)
        r = await client.post(
            "/v1/saved-jobs/",
            json={"job_listing_id": str(listing.id), "from_find": True},
        )
        assert r.status_code == 201, r.text
        assert r.json()["collection_id"] == str(default.id), source
        assert r.json()["origin"] == "search", source
        source_view = (
            await client.get(f"/v1/saved-jobs/{r.json()['id']}/source")
        ).json()
        assert source_view["collection"]["name"] == default.name


async def test_a_named_folder_still_wins(client, db_session, test_user):
    mine = Collection(
        id=uuid.uuid4(), user_id=test_user.id, name="Help desk", sort_order=3
    )
    db_session.add(mine)
    await db_session.commit()
    listing = await _listing(db_session)
    r = await client.post(
        "/v1/saved-jobs/",
        json={"job_listing_id": str(listing.id), "collection_id": str(mine.id)},
    )
    assert r.json()["collection_id"] == str(mine.id)


async def test_an_email_made_job_keeps_saying_email(client, db_session):
    listing = await _listing(db_session, source="manual")
    listing.apply_url = "https://mail.google.com/mail/u/0/#inbox/abc"
    await db_session.commit()
    r = await client.post(
        "/v1/saved-jobs/", json={"job_listing_id": str(listing.id), "from_find": True}
    )
    assert r.json()["origin"] == "email"


# --------------------------------------------------------------------------- #
# 4. Company names
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("raw", "shown"),
    [
        ("100 Intel Corporation", "Intel Corporation"),
        ("250 Brightwater Systems, Inc.", "Brightwater Systems, Inc."),
        # Short numbers are real names (review of #196).
        ("7 Quillfeather Labs LLC", "7 Quillfeather Labs LLC"),
        ("2 Brothers Moving LLC", "2 Brothers Moving LLC"),
        ("360 Group LLC", "360 Group LLC"),
        ("3M", "3M"),
        ("7-Eleven", "7-Eleven"),
        ("84 Lumber", "84 Lumber"),
        ("24 Hour Fitness", "24 Hour Fitness"),
        ("3 Day Blinds LLC", "3 Day Blinds LLC"),
        ("1-800 Contacts", "1-800 Contacts"),
        ("Orchard Row", "Orchard Row"),
        ("", ""),
    ],
)
async def test_clean_company(raw, shown):
    assert clean_company(raw) == shown


async def test_a_listing_is_stored_as_sent_and_shown_without_the_number(
    client, db_session
):
    new_id = await job_search._upsert_listing(
        db_session,
        {
            "external_id": "feed-1",
            "source": "adzuna",
            "title": "Systems Administrator",
            "company": "100 Intel Corporation",
            "location": "Maplecrest, TX",
            "is_remote": False,
            "apply_url": "https://jobs.example.com/feed-1",
        },
    )
    stored = await db_session.get(JobListing, new_id)
    # Stored as the feed sent it, so de-duplication and matching never change.
    assert stored.company == "100 Intel Corporation"
    shown = (await client.get(f"/v1/jobs/{new_id}")).json()
    assert shown["company"] == "Intel Corporation"
    old = await _listing(db_session, company="100 Orchard Row Corporation")
    shown = (await client.get(f"/v1/jobs/{old.id}")).json()
    assert shown["company"] == "Orchard Row Corporation"


# --------------------------------------------------------------------------- #
# 5. Posting age on a bot's kept job
# --------------------------------------------------------------------------- #
async def test_posted_on_reads_the_days_back_from_the_day_found():
    found = datetime(2026, 12, 10, 15, 0, tzinfo=UTC)
    assert posted_on("3 days ago", found) == found - timedelta(days=3)
    assert posted_on("Just posted", found) == found
    assert posted_on(None, found) is None
    assert posted_on("whenever", found) is None


async def test_a_kept_bot_job_carries_its_posting_date(
    client,
    db_session,
    engine,
    test_user,
    track,  # noqa: F811
):
    posted = datetime.now(UTC) - timedelta(days=2)
    _run, job = await _bot_result(client, engine, track, posted=posted)
    db_session.expunge_all()
    r = await client.post(f"/v1/scout/findings/{job['id']}/save", json={})
    assert r.status_code == 200, r.text
    [row] = (await client.get("/v1/saved-jobs/")).json()
    assert row["job_listing"]["posted_at"] is not None
    when = datetime.fromisoformat(row["job_listing"]["posted_at"])
    if when.tzinfo is None:
        when = when.replace(tzinfo=UTC)
    assert (datetime.now(UTC) - when).days == 2


async def test_an_older_kept_job_shows_its_date_from_the_finding(
    client,
    db_session,
    engine,
    test_user,
    track,  # noqa: F811
):
    _run, job = await _bot_result(
        client, engine, track, posted=datetime.now(UTC) - timedelta(days=4)
    )
    db_session.expunge_all()
    await client.post(f"/v1/scout/findings/{job['id']}/save", json={})
    # Saved before 069: its listing has no date of its own.
    sj = await db_session.scalar(
        select(SavedJob).where(SavedJob.user_id == test_user.id)
    )
    listing = await db_session.get(JobListing, sj.job_listing_id)
    listing.posted_at = None
    await db_session.commit()
    [row] = (await client.get("/v1/saved-jobs/")).json()
    assert row["job_listing"]["posted_at"] is not None


# --------------------------------------------------------------------------- #
# 6. One stage per name
# --------------------------------------------------------------------------- #
async def test_a_stage_named_like_one_there_is_refused(db_session, test_user):
    # "Phone Screen" is one of the stages every account starts with.
    for name in ("Phone screen", "  phone   SCREEN "):
        with pytest.raises(HTTPException) as e:
            await tracker.create_stage(
                db_session, test_user.id, PipelineStageCreate(name=name)
            )
        assert e.value.status_code == 409
        assert e.value.detail == "You already have a stage called Phone Screen"


async def test_renaming_to_a_name_there_is_refused_but_own_case_is_fine(
    db_session, test_user
):
    chat = await tracker.create_stage(
        db_session, test_user.id, PipelineStageCreate(name="Coffee chat")
    )
    with pytest.raises(HTTPException) as e:
        await tracker.update_stage(
            db_session, chat.id, test_user.id, PipelineStageUpdate(name="phone screen")
        )
    assert e.value.detail == "You already have a stage called Phone Screen"
    # Its own name in other capitals is fine.
    same = await tracker.update_stage(
        db_session, chat.id, test_user.id, PipelineStageUpdate(name="Coffee Chat ")
    )
    assert same.name == "Coffee Chat"


async def test_the_api_says_so(client):
    assert (
        await client.post("/v1/pipeline-stages/", json={"name": "Hiring call"})
    ).status_code == 201
    r = await client.post("/v1/pipeline-stages/", json={"name": "hiring CALL"})
    assert r.status_code == 409
    assert r.json()["detail"] == "You already have a stage called Hiring call"
