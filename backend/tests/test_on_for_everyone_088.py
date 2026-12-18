"""Spec 088: every Job Catcher switch is on for everyone (owner, 2026-12-18:
"turn it on for everyone, I don't have real users").

A brand-new account that is not the owner and not a pilot user, on a fresh
database (no switch rows at all), gets every feature: the career profile
store (083), the matcher (084), work experience and shared fill know-how
(085), answer once, essay drafts and review (086), answer anywhere and AI
page maps (087). Admin can still turn each one off. The AI rules don't
change: the person's own Smart boost still starts off and is theirs to turn
on, and the matcher's own AI part (which would ask with the app's key, not
behind the person's Smart boost) stays off until admin turns it on.
"""

import pytest

from app.config import settings
from app.profile import answer_once_switch, matcher_switch
from app.profile import fill_map as fill_map_svc
from app.profile import switch as store_switch
from app.services import (
    essay_switch,
    fill_know_how,
    review_switch,
    work_switch,
)
from app.services.fill_rules import service as fill_rules
from app.services.users import create_user

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _owner_is_someone_else(monkeypatch):
    monkeypatch.setattr(settings, "admin_email", "owner@test.dev")


async def _fresh(db):
    return await create_user(db, email="alex.rivera@test.dev", name="Alex Rivera")


async def test_a_new_account_starts_on_the_profile_store(db_session):
    user = await _fresh(db_session)
    assert user.profile_store_since is not None
    assert await store_switch.mode(db_session) == "on"
    assert await store_switch.uses_store(db_session, user) is True


async def test_a_fresh_non_admin_user_gets_every_feature(db_session):
    user = await _fresh(db_session)
    assert user.role == "user"
    assert not answer_once_switch.is_owner(user)

    assert await matcher_switch.mode_for(db_session, user) == "on"
    assert await work_switch.mode_for(db_session, user) == "on"
    assert (await fill_know_how.setting(db_session))["enabled"] is True
    assert (await fill_rules.setting(db_session))["enabled"] is True
    assert await answer_once_switch.state_for(db_session, user) == {
        "on": True,
        "ai": True,
    }
    engine = await answer_once_switch.state_for(db_session, user, key="answer_anywhere")
    assert engine["on"] is True
    assert (await fill_map_svc.state_for(db_session, user))["on"] is True
    assert await essay_switch.mode_for(db_session, user) == "on"
    assert await essay_switch.ai_on(db_session) is True
    assert await review_switch.mode_for(db_session, user) == "on"


async def test_the_ai_rules_do_not_change(db_session):
    user = await _fresh(db_session)
    # The person's own Smart boost is still theirs to turn on.
    assert user.smart_boost is False
    # The matcher's AI part asks with the app's key, not behind Smart boost:
    # it stays off until admin turns it on.
    assert (await matcher_switch.setting(db_session))["ai"] == "off"
    assert await matcher_switch.ai_for(db_session) == "off"


async def test_admin_can_still_turn_each_one_off(db_session):
    user = await _fresh(db_session)
    await store_switch.set_mode(db_session, "off")
    await matcher_switch.set_setting(db_session, mode="off")
    await work_switch.set_setting(db_session, mode="off")
    await fill_know_how.save_setting(db_session, False)
    await essay_switch.set_setting(db_session, mode="off")
    await review_switch.set_setting(db_session, mode="off")
    for key in ("answer_once", "answer_anywhere", "fill_map"):
        await answer_once_switch.set_setting(db_session, mode="off", key=key)

    assert await store_switch.uses_store(db_session, user) is False
    assert await matcher_switch.mode_for(db_session, user) == "off"
    assert await work_switch.mode_for(db_session, user) == "off"
    assert (await fill_know_how.setting(db_session))["enabled"] is False
    assert await essay_switch.mode_for(db_session, user) == "off"
    assert await review_switch.mode_for(db_session, user) == "off"
    for key in ("answer_once", "answer_anywhere", "fill_map"):
        state = await answer_once_switch.state_for(db_session, user, key=key)
        assert state["on"] is False, key


async def test_a_pilot_set_by_admin_still_means_owner_and_listed_only(db_session):
    user = await _fresh(db_session)
    await essay_switch.set_setting(db_session, mode="pilot")
    await review_switch.set_setting(db_session, mode="pilot")
    await answer_once_switch.set_setting(db_session, mode="pilot")
    assert await essay_switch.mode_for(db_session, user) == "off"
    assert await review_switch.mode_for(db_session, user) == "off"
    assert (await answer_once_switch.state_for(db_session, user))["on"] is False


async def test_an_account_from_before_still_needs_its_import(db_session):
    """An existing account (made before 088) has no ``profile_store_since``:
    the store (and every feature behind it) serves it only after admin runs
    the import for it, which copies its old rows and is never run by a
    deploy."""
    user = await _fresh(db_session)
    user.profile_store_since = None
    await db_session.flush()
    assert await store_switch.uses_store(db_session, user) is False
    assert await matcher_switch.mode_for(db_session, user) == "off"
