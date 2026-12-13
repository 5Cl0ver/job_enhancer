"""Job Bots API (spec 046 B, contracts/bot-api.md): ownership, validation,
start/stop, the run view, drops, health, companies, and bot runs in Scout's
own history and results."""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import bots as bots_api
from app.models.bots import Bot, BotWorkOrder, CompanyFeed, SiteHealth
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.services.bots import engine, work
from tests.api.test_scout_tracks import _other_user
from tests.bots.test_engine import Fake, item, make_bot, start


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    bots_api._limiter.reset()
    launched = []
    monkeypatch.setattr(engine, "launch", launched.append)
    return launched


@pytest_asyncio.fixture
async def track(db_session, test_user):
    t = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="IT Support",
        target_titles=["IT Support Specialist"],
        key_skills=["Windows"],
        years=3,
    )
    db_session.add(t)
    await db_session.commit()
    return t


def body(track, **kw):
    return {
        "name": "IT near home",
        "resume_track_id": str(track.id),
        "place": {"text": "Maplecrest, TX", "country": "us"},
        "radius": 25,
        "sources": {"indeed": False, "ziprecruiter": False},
        **kw,
    }


@pytest.mark.asyncio
async def test_create_list_edit_delete(client, track):
    r = await client.post("/v1/bots", json=body(track))
    assert r.status_code == 201, r.text
    bot = r.json()
    assert bot["sources"] == {
        "feeds": True,
        "apis": True,
        "local_companies": False,
        "indeed": False,
        "ziprecruiter": False,
        "linkedin": False,
    }
    assert bot["place"]["country"] == "US"
    assert bot["limits"]["indeed"]["postings_per_day"] == 40
    assert bot["status"] == "idle" and bot["next_run_at"] is None

    r = await client.patch(
        f"/v1/bots/{bot['id']}",
        json={
            "schedule": {"mode": "weekdays", "time": "07:30", "tz": "America/Chicago"}
        },
    )
    assert r.status_code == 200
    assert r.json()["status"] == "sleeping" and r.json()["next_run_at"]

    assert len((await client.get("/v1/bots")).json()) == 1
    assert (await client.delete(f"/v1/bots/{bot['id']}")).status_code == 204
    assert (await client.get("/v1/bots")).json() == []


@pytest.mark.asyncio
async def test_limits_are_clamped_and_bad_input_refused(client, track):
    r = await client.post(
        "/v1/bots",
        json=body(
            track,
            radius=9000,
            posted_within_days=400,
            limits={
                "indeed": {"postings_per_day": 5000, "min_wait_ms_page": 1},
                "linkedin": {"postings_per_day": 999},
                "feeds": {"companies_per_run": 0},
            },
        ),
    )
    assert r.status_code == 201
    out = r.json()
    assert out["radius"] == 300 and out["posted_within_days"] == 60
    assert out["limits"]["indeed"]["postings_per_day"] == 80
    assert out["limits"]["indeed"]["min_wait_ms_page"] == 5000
    assert out["limits"]["linkedin"]["postings_per_day"] == 30
    assert out["limits"]["feeds"]["companies_per_run"] == 1

    for bad in (
        {"schedule": {"mode": "daily", "time": "8am"}},
        {"schedule": {"mode": "daily", "time": "08:00", "tz": "Nowhere/Land"}},
        {"name": ""},
        {"name": "x" * 81},
        {"remote": "sometimes"},
        {"min_pay": {"amount": 50000, "currency": "dollars"}},
    ):
        r = await client.post("/v1/bots", json=body(track, **bad))
        assert r.status_code == 422, bad


@pytest.mark.asyncio
async def test_linkedin_needs_the_users_own_yes(client, track):
    r = await client.post("/v1/bots", json=body(track, sources={"linkedin": True}))
    assert r.status_code == 422 and "LinkedIn" in r.json()["detail"]
    r = await client.post(
        "/v1/bots",
        json=body(track, sources={"linkedin": True}, linkedin_confirmed=True),
    )
    assert r.status_code == 201 and r.json()["sources"]["linkedin"] is True
    bot_id = r.json()["id"]
    # Editing other sources never turns it on or off by itself.
    r = await client.patch(f"/v1/bots/{bot_id}", json={"sources": {"apis": False}})
    assert r.json()["sources"]["linkedin"] is True
    r = await client.patch(f"/v1/bots/{bot_id}", json={"sources": {"linkedin": False}})
    assert r.json()["sources"]["linkedin"] is False


@pytest.mark.asyncio
async def test_another_users_things_are_not_found(client, db_session, track):
    other = await _other_user(db_session)
    their_track = ResumeTrack(id=uuid.uuid4(), user_id=other.id, name="Theirs")
    db_session.add(their_track)
    await db_session.flush()
    theirs = Bot(
        id=uuid.uuid4(),
        user_id=other.id,
        name="Theirs",
        resume_track_id=their_track.id,
        titles=[],
        sources={},
        limits={},
        schedule={"mode": "off"},
    )
    feed = CompanyFeed(
        user_id=other.id,
        company="Theirs",
        ats="lever",
        board="theirs",
        found_from="user",
    )
    db_session.add_all([theirs, feed])
    await db_session.commit()

    assert (
        await client.patch(f"/v1/bots/{theirs.id}", json={"name": "Mine"})
    ).status_code == 404
    assert (await client.delete(f"/v1/bots/{theirs.id}")).status_code == 404
    assert (await client.post(f"/v1/bots/{theirs.id}/runs")).status_code == 404
    assert (await client.delete(f"/v1/bots/companies/{feed.id}")).status_code == 404
    # Their résumé type can't be used either.
    r = await client.post("/v1/bots", json=body(their_track))
    assert r.status_code == 404
    assert (await client.get("/v1/bots/companies")).json() == []


@pytest.mark.asyncio
async def test_start_view_drops_stop_and_scout_history(
    client, db_session, engine, test_user, track, _quiet
):
    bot = (await client.post("/v1/bots", json=body(track))).json()
    r = await client.post(f"/v1/bots/{bot['id']}/runs")
    assert r.status_code == 201, r.text
    run_id = r.json()["id"]
    assert _quiet == [uuid.UUID(run_id)]  # the server part was launched
    assert (await client.post(f"/v1/bots/{bot['id']}/runs")).status_code == 409

    # Run it here with fake sources (what launch would do in the background).
    src = Fake(
        "remotive",
        [
            item("remotive", 1),
            item("remotive", 2, title="Senior IT Support Specialist"),
        ],
    )
    sessions = async_sessionmaker(bind=engine, expire_on_commit=False)
    await bots_engine_execute(uuid.UUID(run_id), sessions, src)
    db_session.expunge_all()  # the run was written by its own session

    view = (await client.get(f"/v1/bots/runs/{run_id}")).json()
    assert view["status"] == "done" and view["kept"] == 1 and view["found"] == 2
    assert view["dropped"] == [
        {"reason": "too_senior", "label": "Too senior", "count": 1, "stored": 1}
    ]
    drops = (await client.get(f"/v1/bots/runs/{run_id}/drops?reason=too_senior")).json()
    assert drops["items"][0]["title"] == "Senior IT Support Specialist"
    assert drops["items"][0]["why"].startswith("Too senior")

    # Scout's own history and results show it, marked as a bot run.
    runs = (await client.get("/v1/scout/runs")).json()
    mine = next(r for r in runs if r["id"] == run_id)
    assert mine["driver"] == "bot" and mine["bot_id"] == bot["id"]
    assert mine["bot"]["kept"] == 1 and mine["bot"]["dropped"] == {"too_senior": 1}
    assert mine["links"] == [] and mine["looked_at"]["found"] == 2
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    job = found["items"][0]
    assert job["driver"] == "bot" and job["score_parts"]["total"] == job["fit"]
    assert job["can_save"] is True
    # Find's one Results list (spec 049): narrowed to this bot, or to Claude's.
    mine_only = f"/v1/scout/findings?run=all&status=new&bot={bot['id']}"
    ids = [i["id"] for i in (await client.get(mine_only)).json()["items"]]
    assert ids == [job["id"]]
    claude_only = "/v1/scout/findings?run=all&status=new&bot=claude"
    assert (await client.get(claude_only)).json()["items"] == []
    assert (await client.get("/v1/scout/findings?bot=nope")).status_code == 422

    # Saving it puts it in My Jobs, as any Scout find.
    r = await client.post(f"/v1/scout/findings/{job['id']}/save", json={})
    assert r.status_code == 200, r.text
    saved = await db_session.scalar(
        select(SavedJob).where(SavedJob.user_id == test_user.id)
    )
    assert saved is not None and "job bot" in (saved.notes or "")

    # The bot's card shows its last run.
    card = (await client.get("/v1/bots")).json()[0]
    assert card["last_run"]["kept"] == 1

    # Stopping an ended run changes nothing; a run of another user is 404.
    assert (await client.post(f"/v1/bots/runs/{run_id}/stop")).json()[
        "status"
    ] == "done"
    assert (await client.get(f"/v1/bots/runs/{uuid.uuid4()}")).status_code == 404


async def bots_engine_execute(run_id, sessions, src):
    await engine.execute(
        run_id, sessions=sessions, feeds={}, apis=[src], client=httpx.AsyncClient()
    )


@pytest.mark.asyncio
async def test_stop_a_running_run(client, track):
    bot = (
        await client.post("/v1/bots", json=body(track, sources={"indeed": True}))
    ).json()
    run_id = (await client.post(f"/v1/bots/{bot['id']}/runs")).json()["id"]
    r = await client.post(f"/v1/bots/runs/{run_id}/stop")
    assert r.json()["status"] == "stopped"
    assert all(o["status"] == "stopped" for o in r.json()["orders"])


@pytest.mark.asyncio
async def test_health_and_continue(client, db_session, test_user, boards_on):
    db_session.add(
        SiteHealth(
            user_id=test_user.id,
            site="indeed",
            status="needs_you",
            problem="Indeed wants you to confirm it's you.",
            failures_in_row=1,
        )
    )
    await db_session.commit()
    sites = (await client.get("/v1/bots/health")).json()
    assert sites[0]["status"] == "needs_you"
    r = await client.post("/v1/bots/health/indeed/continue")
    assert r.status_code == 200 and r.json()["status"] == "ok"
    assert (await client.post("/v1/bots/health/nowhere/continue")).status_code == 404


@pytest.mark.asyncio
async def test_companies(client):
    r = await client.post(
        "/v1/bots/companies",
        json={
            "url": "https://jobs.lever.co/brambleworks/abc",
            "company": "Brambleworks",
        },
    )
    assert r.status_code == 201
    assert (r.json()["ats"], r.json()["board"], r.json()["found_from"]) == (
        "lever",
        "brambleworks",
        "user",
    )
    # The same board again is the same company.
    again = await client.post(
        "/v1/bots/companies", json={"ats": "lever", "board": "brambleworks"}
    )
    assert again.json()["id"] == r.json()["id"]
    bad = await client.post(
        "/v1/bots/companies", json={"url": "https://example.com/jobs"}
    )
    assert bad.status_code == 422
    bad = await client.post(
        "/v1/bots/companies", json={"ats": "greenhouse", "board": "../x"}
    )
    assert bad.status_code == 422
    assert len((await client.get("/v1/bots/companies")).json()) == 1
    assert (
        await client.delete(f"/v1/bots/companies/{r.json()['id']}")
    ).status_code == 204


@pytest.mark.asyncio
async def test_no_work_when_no_bot_is_running(client):
    assert (await client.get("/v1/bots/work")).json() == {
        "order": None,
        "runs": [],
        "sites": {},
        "skipped": [],
    }
    r = await client.post("/v1/bots/work/abc/done", json={"counts": {}})
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_job_catcher_reports_on_a_search_by_its_full_id(
    client, db_session, test_user, track, boards_on
):
    """0.55.1: the routes cut the order's id to 32 characters, so every report
    was refused (404) and the same search was handed out again and again."""
    bot = await make_bot(
        db_session,
        test_user,
        track,
        sources={"feeds": False, "apis": False, "indeed": True, "ziprecruiter": True},
    )
    run = await start(db_session, test_user, bot)
    order = (await client.get("/v1/bots/work")).json()["order"]
    assert len(order["id"]) == 36
    going = await client.get(f"/v1/bots/work/{order['id']}")
    assert going.json() == {"going": True, "run_going": True}
    rows = await client.post(
        f"/v1/bots/work/{order['id']}/rows",
        json={
            "rows": [
                {
                    "title": "IT Support Specialist",
                    "company": "Sablewood Partners",
                    "url": "https://www.indeed.com/viewjob?jk=abc123",
                }
            ],
            "total": 1,
        },
    )
    assert rows.status_code == 200, rows.text
    # Taken and being read: not handed out again; the next search is.
    other = (await client.get("/v1/bots/work")).json()["order"]
    assert other["id"] != order["id"]
    done = await client.post(
        f"/v1/bots/work/{order['id']}/done", json={"counts": {"pages": 1}}
    )
    assert done.status_code == 200, done.text
    # That search ended, the run goes on: only that search is over.
    going = await client.get(f"/v1/bots/work/{order['id']}")
    assert going.json() == {"going": False, "run_going": True}
    assert (await client.get("/v1/bots/work")).json()["order"] is None

    # A live search's "still going?" is its heartbeat: long gaps between its
    # reports never get it handed out again.
    taken = await db_session.get(BotWorkOrder, uuid.UUID(other["id"]))
    taken.polled_at = datetime.now(UTC) - timedelta(minutes=30)
    await db_session.commit()
    going = await client.get(f"/v1/bots/work/{other['id']}")
    assert going.json() == {"going": True, "run_going": True}
    soon = datetime.now(UTC) + timedelta(minutes=4)
    assert await work.next_order(db_session, test_user.id, now=soon) is None
    assert timedelta(minutes=5) <= work.WORKING_STALE
    # Taken and gone quiet (its worker stopped): it comes back after a while.
    later = datetime.now(UTC) + work.WORKING_STALE + timedelta(seconds=1)
    again = await work.next_order(db_session, test_user.id, now=later)
    assert again["id"] == other["id"]
    await db_session.commit()

    # After a Stop the run is over too.
    await client.post(f"/v1/bots/runs/{run.id}/stop")
    going = await client.get(f"/v1/bots/work/{other['id']}")
    assert going.json() == {"going": False, "run_going": False}
    bad = await client.get("/v1/bots/work/not-an-id")
    assert bad.json() == {"going": False, "run_going": True}


@pytest.mark.asyncio
async def test_sources_list_names_the_order_and_credit(client):
    out = (await client.get("/v1/bots/sources")).json()
    assert out["order"] == [
        "feeds",
        "apis",
        "local_companies",
        "indeed",
        "ziprecruiter",
        "linkedin",
    ]
    assert out["labels"]["local_companies"] == "Local companies"
    assert out["attribution"]["adzuna"] == "Jobs by Adzuna"
