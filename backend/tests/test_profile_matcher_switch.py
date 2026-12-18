"""The matcher switch and its admin routes (spec 084, T010; contracts/api.md
sections 1.4 and 6, research D41, data-model 1.3)."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.config import settings
from app.models.usage import AppSetting
from app.profile import matcher, matcher_switch, suggest, switch
from app.services.users import create_user


@pytest.fixture
def key(monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "test-key")


@pytest.fixture
def no_key(monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "")


async def _moved(db, user):
    """083's store serves this user (``uses_store`` true)."""
    await switch.set_mode(db, "on")
    user.profile_store_since = datetime.now(UTC)
    await db.flush()


# ── the module ────────────────────────────────────────────────────────────
async def test_missing_row_means_on_with_ai_off(db_session, test_user, key):
    # Spec 088: no row is on for everyone (it was off); the AI part stays off
    # until admin turns it on, and admin can still turn the matcher off.
    await _moved(db_session, test_user)
    assert await matcher_switch.setting(db_session) == {
        "mode": "on",
        "pilot_users": [],
        "ai": "off",
    }
    assert await matcher_switch.mode_for(db_session, test_user) == "on"
    assert await matcher_switch.ai_for(db_session) == "off"
    await matcher_switch.set_setting(db_session, mode="off")
    assert await matcher_switch.mode_for(db_session, test_user) == "off"


async def test_a_broken_row_reads_as_off(db_session):
    db_session.add(
        AppSetting(
            key=matcher_switch.SETTING_KEY,
            value={"mode": "loud", "pilot_users": "everyone", "ai": "maybe"},
        )
    )
    await db_session.flush()
    assert await matcher_switch.setting(db_session) == {
        "mode": "off",
        "pilot_users": [],
        "ai": "off",
    }


@pytest.mark.parametrize(
    ("mode", "in_pilot", "expect"),
    [
        ("off", False, "off"),
        ("shadow", False, "shadow"),
        ("pilot", True, "on"),
        ("pilot", False, "shadow"),
        ("on", False, "on"),
    ],
)
async def test_mode_for_follows_the_table(
    db_session, test_user, mode, in_pilot, expect
):
    await _moved(db_session, test_user)
    pilot = [str(test_user.id)] if in_pilot else []
    await matcher_switch.set_setting(db_session, mode=mode, pilot_users=pilot)
    assert await matcher_switch.mode_for(db_session, test_user) == expect


@pytest.mark.parametrize("mode", ["shadow", "pilot", "on"])
async def test_the_new_path_needs_the_store_too(db_session, test_user, mode):
    """083's ``uses_store`` false (store off, or the user's data not moved):
    the user's mode is ``off`` whatever the switch says."""
    await matcher_switch.set_setting(
        db_session, mode=mode, pilot_users=[str(test_user.id)]
    )
    assert await matcher_switch.mode_for(db_session, test_user) == "off"
    await switch.set_mode(db_session, "on")  # store on, data not moved
    assert await matcher_switch.mode_for(db_session, test_user) == "off"
    test_user.profile_store_since = datetime.now(UTC)
    await switch.set_mode(db_session, "shadow")  # moved, store not serving
    assert await matcher_switch.mode_for(db_session, test_user) == "off"
    assert await matcher_switch.mode_for(db_session, None) == "off"


async def test_set_setting_keeps_what_it_is_not_given(db_session):
    await matcher_switch.set_setting(db_session, mode="pilot", pilot_users=["a"])
    got = await matcher_switch.set_setting(db_session, ai="on")
    assert got == {"mode": "pilot", "pilot_users": ["a"], "ai": "on"}
    with pytest.raises(ValueError):
        await matcher_switch.set_setting(db_session, mode="loud")
    with pytest.raises(ValueError):
        await matcher_switch.set_setting(db_session, ai="maybe")
    with pytest.raises(ValueError):
        await matcher_switch.set_setting(
            db_session, pilot_users=[str(i) for i in range(51)]
        )


async def test_ai_for(db_session, key, monkeypatch):
    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    assert await matcher_switch.ai_for(db_session) == "on"
    # The AI switch off.
    await matcher_switch.set_setting(db_session, ai="off")
    assert await matcher_switch.ai_for(db_session) == "off"
    # The matcher off: no AI either.
    await matcher_switch.set_setting(db_session, mode="off", ai="on")
    assert await matcher_switch.ai_for(db_session) == "off"
    # No key.
    await matcher_switch.set_setting(db_session, mode="on")
    monkeypatch.setattr(settings, "nvidia_api_key", "  ")
    assert await matcher_switch.ai_for(db_session) == "off"


async def test_an_open_breaker_turns_the_ai_off(db_session, key):
    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    until = datetime.now(UTC) + timedelta(minutes=30)
    db_session.add(
        AppSetting(
            key=suggest.BREAKER_KEY,
            value={"until": until.isoformat(), "why": "auth"},
        )
    )
    await db_session.flush()
    assert await matcher_switch.ai_for(db_session) == "off"
    row = await db_session.get(AppSetting, suggest.BREAKER_KEY)
    past = datetime.now(UTC) - timedelta(minutes=1)
    row.value = {"until": past.isoformat(), "why": "auth"}
    await db_session.flush()
    assert await matcher_switch.ai_for(db_session) == "on"


# ── the admin routes ──────────────────────────────────────────────────────
@pytest.mark.parametrize(
    ("method", "body"), [("GET", None), ("PUT", {"mode": "shadow"})]
)
async def test_owner_only(client, method, body):
    r = await client.request(method, "/v1/admin/profile-matcher", json=body)
    assert r.status_code == 403


async def test_admin_get_with_nothing_yet(admin_client):
    r = await admin_client.get("/v1/admin/profile-matcher")
    assert r.status_code == 200
    assert r.json() == {
        # Spec 088: no row is on for everyone, AI still off.
        "setting": {"mode": "on", "pilot_users": [], "ai": "off"},
        "breaker": None,
        "ai_today": {"calls": 0},
        "data_version": matcher.data().version,
        "shadow": {
            "days": 7,
            "totals": {"pages": 0, "boxes": 0, "agree": 0, "agree_rate": None},
            "systems": [],
        },
    }


async def test_admin_put(admin_client, db_session, test_user, key):
    r = await admin_client.put(
        "/v1/admin/profile-matcher",
        json={"mode": "pilot", "pilot_users": [str(test_user.id)]},
    )
    assert r.status_code == 200
    assert r.json() == {
        "setting": {"mode": "pilot", "pilot_users": [str(test_user.id)], "ai": "off"}
    }
    r = await admin_client.put("/v1/admin/profile-matcher", json={"ai": "on"})
    assert r.json()["setting"] == {
        "mode": "pilot",
        "pilot_users": [str(test_user.id)],
        "ai": "on",
    }
    got = (await admin_client.get("/v1/admin/profile-matcher")).json()
    assert got["setting"]["ai"] == "on"


@pytest.mark.parametrize(
    "body",
    [
        {"mode": "loud"},
        {"ai": "maybe"},
        {"pilot_users": ["not-a-uuid"]},
        {"pilot_users": [str(uuid.uuid4()) for _ in range(51)]},
        {"other": 1},
    ],
)
async def test_admin_put_refuses_bad_bodies(admin_client, body):
    r = await admin_client.put("/v1/admin/profile-matcher", json=body)
    assert r.status_code == 422


async def test_pilot_users_must_exist(admin_client, db_session):
    gone = await create_user(db_session, email="gone@test.dev", name="Gone")
    gone.deleted_at = datetime.now(UTC)
    await db_session.commit()
    for who in (str(uuid.uuid4()), str(gone.id)):
        r = await admin_client.put(
            "/v1/admin/profile-matcher", json={"pilot_users": [who]}
        )
        assert r.status_code == 422
        assert r.json()["detail"]["code"] == "UNKNOWN_USER"
    assert (await matcher_switch.setting(db_session))["pilot_users"] == []


async def test_ai_on_without_a_key_is_refused(admin_client, db_session, no_key):
    r = await admin_client.put("/v1/admin/profile-matcher", json={"ai": "on"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "NO_AI_KEY"
    assert (await matcher_switch.setting(db_session))["ai"] == "off"
    # Turning it off never needs a key.
    r = await admin_client.put("/v1/admin/profile-matcher", json={"ai": "off"})
    assert r.status_code == 200
