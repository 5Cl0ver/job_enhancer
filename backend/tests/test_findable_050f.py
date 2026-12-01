"""Titles and Smart boost you can find (spec 050 F).

- Title ideas say why there are none (no résumé, no titles read from it, or
  none to suggest), and so do the AI's (off, nothing read, all repeats, the
  AI gave nothing).
- A second look on demand (POST /v1/boost/look) on the results on screen:
  any run (Claude's too), the person's own findings only, ≤10 a press, top
  first, never a long shot, the same daily cap; off makes no call.

Every AI answer is a fake: nothing reaches NVIDIA. Invented people,
companies and places.
"""

import uuid

from sqlalchemy import select

from app.models.resume import Resume
from app.models.scout import DRIVER_CLAUDE, RUN_STOPPED, ScoutFinding
from app.services import allowance, smart_helpers
from tests import test_smart_helpers_049j as j
from tests.api.test_scout_tracks import _other_user

# The 049 J helpers' fakes and people (a fake AI, Smart boost on).
TITLE_IDEAS, _bot_run, _nurse = j.TITLE_IDEAS, j._bot_run, j._nurse
_quiet, fake, on, real_door = j._quiet, j.fake, j.on, j.real_door


# --------------------------------------------------------------------------- #
# Titles you'd be good at: why there are none
# --------------------------------------------------------------------------- #
async def test_setup_says_no_resume(client):
    body = (await client.get("/v1/bots/title-suggestions")).json()
    assert body["titles"] == [] and body["reason"] == "no_resume"


async def test_setup_says_no_titles_read(client, db_session, test_user):
    db_session.add(
        Resume(
            id=uuid.uuid4(),
            user_id=test_user.id,
            filename="blank.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text="Hello there.",
            is_active=True,
            is_master=True,
            parsed_history={"work": []},
        )
    )
    await db_session.commit()
    body = (await client.get("/v1/bots/title-suggestions")).json()
    assert body["titles"] == [] and body["reason"] == "no_titles"
    assert body["resume"]["filename"] == "blank.pdf"


async def test_setup_with_titles_has_no_reason(client, db_session, test_user):
    await _nurse(db_session, test_user.id)
    body = (await client.get("/v1/bots/title-suggestions")).json()
    assert body["titles"] and body["reason"] is None


async def test_ai_titles_nothing_read_makes_no_call(client, on, fake):
    f = fake({"titles": TITLE_IDEAS})
    body = (await client.post("/v1/boost/titles", json={})).json()
    assert body == {"available": False, "titles": [], "reason": "nothing_read"}
    assert f.calls == []


async def test_ai_titles_all_repeats_say_so(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    fake(
        {
            "titles": {
                "titles": [
                    {"title": "Registered Nurse", "why": "A rule idea already"},
                    {"title": "Nurse Practitioner", "why": "Licensed"},
                ]
            }
        }
    )
    body = (await client.post("/v1/boost/titles", json={})).json()
    assert body == {"available": False, "titles": [], "reason": "none_new"}


async def test_ai_titles_with_ideas_have_no_reason(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    fake({"titles": TITLE_IDEAS})
    body = (await client.post("/v1/boost/titles", json={})).json()
    assert body["available"] is True and body["reason"] is None


# --------------------------------------------------------------------------- #
# A second look on demand
# --------------------------------------------------------------------------- #
NOTE = {"note": "Fits: Epic charting. Asks for ACLS.", "nudge": 0}


def _ids(rows):
    return [str(r.id) for r in rows]


async def _notes(db, run_id):
    # Columns, not rows: fresh from the database, the session left alone.
    rows = await db.execute(
        select(ScoutFinding.id, ScoutFinding.ai_note).where(
            ScoutFinding.run_id == run_id
        )
    )
    return dict(rows.all())


async def test_look_off_makes_no_call(client, db_session, test_user, fake):
    await _nurse(db_session, test_user.id)
    _, rows = await _bot_run(db_session, test_user.id, [9, 8])
    f = fake({"look": NOTE})
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    assert body == {"available": False, "noted": 0, "reason": "off"}
    assert f.calls == []


async def test_look_works_for_claude_runs(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    run, rows = await _bot_run(
        db_session, on.id, [9, 7], driver=DRIVER_CLAUDE, status=RUN_STOPPED
    )
    f = fake({"look": NOTE})
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    assert body == {"available": True, "noted": 2, "reason": None}
    assert f.helpers == ["look", "look"]
    # The posting the run captured is what the AI read.
    assert "Posting 0" in f.calls[0][1][1]["content"]
    assert set((await _notes(db_session, run.id)).values()) == {NOTE["note"]}


async def test_look_five_a_press_no_long_shots_once_each(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    fits = [9, 9, 8, 8, 8, 7, 7, 7, 6, 6, 6, 5, 2]
    run, rows = await _bot_run(db_session, on.id, fits)
    f = fake({"look": NOTE})

    async def press():
        res = await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
        return res.json()

    # Five a press, top first, saying there's more.
    assert await press() == {"available": True, "noted": 5, "reason": "more"}
    notes = await _notes(db_session, run.id)
    by_fit = {r.id: r.fit_score for r in rows}
    noted = sorted((by_fit[i] for i, n in notes.items() if n), reverse=True)
    assert noted == [9, 9, 8, 8, 8]
    assert await press() == {"available": True, "noted": 5, "reason": "more"}
    # The last two (a 6 and a 5, near the bar); the 2, a long shot, never.
    assert await press() == {"available": True, "noted": 2, "reason": None}
    assert await press() == {"available": True, "noted": 0, "reason": "all_noted"}
    assert len(f.calls) == 12


async def test_look_stops_when_its_time_is_spent(
    client, db_session, on, fake, monkeypatch
):
    await _nurse(db_session, on.id)
    monkeypatch.setattr(smart_helpers, "LOOK_BUDGET_S", 0.0)
    _, rows = await _bot_run(db_session, on.id, [9, 8, 7])
    f = fake({"look": NOTE})
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    # At least one, then the rest wait for the next press.
    assert body == {"available": True, "noted": 1, "reason": "more"}
    assert len(f.calls) == 1


async def test_look_never_reaches_another_persons_findings(
    client, db_session, on, fake
):
    other = await _other_user(db_session)
    run, rows = await _bot_run(db_session, other.id, [9])
    f = fake({"look": NOTE})
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    assert body["reason"] == "all_noted" and body["noted"] == 0
    assert f.calls == []
    assert list((await _notes(db_session, run.id)).values()) == [None]


async def test_look_failure_says_unavailable(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    _, rows = await _bot_run(db_session, on.id, [9, 8])
    f = fake({"look": None})
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    assert body == {"available": False, "noted": 0, "reason": "unavailable"}
    assert len(f.calls) == 1


async def test_look_daily_cap_holds(client, db_session, on, real_door, monkeypatch):
    await _nurse(db_session, on.id)
    monkeypatch.setitem(allowance.DEFAULTS, "boost_look", 2)
    _, rows = await _bot_run(db_session, on.id, [9, 8, 7, 7])
    calls = real_door(NOTE)
    body = (
        await client.post("/v1/boost/look", json={"finding_ids": _ids(rows)})
    ).json()
    assert body == {"available": True, "noted": 2, "reason": "unavailable"}
    assert len(calls) == 2


async def test_look_needs_ids(client, on):
    res = await client.post("/v1/boost/look", json={"finding_ids": []})
    assert res.status_code == 422
