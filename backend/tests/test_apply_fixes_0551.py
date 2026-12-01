"""Apply for me 0.55.1 fixes (Tester Bot 2.2–2.5), the app's side.

A fix Job Catcher couldn't put in comes back to the user within seconds, in
Needs you, with why and the box's choices ("No choice matches 'Mobile' —
pick one: Home, Home Cellular"), never a hang on "Putting your answers in…";
one it put in is done. Filling that waits for the application's tab says so.
An error the site shows by a box ("Error - Degree required") goes to Needs
you, also from a step being looked over. Invented people and places only.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.schemas.apply import FIX_RESULT_REASONS
from app.services import apply_driver as drv
from tests.test_apply_driver_045 import (
    BASE,
    INFO,
    _box,
    _filling,
    _report,
    _run,
    _state,
)

PHONE_TYPE = _box(
    "Phone Device Type", "", required=True, options=["Home", "Home Cellular"]
)


# --------------------------------------------------------------------------- #
# Pure rules
# --------------------------------------------------------------------------- #


def test_why_a_fix_failed_names_the_choices():
    got = drv.fix_failed_why("no_option", "Mobile", ["Home", "Home Cellular"])
    assert got == "No choice matches 'Mobile' — pick one: Home, Home Cellular"
    many = [f"Choice {i}" for i in range(12)]
    assert drv.fix_failed_why("no_option", "X", many).endswith("Choice 7…")
    assert "couldn't find" in drv.fix_failed_why("not_here", "X", [])
    assert drv.fix_failed_why("odd", "X", []) == drv.FIX_WHY["error"]


def test_a_box_with_an_error_is_a_need_with_the_sites_words():
    step = {
        "key": "my-experience",
        "rows": [
            {"q": "Degree", "a": "", "err": "Error - Degree required"},
            {"q": "School", "a": "Maplewood Community College"},
        ],
    }
    assert drv.needs_of(step) == [
        {
            "step": "my-experience",
            "q": "Degree",
            "k": 1,
            "why": "Error - Degree required",
        }
    ]
    assert drv.has_errors(step) and not drv.has_errors({"rows": [{"q": "A"}]})


def test_failed_fixes_come_first_and_never_twice():
    step = {
        "key": "s1",
        "rows": [
            {"q": "Phone Device Type", "a": "", "required": True},
            {"q": "Middle name", "a": "", "required": True},
        ],
    }
    failed = [
        {
            "step": "s1",
            "q": "Phone Device Type",
            "k": 1,
            "why": "No choice matches 'Mobile'",
            "options": ["Home", "Home Cellular"],
        }
    ]
    got = drv.needs_after_fixes(step, failed)
    assert [n["q"] for n in got] == ["Phone Device Type", "Middle name"]
    assert got[0]["options"] == ["Home", "Home Cellular"]
    assert got[0]["why"].startswith("No choice matches")


# --------------------------------------------------------------------------- #
# Through the API
# --------------------------------------------------------------------------- #


async def _needs_phone_type(client, db, user) -> tuple[str, dict]:
    rid, _sj = await _filling(client, db, user)
    r = await _report(client, rid, boxes=[*INFO, PHONE_TYPE])
    assert r.json()["status"] == "needs_you"
    run = await _run(client, rid)
    need = run["needs"][0]
    # 2.2: the list's choices go with it, so the app shows buttons.
    assert need["q"] == "Phone Device Type"
    assert need["options"] == ["Home", "Home Cellular"]
    r = await client.post(
        f"{BASE}/{rid}/step-fixes",
        json={
            "fixes": [{"step": need["step"], "q": need["q"], "k": 1, "to": "Mobile"}]
        },
    )
    assert r.json()["status"] == "filling"
    fix = r.json()["fixes"][-1]
    assert fix["status"] == "sent"
    return rid, fix


@pytest.mark.asyncio
async def test_no_choice_matches_comes_back_with_the_choices(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, fix = await _needs_phone_type(client, db_session, test_user)
    r = await client.post(
        f"{BASE}/{rid}/fill-results",
        json={
            "fixes": [
                {
                    "id": fix["id"],
                    "ok": False,
                    "reason": "no_option",
                    "options": ["Home", "Home Cellular"],
                }
            ]
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "needs_you"
    assert r.json()["drive"]["fixes"] == []  # nothing left for Job Catcher
    run = await _run(client, rid)
    assert run["fixes"][-1]["status"] == "failed"
    need = run["needs"][0]
    assert need["q"] == "Phone Device Type"
    assert need["why"] == "No choice matches 'Mobile' — pick one: Home, Home Cellular"
    assert need["options"] == ["Home", "Home Cellular"]
    # Answered again with one of the choices: it goes back to Job Catcher.
    r = await client.post(
        f"{BASE}/{rid}/step-fixes",
        json={"fixes": [{"step": need["step"], "q": need["q"], "to": "Home Cellular"}]},
    )
    assert r.json()["status"] == "filling"


@pytest.mark.asyncio
async def test_a_fix_put_in_is_done(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, fix = await _needs_phone_type(client, db_session, test_user)
    r = await client.post(
        f"{BASE}/{rid}/fill-results", json={"fixes": [{"id": fix["id"], "ok": True}]}
    )
    assert r.json()["status"] == "filling"
    assert (await _run(client, rid))["fixes"][-1]["status"] == "done"


@pytest.mark.asyncio
async def test_a_box_the_user_changed_on_the_page_stays_theirs(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, fix = await _needs_phone_type(client, db_session, test_user)
    await client.post(
        f"{BASE}/{rid}/fill-results",
        json={"fixes": [{"id": fix["id"], "ok": False, "reason": "yours"}]},
    )
    got = (await _run(client, rid))["fixes"][-1]
    assert got["status"] == "done" and got["by_you"] is True


@pytest.mark.asyncio
async def test_waiting_for_the_tab_is_said_then_cleared(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _fix = await _needs_phone_type(client, db_session, test_user)
    await client.post(f"{BASE}/{rid}/fill-results", json={"hidden": True})
    run = await _run(client, rid)
    assert run["tab_hidden"] is True
    assert any(e["kind"] == "tab_hidden" for e in run["events"])
    # The tab shows again (or a step report comes): cleared.
    await client.post(f"{BASE}/{rid}/fill-results", json={"hidden": False})
    assert (await _run(client, rid))["tab_hidden"] is False
    await client.post(f"{BASE}/{rid}/fill-results", json={"hidden": True})
    await _report(client, rid, boxes=[*INFO, PHONE_TYPE])
    assert (await _run(client, rid))["tab_hidden"] is False


@pytest.mark.asyncio
async def test_an_error_by_a_box_while_looked_over_goes_to_needs_you(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    assert (await _report(client, rid)).json()["status"] == "review"
    degree = _box("Degree", "", err="Error - Degree required")
    r = await _report(client, rid, boxes=[*INFO, degree])
    assert r.json()["status"] == "needs_you"
    need = (await _run(client, rid))["needs"][0]
    assert need == {
        "step": need["step"],
        "q": "Degree",
        "k": 1,
        "why": "Error - Degree required",
    }


@pytest.mark.asyncio
async def test_a_reason_the_app_doesnt_know_is_an_error_never_a_hang(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    """Review: the page side can say consent / no_data / unverified (or a
    newer Job Catcher something else): never a 422 that leaves the fix "sent"."""
    assert drv.FIX_REASONS == FIX_RESULT_REASONS
    rid, fix = await _needs_phone_type(client, db_session, test_user)
    r = await client.post(
        f"{BASE}/{rid}/fill-results",
        json={
            "fixes": [
                {
                    "id": fix["id"],
                    "ok": False,
                    "reason": "consent",
                    "options": ["x"] * 90,
                }
            ]
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "needs_you"
    got = (await _run(client, rid))["fixes"][-1]
    assert got["status"] == "failed" and got["why"] == drv.FIX_WHY["error"]


@pytest.mark.asyncio
async def test_results_for_an_ended_run_are_ignored_and_bad_input_refused(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, fix = await _needs_phone_type(client, db_session, test_user)
    # A body that isn't a result at all is refused…
    r = await client.post(
        f"{BASE}/{rid}/fill-results", json={"fixes": [{"id": fix["id"]}]}
    )
    assert r.status_code == 422
    await client.post(f"{BASE}/{rid}/stop")
    # Ended: refused like every other step route ("This application has ended").
    r = await client.post(f"{BASE}/{rid}/fill-results", json={"hidden": True})
    assert r.status_code == 400
    assert (await _state(db_session, test_user)).get("run_id") is None
