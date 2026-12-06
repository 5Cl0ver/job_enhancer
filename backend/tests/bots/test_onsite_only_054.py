"""Spec 054 D2: an on-site-only bot keeps no remote results: a row that
reads remote (even naming a town), or one the source itself marks remote;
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


def test_the_sources_own_remote_mark_counts_when_the_row_is_unclear():
    row = {"title": "Help Desk Analyst", "place": "Maplecrest, TX", "is_remote": True}
    assert decide_row(row, ONSITE).reason == "remote"
    # An on-site row the source marks remote: the row's own words win.
    onsite = {**row, "place": "Maplecrest, TX (On-site)"}
    assert isinstance(decide_row(onsite, ONSITE), Keep)
    # Any-place searches never drop it.
    anywhere = Criteria(location="Maplecrest, TX", country="US")
    assert isinstance(decide_row(row, anywhere), Keep)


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
                    item("remotive", 3, company="Larkspur Data", is_remote=True),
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
