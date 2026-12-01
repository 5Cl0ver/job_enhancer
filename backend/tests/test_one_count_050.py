"""One count of found jobs (spec 050 A): the nav badge, Needs you, Today and
Results' New all say the same number — one per job, not saved, passed or
hidden — so a count always matches the list it links to.

Invented companies only; no real database, no live sites.
"""

import uuid
from datetime import UTC, datetime, timedelta

from jose import jwt

from app.models.resume_track import ResumeTrack
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    DUPLICATE,
    PICKED,
    RUN_DONE,
    SAVED,
    SKIPPED,
    ScoutFinding,
    ScoutRun,
)
from app.services import scout_results


def _app_session() -> dict:
    token = jwt.encode(
        {"email": "user@test.dev", "session_id": "s-1"}, "k", algorithm="HS256"
    )
    return {"Authorization": f"Bearer {token}"}


async def _findings(db, user):
    track = ResumeTrack(id=uuid.uuid4(), user_id=user.id, name="IT Support")
    runs = [
        ScoutRun(
            id=uuid.uuid4(),
            user_id=user.id,
            track_id=track.id,
            criteria={"name": f"Bot {n}", "min_fit": 6, "driver": DRIVER_BOT},
            playbook_version="bot-1",
            status=RUN_DONE,
            driver=DRIVER_BOT,
        )
        for n in range(2)
    ]
    db.add_all([track, *runs])
    start = datetime.now(UTC) - timedelta(hours=3)
    rows = [
        # The same job found by two runs: one to look at, not two.
        (0, "a", PICKED),
        (1, "a", PICKED),
        (0, "b", BELOW_BAR),
        (0, "c", SAVED),
        (0, "d", SKIPPED),
        (0, "e", DUPLICATE),
        # Passed once, then found again: new again.
        (0, "f", SKIPPED),
        (1, "f", PICKED),
    ]
    for n, (run, key, outcome) in enumerate(rows):
        url = f"https://jobs.example.com/{key}"
        db.add(
            ScoutFinding(
                id=uuid.uuid4(),
                user_id=user.id,
                run_id=runs[run].id,
                track_id=track.id,
                source="greenhouse",
                url=url,
                url_key=url,
                company="Fernhollow Supply",
                title=f"Help Desk {key.upper()}",
                company_key="fernhollow supply",
                title_key=f"help desk {key}",
                fit_score=7,
                why_fit="Title matches Help Desk",
                outcome=outcome,
                created_at=start + timedelta(minutes=n),
            )
        )
    await db.commit()


def test_one_per_job_keeps_what_the_user_did():
    rows = [("x", "new", 1), ("x", "saved", 2), ("y", "passed", 3), ("y", "new", 4)]
    assert scout_results.one_per_job(rows) == {"x": ("saved", 2), "y": ("new", 4)}


async def test_every_count_of_found_jobs_is_the_same(client, db_session, test_user):
    await _findings(db_session, test_user)
    assert await scout_results.count_new(db_session, test_user.id) == 3

    results = (await client.get("/v1/scout/findings?status=new&run=all")).json()
    assert results["counts"]["new"] == 3 and len(results["items"]) == 3

    assert (await client.get("/v1/attention")).json()["scout_review"] == 3

    today = (await client.get("/v1/notify/today")).json()
    assert today["counts"]["to_review"] == 3

    client.headers.update(_app_session())
    needs = (await client.get("/v1/actions/needs-you")).json()
    found = [i for i in needs["items"] if i["kind"] == "results"]
    assert found[0]["count"] == 3
    assert found[0]["title"] == "3 found jobs to look at"


async def test_no_finds_no_count(client, db_session, test_user):
    assert await scout_results.count_new(db_session, test_user.id) == 0
    assert (await client.get("/v1/notify/today")).json()["counts"]["to_review"] == 0
