"""Spec 054 D2: an on-site-only bot keeps no remote-only results: a row
whose own words are remote (even naming a town), or one the source marks
remote that names no mode or town. Remote as an option on an office job
("Austin, TX (Remote eligible)", "Austin, TX or Remote") is kept;
and its older open remote results are hidden when listed. Invented
companies and places; no network, no AI."""

import uuid
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy import select

from app.models.scout import FILTERED, PICKED, ScoutCapture, ScoutFinding
from app.services import scout_results
from app.services.bots import engine
from app.services.scout_rules import Criteria, Keep, decide_posting, decide_row
from tests.bots.test_engine import Fake, item, make_bot, start
from tests.bots.test_honest_numbers_050c import _bot_run

# --------------------------------------------------------------------------- #
# D2: on-site only keeps no remote results
# --------------------------------------------------------------------------- #
ONSITE = Criteria(location="Maplecrest, TX", country="US", remote="no_remote")


@pytest.mark.parametrize(
    "where",
    ["Remote - Maplecrest, TX", "Maplecrest, TX (Remote)", "Remote / Maplecrest, TX"],
)
def test_a_remote_row_that_names_a_town_is_dropped(where):
    assert decide_row(
        {"title": "Help Desk Analyst", "place": where}, ONSITE
    ).reason == ("remote")


def test_the_sources_own_remote_mark_counts_only_when_the_row_names_no_mode():
    row = {"title": "Help Desk Analyst", "place": "United States", "is_remote": True}
    assert decide_row(row, ONSITE).reason == "remote"
    # An on-site row the source marks remote: the row's own words win.
    onsite = {**row, "place": "Maplecrest, TX (On-site)"}
    assert isinstance(decide_row(onsite, ONSITE), Keep)
    # Any-place searches never drop it.
    anywhere = Criteria(location="Maplecrest, TX", country="US")
    assert isinstance(decide_row(row, anywhere), Keep)


@pytest.mark.parametrize(
    "where",
    [
        # Two modes, or remote as one choice: the flag never settles it.
        "Remote or Hybrid",
        "Maplecrest, TX or Remote",
        "On-site or Remote",
        # Remote as an option on an office job.
        "Maplecrest, TX (Remote eligible)",
        # A telecommute posting (the source's flag) that names an office.
        "Maplecrest, TX",
    ],
)
def test_jobs_that_can_be_worked_on_site_are_kept(where):
    row = {"title": "Help Desk Analyst", "place": where, "is_remote": True}
    assert isinstance(decide_row(row, ONSITE), Keep)
    posting = {**row, "text": "Help desk support for our office."}
    assert isinstance(decide_posting(posting, ONSITE), Keep)


def test_a_posting_that_offers_a_choice_is_kept():
    posting = {
        "title": "Help Desk Analyst",
        "place": "Maplecrest, TX",
        "text": "Location: Remote or Maplecrest office",
    }
    assert isinstance(decide_posting(posting, ONSITE), Keep)


@pytest.mark.asyncio
async def test_an_onsite_bot_keeps_no_remote_result(
    db_session, sessions, test_user, track
):
    bot = await make_bot(
        db_session,
        test_user,
        track,
        remote="no",
        sources={"feeds": False, "apis": True},
    )
    run = await start(db_session, test_user, bot)
    await engine.execute(
        run.id,
        sessions=sessions,
        apis=[
            Fake(
                "remotive",
                [
                    item("remotive", 1),
                    item(
                        "remotive",
                        2,
                        company="Kestrel Byte",
                        place="Remote - Maplecrest, TX",
                    ),
                    item(
                        "remotive",
                        3,
                        company="Larkspur Data",
                        place="United States",
                        is_remote=True,
                    ),
                ],
            )
        ],
        client=httpx.AsyncClient(),
    )
    kept = list(
        await db_session.scalars(
            select(ScoutFinding.url).where(ScoutFinding.run_id == run.id)
        )
    )
    assert kept == ["https://jobs.example.com/remotive/1"]


@pytest.mark.asyncio
async def test_older_remote_results_of_an_onsite_bot_are_hidden(
    db_session, sessions, test_user, track
):
    run = await _bot_run(db_session, test_user, track, sessions)
    run.criteria = {**run.criteria, "remote": "no_remote"}
    key = f"remotive-{uuid.uuid4().hex[:8]}"
    url = f"https://jobs.example.com/{key}"
    old = ScoutFinding(
        id=uuid.uuid4(),
        user_id=test_user.id,
        run_id=run.id,
        track_id=run.track_id,
        source="remotive",
        url=url,
        url_key=key,
        company="Kestrel Byte",
        title="IT Support Specialist",
        location="Remote - Maplecrest, TX",
        fit_score=7,
        outcome=PICKED,
        score_version=1,
        created_at=datetime.now(UTC),
    )
    db_session.add(old)
    db_session.add(
        ScoutCapture(
            id=uuid.uuid4(),
            user_id=test_user.id,
            run_id=run.id,
            url_key=key,
            url=url,
            title="IT Support Specialist",
            company="Kestrel Byte",
            location="Remote - Maplecrest, TX",
            description="Windows and Active Directory support.",
            via="bot",
            captured_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    old_id = old.id
    db_session.expunge_all()  # read back as stored
    page = await scout_results.list_findings(db_session, test_user.id, status="hidden")
    await db_session.commit()
    old = await db_session.get(ScoutFinding, old_id)
    assert old.outcome == FILTERED
    assert old.app_note == "It's remote; you want on-site or hybrid"
    assert [i["title"] for i in page["items"]] == ["IT Support Specialist"]
    assert page["counts"]["hidden"] == len(page["items"])


# State codes OR and OK are never the words "or" / "ok" (spec 054 review).
@pytest.mark.parametrize(
    "where",
    ["Remote - Portland, OR", "Portland, OR (Remote)", "Remote - Tulsa, OK"],
)
def test_a_state_code_is_never_a_choice(where):
    row = {"title": "Help Desk Analyst", "place": where}
    assert decide_row(row, ONSITE).reason == "remote"
    posting = {**row, "text": "Help desk support."}
    assert decide_posting(posting, ONSITE).reason == "remote"


@pytest.mark.parametrize(
    "where", ["Portland, OR or Remote", "Portland, OR (Remote eligible)"]
)
def test_an_oregon_job_workable_on_site_is_kept(where):
    row = {"title": "Help Desk Analyst", "place": where}
    assert isinstance(decide_row(row, ONSITE), Keep)


def test_a_posting_line_with_a_state_code_still_reads_remote():
    posting = {
        "title": "Help Desk Analyst",
        "place": "",
        "text": "Location: Remote - Portland, OR",
    }
    assert decide_posting(posting, ONSITE).reason == "remote"
