"""The job bot engine (spec 046 B): a run from start to finish with recorded
feeds and fake sources: failure isolation, repeats, stored drops, scores,
stats, work orders and the sweep. No network, no AI."""

import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.bots import CompanyFeed, ScoutDrop, SiteHealth
from app.models.resume_track import ResumeTrack
from app.models.scout import (
    BELOW_BAR,
    PICKED,
    RUN_DONE,
    RUN_RUNNING,
    ScoutCapture,
    ScoutFinding,
    ScoutRunEvent,
)
from app.schemas.bots import BotCreate, PostingIn, RowsIn
from app.services import scout_runs
from app.services.bots import engine, service, work
from app.services.bots.sources import FEEDS, Item, Query, Source, SourceError
from app.services.bots.sources.base import FEED

FIX = Path(__file__).parent / "fixtures"


def load(name: str):
    return json.loads((FIX / f"{name}.json").read_text(encoding="utf-8"))


class Fake(Source):
    """A source that returns fixed items, or fails."""

    kind = FEED

    def __init__(self, name, items=(), error=None, label=None):
        self.name = name
        self.label = label or name.title()
        self.items = list(items)
        self.error = error
        self.calls = 0

    def parse(self, payload, query):
        return self.items

    async def fetch(self, client, query):
        self.calls += 1
        if self.error is not None:
            raise self.error
        return self.items


def item(source, n, title="IT Support Specialist", **kw) -> Item:
    return Item(
        source=source,
        source_id=f"{source}:{n}",
        title=title,
        company=kw.pop("company", "Quillfeather Labs"),
        url=kw.pop("url", f"https://jobs.example.com/{source}/{n}"),
        place=kw.pop("place", "Maplecrest, TX"),
        text=kw.pop(
            "text", "Support our office. Windows, Active Directory, Microsoft 365."
        ),
        full=kw.pop("full", True),
        **kw,
    )


@pytest_asyncio.fixture
async def sessions(engine):
    return async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


@pytest_asyncio.fixture
async def track(db_session, test_user):
    t = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="IT Support",
        target_titles=["IT Support Specialist", "Help Desk Analyst"],
        key_skills=["Active Directory", "Microsoft 365", "Windows"],
        levels=["entry", "mid"],
        years=3,
        skip_rules={"exclude": ["Intern"]},
    )
    db_session.add(t)
    await db_session.commit()
    return t


async def make_bot(db, user, track, **kw):
    data = {
        "name": "IT near home",
        "resume_track_id": track.id,
        "place": {"text": "Maplecrest, TX", "country": "US"},
        "radius": 25,
        **kw,
        # The boards stay off unless a test turns them on.
        "sources": {
            "feeds": True,
            "apis": True,
            "indeed": False,
            "ziprecruiter": False,
            **kw.get("sources", {}),
        },
    }
    bot = await service.create_bot(db, user.id, BotCreate(**data))
    await db.commit()
    return bot


async def start(db, user, bot):
    run = await engine.start_run(db, user.id, bot)
    await db.commit()
    return run


@pytest.fixture(autouse=True)
def _no_waits(monkeypatch):
    async def instant(_seconds):
        return None

    monkeypatch.setattr(engine, "_sleep", instant)


async def findings(db, run):
    return list(
        await db.scalars(select(ScoutFinding).where(ScoutFinding.run_id == run.id))
    )


async def drops(db, run):
    return list(await db.scalars(select(ScoutDrop).where(ScoutDrop.run_id == run.id)))


# --------------------------------------------------------------------------- #
# Recorded feeds end to end
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_run_from_recorded_feeds(db_session, sessions, test_user, track):
    bot = await make_bot(db_session, test_user, track)
    db_session.add_all(
        [
            CompanyFeed(
                user_id=test_user.id,
                company="Quillfeather Labs",
                ats="greenhouse",
                board="quillfeather",
                found_from="user",
            ),
            CompanyFeed(
                user_id=test_user.id,
                company="Lantern Loop",
                ats="ashby",
                board="lanternloop",
                found_from="user",
            ),
        ]
    )
    await db_session.commit()
    run = await start(db_session, test_user, bot)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "boards-api.greenhouse.io":
            return httpx.Response(200, json=load("greenhouse"))
        if request.url.host == "api.ashbyhq.com":
            return httpx.Response(200, json=load("ashby"))
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        await engine.execute(run.id, sessions=sessions, apis=[], client=client)

    await db_session.refresh(run)
    assert run.status == RUN_DONE and run.driver == "bot" and run.bot_id == bot.id
    found = {f.title: f for f in await findings(db_session, run)}
    assert set(found) == {"IT Support Specialist", "Help Desk Analyst"}
    best = found["IT Support Specialist"]
    assert best.source == "greenhouse"
    assert best.score_parts["total"] == best.fit_score
    assert set(best.score_parts) >= {"title", "skills", "level", "pay", "total"}
    assert best.outcome in (PICKED, BELOW_BAR)
    assert best.why_fit
    # Saved like any Scout find: from a page copy.
    copy = await db_session.scalar(
        select(ScoutCapture).where(ScoutCapture.url_key == best.url_key)
    )
    assert copy is not None and "Active Directory" in copy.description
    reasons = {d.title: d.reason for d in await drops(db_session, run)}
    assert reasons == {
        "Senior Help Desk Engineer": "too_senior",
        "Staff Accountant": "title_off",
    }
    s = run.stats
    assert s["found"] == 4 and s["kept"] == 2
    assert s["dropped"] == {"too_senior": 1, "title_off": 1}
    assert s["opened"] == 2
    assert set(s["by_source"]) == {"greenhouse:quillfeather", "ashby:lanternloop"}
    assert run.note.startswith("Read 2 sources: 4 found, 2 filtered out, 2 kept")
    feed = await db_session.scalar(
        select(CompanyFeed).where(CompanyFeed.board == "quillfeather")
    )
    assert feed.last_status == "ok" and feed.last_fetched_at is not None
    # The run log shows the bot's steps.
    tools = [
        e.tool
        for e in await db_session.scalars(
            select(ScoutRunEvent).where(ScoutRunEvent.run_id == run.id)
        )
    ]
    assert tools[0] == "bot_start" and tools[-1] == "bot_done"
    assert tools.count("bot_source") == 2


# --------------------------------------------------------------------------- #
# Fakes: failure isolation, repeats, flags, stats
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_one_source_failing_never_stops_the_run(
    db_session, sessions, test_user, track
):
    bot = await make_bot(db_session, test_user, track)
    db_session.add_all(
        [
            CompanyFeed(
                user_id=test_user.id,
                company="Down Co",
                ats="greenhouse",
                board="downco",
                found_from="user",
            ),
            CompanyFeed(
                user_id=test_user.id,
                company="Brambleworks",
                ats="lever",
                board="brambleworks",
                found_from="user",
            ),
        ]
    )
    await db_session.commit()
    run = await start(db_session, test_user, bot)
    down = Fake("greenhouse", error=SourceError("answered 503", retry=True, status=503))
    ok_feed = Fake("lever", [item("lever", 1, company="Brambleworks")])

    class Broken(Fake):
        async def fetch(self, client, query):
            raise RuntimeError("a bug in a source")

    broken = Broken("adzuna", label="Adzuna")
    good_api = Fake(
        "remotive",
        [item("remotive", 1, title="Help Desk Analyst", company="Driftmoor Software")],
    )
    await engine.execute(
        run.id,
        sessions=sessions,
        feeds={"greenhouse": down, "lever": ok_feed},
        apis=[broken, good_api],
        client=httpx.AsyncClient(),
    )
    await db_session.refresh(run)
    assert run.status == RUN_DONE
    assert down.calls == engine.TRIES  # retried with backoff, then skipped
    assert {f.source for f in await findings(db_session, run)} == {"lever", "remotive"}
    by = run.stats["by_source"]
    assert by["greenhouse:downco"]["error"] == "answered 503"
    assert by["adzuna"]["error"] == "broke"
    assert by["remotive"]["kept"] == 1
    health = {
        h.site: h
        for h in await db_session.scalars(
            select(SiteHealth).where(SiteHealth.user_id == test_user.id)
        )
    }
    assert health["greenhouse"].failures_in_row == 1
    assert health["lever"].status == "ok" and health["lever"].last_ok_at
    feed = await db_session.scalar(
        select(CompanyFeed).where(CompanyFeed.board == "downco")
    )
    assert feed.last_status == "error"


@pytest.mark.asyncio
async def test_repeats_across_sources_are_one_job(
    db_session, sessions, test_user, track
):
    bot = await make_bot(
        db_session, test_user, track, sources={"feeds": False, "apis": True}
    )
    run = await start(db_session, test_user, bot)
    a = Fake(
        "adzuna", [item("adzuna", 1, url="https://jobs.example.com/x/1?utm_source=a")]
    )
    # Same link (tracking aside), then same company + title + place, new link.
    b = Fake(
        "jsearch",
        [
            item("jsearch", 7, url="https://jobs.example.com/x/1"),
            item(
                "jsearch",
                8,
                url="https://other.example.com/9",
                place="Remote - Maplecrest, TX",
            ),
        ],
    )
    await engine.execute(
        run.id, sessions=sessions, apis=[a, b], client=httpx.AsyncClient()
    )
    await db_session.refresh(run)
    assert len(await findings(db_session, run)) == 1
    assert run.stats["dropped"] == {"repeat": 2}
    assert run.stats["found"] == 3


@pytest.mark.asyncio
async def test_seen_before_and_years_flag(db_session, sessions, test_user, track):
    bot = await make_bot(
        db_session, test_user, track, sources={"feeds": False, "apis": True}
    )
    first = await start(db_session, test_user, bot)
    src = Fake("remotive", [item("remotive", 1)])
    await engine.execute(
        first.id, sessions=sessions, apis=[src], client=httpx.AsyncClient()
    )
    await db_session.refresh(first)
    kept = (await findings(db_session, first))[0]
    kept.outcome = PICKED  # waiting for the user: seen for good
    await db_session.commit()

    second = await start(db_session, test_user, bot)
    src2 = Fake(
        "remotive",
        [
            item("remotive", 1),
            item(
                "remotive",
                2,
                title="Help Desk Analyst",
                company="Kestrel Byte",
                text="Requirements: 8+ years of experience in IT support. Windows.",
            ),
        ],
    )
    await engine.execute(
        second.id, sessions=sessions, apis=[src2], client=httpx.AsyncClient()
    )
    await db_session.refresh(second)
    assert second.stats["dropped"] == {"seen_before": 1}
    f = (await findings(db_session, second))[0]
    assert f.flags[0]["kind"] == "years" and f.flags[0]["asked"] == 8
    assert "Asks 8+ years; you have 3" in f.gaps
    assert f.years_asked == 8


@pytest.mark.asyncio
async def test_rows_only_sources_open_postings(db_session, sessions, test_user, track):
    # The bot's own titles stand in for the résumé type's.
    bot = await make_bot(
        db_session, test_user, track, titles=["IT Technician", "IT Support Specialist"]
    )
    db_session.add(
        CompanyFeed(
            user_id=test_user.id,
            company="Oakhaven Supply",
            ats="smartrecruiters",
            board="OakhavenSupply",
            found_from="user",
        )
    )
    await db_session.commit()
    run = await start(db_session, test_user, bot)
    assert run.criteria["track"]["titles"] == ["IT Technician", "IT Support Specialist"]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/postings/744000000000001"):
            return httpx.Response(200, json=load("smartrecruiters_posting"))
        return httpx.Response(200, json=load("smartrecruiters_list"))

    sr = FEEDS["smartrecruiters"]
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        await engine.execute(
            run.id,
            sessions=sessions,
            feeds={"smartrecruiters": sr},
            apis=[],
            client=client,
        )
    await db_session.refresh(run)
    f = (await findings(db_session, run))[0]
    assert f.title == "IT Technician I"
    copy = await db_session.scalar(
        select(ScoutCapture).where(ScoutCapture.run_id == run.id)
    )
    assert "Microsoft 365" in copy.description
    assert run.stats["opened"] == 1
    # "Director of IT" isn't one of the titles (checked before its level).
    assert run.stats["dropped"] == {"title_off": 1}


@pytest.mark.asyncio
async def test_feeds_are_seeded_from_saved_jobs(db_session, test_user, track):
    from app.models.job_listing import JobListing
    from app.models.saved_job import SavedJob
    from app.services.bots import feeds

    listing = JobListing(
        id=uuid.uuid4(),
        external_id="m-1",
        source="manual",
        title="IT Support",
        title_normalized="it support",
        company="Lantern Loop",
        company_normalized="lantern loop",
        location="Remote",
        apply_url="https://jobs.ashbyhq.com/lanternloop/abc",
        content_hash="h1",
    )
    db_session.add(listing)
    await db_session.flush()
    db_session.add(
        SavedJob(id=uuid.uuid4(), user_id=test_user.id, job_listing_id=listing.id)
    )
    await db_session.flush()
    assert await feeds.seed(db_session, test_user.id) == 1
    assert await feeds.seed(db_session, test_user.id) == 0
    feed = await db_session.scalar(select(CompanyFeed))
    assert (feed.ats, feed.board, feed.found_from, feed.company) == (
        "ashby",
        "lanternloop",
        "saved_job",
        "Lantern Loop",
    )


# --------------------------------------------------------------------------- #
# Retries
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_call_retries_only_what_is_worth_retrying(monkeypatch):
    waits = []

    async def wait(seconds):
        waits.append(seconds)

    monkeypatch.setattr(engine, "_sleep", wait)
    tries = []

    async def flaky():
        tries.append(1)
        if len(tries) < 3:
            raise SourceError("timed out", retry=True)
        return "ok"

    assert await engine.call(flaky, 5) == "ok"
    assert waits == [engine.BACKOFF, engine.BACKOFF * 2]

    tries.clear()

    async def gone():
        tries.append(1)
        raise SourceError("answered 404", status=404)

    with pytest.raises(SourceError):
        await engine.call(gone, 5)
    assert len(tries) == 1


# --------------------------------------------------------------------------- #
# Board work orders, the sweep, and Claude Scout untouched
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_board_searches_wait_for_job_catcher(
    db_session, sessions, test_user, track
):
    bot = await make_bot(
        db_session,
        test_user,
        track,
        sources={"feeds": False, "apis": False, "indeed": True, "ziprecruiter": False},
    )
    run = await start(db_session, test_user, bot)
    orders = run.stats["_orders"]
    assert {o["site"] for o in orders} == {"indeed"}
    assert orders[0]["search_url"].startswith("https://www.indeed.com/jobs?")
    assert "linkedin" not in {o["site"] for o in orders}
    await engine.execute(run.id, sessions=sessions, apis=[], client=httpx.AsyncClient())
    await db_session.refresh(run)
    assert run.status == RUN_RUNNING  # its board searches are still open

    # Claude Scout never picks up a bot run.
    assert await scout_runs.open_run(db_session, test_user.id) is None
    with pytest.raises(ValueError):
        await scout_runs._run_for_agent(db_session, test_user.id, str(run.id))

    order = await work.next_order(db_session, test_user.id)
    assert order["site"] == "indeed" and order["run_id"] == str(run.id)
    out = await work.rows(
        db_session,
        test_user.id,
        order["id"],
        RowsIn(
            rows=[
                {
                    "title": "IT Support Specialist",
                    "company": "Sablewood Partners",
                    "url": "https://www.indeed.com/viewjob?jk=abc123",
                    "place": "Maplecrest, TX",
                },
                {
                    "title": "Senior IT Manager",
                    "company": "Sablewood Partners",
                    "url": "https://www.indeed.com/viewjob?jk=def456",
                    "place": "Maplecrest, TX",
                },
                {"title": "", "url": "not a link"},
            ]
        ),
    )
    assert out["open"] == [0]
    assert {d["i"]: d["reason"] for d in out["dropped"]} == {
        1: "too_senior",
        2: "unreadable",
    }
    kept = await work.posting(
        db_session,
        test_user.id,
        order["id"],
        PostingIn(
            url="https://www.indeed.com/viewjob?jk=abc123",
            capture={
                "title": "IT Support Specialist",
                "company": "Sablewood Partners",
                "location": "Maplecrest, TX",
                "description": "Windows and Active Directory support for our office.",
            },
        ),
    )
    assert kept["kept"] is True and "total" in kept["score"]
    await db_session.commit()
    # Nobody does the other searches: the sweep ends the run later.
    later = datetime.now(UTC) + engine.ORDER_WAIT + timedelta(minutes=1)
    assert await engine.sweep(db_session, later) == 1
    await db_session.refresh(run)
    assert run.status == RUN_DONE
    assert all(
        o["status"] in ("skipped", "working", "done") for o in run.stats["_orders"]
    )
    assert run.stats["by_source"]["indeed"]["kept"] == 1


@pytest.mark.asyncio
async def test_a_check_pauses_that_site_until_continue(db_session, test_user, track):
    from app.schemas.bots import ProblemIn

    bot = await make_bot(
        db_session,
        test_user,
        track,
        sources={"feeds": False, "apis": False, "indeed": True},
    )
    await start(db_session, test_user, bot)
    order = await work.next_order(db_session, test_user.id)
    out = await work.problem(
        db_session, test_user.id, order["id"], ProblemIn(kind="check", site="indeed")
    )
    assert "confirm it's you" in out["message"]
    h = await db_session.scalar(select(SiteHealth).where(SiteHealth.site == "indeed"))
    assert h.status == "needs_you" and h.waiting_since
    assert await work.next_order(db_session, test_user.id) is None
    await service.continue_site(db_session, test_user.id, "indeed")
    assert h.status == "ok"
    assert (await work.next_order(db_session, test_user.id))["site"] == "indeed"


@pytest.mark.asyncio
async def test_a_server_restart_mid_run_ends_it(db_session, test_user, track):
    bot = await make_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    assert await engine.sweep(db_session, datetime.now(UTC)) == 0
    later = datetime.now(UTC) + engine.STALE + engine.ORDER_WAIT
    assert await engine.sweep(db_session, later) == 1
    assert run.status == RUN_DONE
    assert run.note.startswith("The server restarted")


@pytest.mark.asyncio
async def test_one_run_at_a_time_and_stop(db_session, test_user, track):
    bot = await make_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    with pytest.raises(Exception) as err:
        await engine.start_run(db_session, test_user.id, bot)
    assert getattr(err.value, "status_code", None) == 409
    await engine.stop_run(db_session, run)
    assert run.status == "stopped" and run.note.startswith("Stopped.")


def test_title_fits():
    c = {"track": {"titles": ["IT Support Specialist"], "related": ["Help Desk"]}}
    assert engine.title_fits("Senior IT Support Specialist II", c)
    assert engine.title_fits("Help Desk Technician", c)
    assert not engine.title_fits("Staff Accountant", c)
    assert engine.title_fits("Anything", {"track": {}})


def test_query_of():
    c = {
        "track": {"titles": ["A", "B", "C", "D"], "related": []},
        "remote": "remote_only",
        "location": "Maplecrest, TX",
        "country": "US",
        "posted_within_days": 7,
    }
    q = engine.query_of(c)
    assert q.titles == ("A", "B", "C") and q.remote == "only"
    assert isinstance(q, Query)
