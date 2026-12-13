"""Results that fit, with numbers that agree (spec 082 B: R2, R3, R4).

- One "new" count: Best + Possible, new, one per job; never long shots.
- The Claude card reads its own last run.
- Results list fits and gaps apart.
- A bot run drops jobs placed all outside the country and jobs that are not
  the user's kind; old results are scored again the same way.
- A bot or search with a place gets its country; the Search tab keeps to the
  profile's country when no place is typed.

Invented people and companies; no network, no AI.
"""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.bots import ScoutDrop
from app.models.job_listing import JobListing
from app.models.resume_track import ResumeTrack
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    FILTERED,
    PICKED,
    RUN_DONE,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.services import scout_results
from app.services.bots import engine
from app.services.dedup import job_content_hash, normalize
from app.services.scout_rules.score import SCORE_VERSION
from tests.bots.test_engine import Fake, findings, item, make_bot, start
from tests.test_scout_results_levels import _run as claude_run

SALES_TEXT = "Cold calling, quotas and pipeline. Hit your monthly targets. " * 12


# --------------------------------------------------------------------------- #
# One count (R2)
# --------------------------------------------------------------------------- #
def _run(user, track, when=None):
    return ScoutRun(
        id=uuid.uuid4(),
        user_id=user.id,
        track_id=track.id,
        criteria={
            "name": "Bot",
            "min_fit": 6,
            "driver": DRIVER_BOT,
        },
        playbook_version="bot-1",
        status=RUN_DONE,
        driver=DRIVER_BOT,
        created_at=when or datetime.now(UTC),
    )


def _finding(user, run, key, fit, outcome=PICKED, **kw):
    url = f"https://jobs.example.com/{key}"
    return ScoutFinding(
        id=uuid.uuid4(),
        user_id=user.id,
        run_id=run.id,
        track_id=run.track_id,
        source="greenhouse",
        url=url,
        url_key=url,
        company="Fernhollow Supply",
        title=f"Help Desk {key}",
        company_key="fernhollow supply",
        title_key=f"help desk {key}",
        fit_score=fit,
        why_fit=kw.pop("why_fit", "Title matches Help Desk"),
        outcome=outcome,
        score_version=SCORE_VERSION,
        created_at=kw.pop("created_at", datetime.now(UTC)),
        **kw,
    )


@pytest.fixture
async def it_track(db_session, test_user):
    t = ResumeTrack(id=uuid.uuid4(), user_id=test_user.id, name="IT Support")
    db_session.add(t)
    await db_session.commit()
    return t


async def test_the_new_count_leaves_long_shots_out(
    client, db_session, test_user, it_track
):
    a, b = _run(test_user, it_track), _run(test_user, it_track)
    db_session.add_all([a, b])
    start_at = datetime.now(UTC) - timedelta(hours=2)
    rows = [
        (a, "best", 8, PICKED),
        (b, "best", 8, PICKED),  # the same job twice: one
        (a, "possible", 5, BELOW_BAR),
        (a, "long", 2, BELOW_BAR),  # a long shot: never in a badge
    ]
    for n, (run, key, fit, outcome) in enumerate(rows):
        db_session.add(
            _finding(
                test_user,
                run,
                key,
                fit,
                outcome,
                created_at=start_at + timedelta(minutes=n),
            )
        )
    await db_session.commit()

    assert await scout_results.count_new_for_you(db_session, test_user.id) == 2
    assert (await client.get("/v1/attention")).json()["scout_review"] == 2
    today = (await client.get("/v1/notify/today")).json()
    assert today["counts"]["to_review"] == 2


# --------------------------------------------------------------------------- #
# The Claude card's own last run (R2)
# --------------------------------------------------------------------------- #
async def test_the_claude_card_reads_its_own_last_run(
    client, db_session, test_user, it_track
):
    assert (await client.get("/v1/scout/runs/last?driver=claude")).json() is None
    old = datetime.now(UTC) - timedelta(days=3)
    claude = await claude_run(db_session, test_user)
    claude.created_at = old
    # More bot runs since than the run list reads (30): Claude's still shows.
    bots = []
    for n in range(31):
        bot = _run(test_user, it_track, when=old + timedelta(minutes=n + 1))
        bot.criteria = {**claude.criteria, "driver": DRIVER_BOT}
        bots.append(bot)
    db_session.add_all(bots)
    await db_session.commit()

    listed = (await client.get("/v1/scout/runs")).json()
    assert str(claude.id) not in {r["id"] for r in listed}
    last = (await client.get("/v1/scout/runs/last?driver=claude")).json()
    assert last["id"] == str(claude.id)
    bot = (await client.get("/v1/scout/runs/last?driver=bot")).json()
    assert bot["id"] == str(bots[-1].id)
    assert (await client.get("/v1/scout/runs/last?driver=x")).status_code == 422


# --------------------------------------------------------------------------- #
# Fits and gaps in Results (R4)
# --------------------------------------------------------------------------- #
async def test_results_list_fits_and_gaps_apart(
    client, db_session, test_user, it_track
):
    run = _run(test_user, it_track)
    db_session.add(run)
    db_session.add(
        _finding(
            test_user,
            run,
            "a",
            7,
            why_fit="Title matches Help Desk; Posted today",
            gaps="Your résumé covers 0 of the 2 skills it names; "
            "Asks 8+ years; you have 5; Place unclear",
        )
    )
    await db_session.commit()
    item_ = (await client.get("/v1/scout/findings?run=all")).json()["items"][0]
    assert item_["why_list"] == ["Title matches Help Desk", "Posted today"]
    assert item_["gap_list"] == [
        "Your résumé covers 0 of the 2 skills it names",
        "Asks 8+ years; you have 5",
        "Place unclear",
    ]


# --------------------------------------------------------------------------- #
# A bot run (R3, R4)
# --------------------------------------------------------------------------- #
async def test_a_run_drops_foreign_and_off_target_jobs(
    db_session, sessions, test_user, track
):
    bot = await make_bot(db_session, test_user, track, sources={"feeds": False})
    run = await start(db_session, test_user, bot)
    await engine.execute(
        run.id,
        sessions=sessions,
        apis=[
            Fake(
                "remotive",
                [
                    item("remotive", 1, place="Remote - USA"),
                    item("remotive", 2, place="Remote - Ireland, UK"),
                    item(
                        "remotive",
                        3,
                        title="Inside Sales Representative",
                        place="Remote - USA",
                        text=SALES_TEXT,
                    ),
                    item(
                        "remotive",
                        4,
                        title="Help Desk Analyst",
                        place="Remote - Kraków",
                    ),
                    # Another field, but a short posting: a long shot, kept.
                    item(
                        "remotive",
                        5,
                        title="Account Executive",
                        place="Remote - USA",
                        text="Close deals.",
                    ),
                ],
            )
        ],
        client=httpx.AsyncClient(),
    )
    kept = {f.title: f for f in await findings(db_session, run)}
    assert set(kept) == {
        "IT Support Specialist",
        "Help Desk Analyst",
        "Account Executive",
    }
    assert kept["Account Executive"].fit_score <= 6 - 3  # a long shot
    gone = {
        d.reason: d
        for d in await db_session.scalars(
            select(ScoutDrop).where(ScoutDrop.run_id == run.id)
        )
    }
    assert gone["too_far"].place == "Remote - Ireland, UK"
    assert gone["not_your_kind"].title == "Inside Sales Representative"
    assert engine.DROP_LABELS["not_your_kind"] == "Not your kind of job"
    # Fits only in why_fit; the unreadable place is a gap.
    unclear = kept["Help Desk Analyst"]
    assert "Place unclear" in unclear.gaps
    assert "Place unclear" not in unclear.why_fit


async def test_a_place_without_a_country_gets_one(db_session, test_user, track):
    bot = await make_bot(
        db_session, test_user, track, place={"text": "Hillsboro, OR"}, radius=None
    )
    run = await start(db_session, test_user, bot)
    assert run.criteria["country"] == "US"


async def test_an_unreadable_place_takes_the_profiles_country(
    db_session, test_user, track
):
    db_session.add(ApplicationProfile(user_id=test_user.id, country="Canada"))
    await db_session.commit()
    bot = await make_bot(
        db_session, test_user, track, place={"text": "Maplecrest"}, radius=None
    )
    run = await start(db_session, test_user, bot)
    assert run.criteria["country"] == "CA"


async def _old_result(db, run, user, title, place, text, outcome=BELOW_BAR, note=None):
    key = f"remotive-{uuid.uuid4().hex[:8]}"
    url = f"https://jobs.example.com/{key}"
    f = ScoutFinding(
        id=uuid.uuid4(),
        user_id=user.id,
        run_id=run.id,
        track_id=run.track_id,
        source="remotive",
        url=url,
        url_key=key,
        company="Kestrel Byte",
        title=title,
        location=place,
        fit_score=4,
        why_fit="Title doesn't match your titles; Remote, fits your search",
        outcome=outcome,
        app_note=note,
        posted="2 days ago",
        score_parts={"title": 0, "total": 4},
        score_version=SCORE_VERSION - 1,
        created_at=datetime.now(UTC),
    )
    db.add(f)
    db.add(
        ScoutCapture(
            id=uuid.uuid4(),
            user_id=user.id,
            run_id=run.id,
            url_key=key,
            url=url,
            title=title,
            company="Kestrel Byte",
            location=place,
            description=text,
            via="bot",
            captured_at=datetime.now(UTC),
        )
    )
    return f


async def test_old_results_are_scored_again_by_the_new_rules(
    db_session, sessions, test_user, track
):
    bot = await make_bot(db_session, test_user, track, sources={"feeds": False})
    run = await start(db_session, test_user, bot)
    await engine.execute(
        run.id, sessions=sessions, apis=[Fake("remotive", [])], client=None
    )
    it_text = "Support staff on Windows, Active Directory and Microsoft 365."
    foreign = await _old_result(
        db_session, run, test_user, "IT Support Specialist", "Remote - Spain", it_text
    )
    sales = await _old_result(
        db_session, run, test_user, "Inside Sales Rep", "Remote - USA", SALES_TEXT
    )
    good = await _old_result(
        db_session, run, test_user, "IT Support Specialist", "Remote - USA", it_text
    )
    await db_session.commit()
    ids = [f.id for f in (foreign, sales, good)]
    db_session.expunge_all()

    await scout_results.list_findings(db_session, test_user.id, status="new")
    await db_session.commit()
    foreign, sales, good = [await db_session.get(ScoutFinding, i) for i in ids]
    assert foreign.outcome == FILTERED and "ES" in foreign.app_note
    # Not your kind is a long shot, still listed; never hidden.
    assert sales.outcome == BELOW_BAR and sales.fit_score <= 6 - 3
    assert "Not your kind of job" in sales.gaps
    assert good.outcome in (PICKED, BELOW_BAR)
    assert "Title doesn't match" not in good.why_fit
    assert good.score_version == SCORE_VERSION


# --------------------------------------------------------------------------- #
# The Search tab keeps to the profile's country (R3)
# --------------------------------------------------------------------------- #
def _listing(n, location, is_remote=False):
    title, company = "IT Support Specialist", f"Company {n}"
    tn, cn, ln = normalize(title), normalize(company), normalize(location)
    return JobListing(
        id=uuid.uuid4(),
        external_id=f"remotive_{n}",
        source="remotive",
        title=title,
        company=company,
        location=location,
        is_remote=is_remote,
        apply_url=f"https://example.com/{n}",
        content_hash=job_content_hash(tn, cn, ln),
        title_normalized=tn,
        company_normalized=cn,
    )


async def test_search_keeps_to_the_profiles_country(client, db_session, test_user):
    db_session.add(ApplicationProfile(user_id=test_user.id, country="United States"))
    db_session.add_all(
        [
            _listing(1, "Hillsboro, OR"),
            _listing(2, "Remote - USA", True),
            _listing(3, "Madrid, Spain"),
            _listing(4, "Bangkok, Thailand"),
            _listing(5, "Remote - Ireland, UK", True),
            _listing(6, "Remote", True),
            _listing(7, "Somewhereville"),
        ]
    )
    await db_session.commit()

    body = (await client.get("/v1/jobs/?q=IT support")).json()
    assert body["country"] == "US"
    places = {r["location"]: r["place_unclear"] for r in body["results"]}
    assert places == {
        "Hillsboro, OR": False,
        "Remote - USA": False,
        "Remote": False,
        "Somewhereville": True,
    }
    assert body["meta"]["total"] == 4

    anywhere = (await client.get("/v1/jobs/?q=IT support&country=any")).json()
    assert anywhere["country"] is None and anywhere["meta"]["total"] == 7
    spain = (await client.get("/v1/jobs/?q=IT support&country=Spain")).json()
    assert spain["country"] == "ES"
    assert {r["location"] for r in spain["results"]} == {
        "Madrid, Spain",
        "Remote",
        "Somewhereville",
    }
    # A typed place narrows by itself.
    typed = (await client.get("/v1/jobs/?q=IT support&location=Madrid")).json()
    assert typed["country"] is None
    assert [r["location"] for r in typed["results"]] == ["Madrid, Spain"]


async def test_hidden_results_say_why_and_come_back(
    client, db_session, sessions, test_user, track
):
    bot = await make_bot(db_session, test_user, track, sources={"feeds": False})
    run = await start(db_session, test_user, bot)
    await engine.execute(
        run.id, sessions=sessions, apis=[Fake("remotive", [])], client=None
    )
    it_text = "Support staff on Windows, Active Directory and Microsoft 365."
    foreign = await _old_result(
        db_session, run, test_user, "IT Support Specialist", "Remote - Spain", it_text
    )
    # Hidden by an earlier scoring that no longer hides it.
    back = await _old_result(
        db_session,
        run,
        test_user,
        "IT Support Specialist",
        "Remote - USA",
        it_text,
        outcome=FILTERED,
        note="Remote, but only in EMEA; you're in US",
    )
    await db_session.commit()
    ids = [foreign.id, back.id]
    db_session.expunge_all()
    await scout_results.list_findings(db_session, test_user.id, status="new")
    await db_session.commit()
    foreign, back = [await db_session.get(ScoutFinding, i) for i in ids]
    assert foreign.outcome == FILTERED
    assert back.outcome in (PICKED, BELOW_BAR) and back.app_note is None

    # Skip and Save say the real reason.
    r = await client.post(f"/v1/scout/findings/{foreign.id}/pass", json={})
    assert r.status_code == 409
    assert r.json()["detail"].startswith("Moved out of your results: Remote, but only")
    assert "ES" in r.json()["detail"]


async def test_a_profile_searching_anywhere_keeps_to_no_country(
    client, db_session, test_user
):
    db_session.add(
        ApplicationProfile(
            user_id=test_user.id, country="us", search_place={"anywhere": True}
        )
    )
    db_session.add_all([_listing(1, "Hillsboro, OR"), _listing(2, "Madrid, Spain")])
    await db_session.commit()
    body = (await client.get("/v1/jobs/?q=IT support")).json()
    assert body["country"] is None and body["meta"]["total"] == 2


async def test_the_home_country_is_a_code(db_session, test_user):
    from app.services.effective_settings import home_country

    assert home_country(ApplicationProfile(country="united states")) == "US"
    assert home_country(ApplicationProfile(search_place={"country": "ca"})) == "CA"
    assert home_country(ApplicationProfile(search_place={"anywhere": True})) is None
