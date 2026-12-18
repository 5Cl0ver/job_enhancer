"""The "Review this application" switch (spec 086 part C): with no row it is
on for everyone (spec 088; it was the owner's pilot). A pilot set by admin is
the owner (the ``admin_email`` user, any case and spaces) and the listed
users, everyone else off, never a shadow mode; the admin changes it; anyone
else gets 403."""

import pytest
from httpx import AsyncClient

from app.config import settings
from app.models.usage import AppSetting
from app.services import review_switch
from app.services.users import create_user

pytestmark = pytest.mark.asyncio


async def test_missing_row_is_on_and_a_pilot_is_the_owners(db_session, monkeypatch):
    # Spec 088: no row is on for everyone; admin's pilot is the owner only.
    monkeypatch.setattr(settings, "admin_email", "  Owner@Example.COM ")
    owner = await create_user(db_session, email="owner@example.com", name="Owner")
    other = await create_user(db_session, email="other@example.com", name="Other")
    assert await review_switch.setting(db_session) == {
        "mode": "on",
        "pilot_users": [],
        "ai": "on",
    }
    assert await review_switch.mode_for(db_session, owner) == "on"
    assert await review_switch.mode_for(db_session, other) == "on"
    await review_switch.set_setting(db_session, mode="pilot")
    assert await review_switch.mode_for(db_session, owner) == "on"
    assert await review_switch.mode_for(db_session, other) == "off"


async def test_an_empty_admin_email_names_no_one(db_session, test_user, monkeypatch):
    monkeypatch.setattr(settings, "admin_email", "")
    # Under a pilot (spec 088: no row is on for everyone).
    await review_switch.set_setting(db_session, mode="pilot")
    nobody = await create_user(db_session, email="", name="No email")
    assert await review_switch.mode_for(db_session, nobody) == "off"
    assert await review_switch.mode_for(db_session, test_user) == "off"


async def test_a_broken_row_reads_as_off(db_session, test_user, monkeypatch):
    monkeypatch.setattr(settings, "admin_email", test_user.email)
    db_session.add(
        AppSetting(
            key=review_switch.SETTING_KEY,
            value={"mode": "shadow", "pilot_users": "everyone", "ai": "loud"},
        )
    )
    await db_session.flush()
    assert await review_switch.setting(db_session) == {
        "mode": "off",
        "pilot_users": [],
        "ai": "off",
    }
    assert await review_switch.mode_for(db_session, test_user) == "off"


@pytest.mark.parametrize(
    ("mode", "in_pilot", "expect"),
    [
        ("off", True, "off"),
        ("pilot", True, "on"),
        ("pilot", False, "off"),
        ("on", False, "on"),
    ],
)
async def test_mode_for(db_session, test_user, monkeypatch, mode, in_pilot, expect):
    monkeypatch.setattr(settings, "admin_email", "someone-else@example.com")
    pilot = [str(test_user.id)] if in_pilot else []
    await review_switch.set_setting(db_session, mode=mode, pilot_users=pilot)
    assert await review_switch.mode_for(db_session, test_user) == expect


async def test_route_says_on_for_everyone_and_under_a_pilot_the_owner_only(
    client: AsyncClient, db_session, test_user, monkeypatch
):
    monkeypatch.setattr(settings, "admin_email", "admin@elsewhere.dev")
    r = await client.get("/v1/review/switch")
    assert r.status_code == 200
    assert r.json() == {"on": True}  # spec 088: no row is on for everyone
    await review_switch.set_setting(db_session, mode="pilot")
    await db_session.commit()
    monkeypatch.setattr(settings, "admin_email", "USER@test.dev")
    assert (await client.get("/v1/review/switch")).json() == {"on": True}
    monkeypatch.setattr(settings, "admin_email", "admin@elsewhere.dev")
    assert (await client.get("/v1/review/switch")).json() == {"on": False}


async def test_admin_puts_and_reads_the_setting(
    admin_client: AsyncClient, db_session, test_user, monkeypatch
):
    monkeypatch.setattr(settings, "admin_email", "admin@test.dev")
    got = (await admin_client.get("/v1/review/switch")).json()
    assert got == {
        "on": True,
        "setting": {"mode": "on", "pilot_users": [], "ai": "on"},  # spec 088
    }
    r = await admin_client.put(
        "/v1/review/switch", json={"mode": "on", "pilot_users": [str(test_user.id)]}
    )
    assert r.status_code == 200
    assert r.json()["setting"] == {
        "mode": "on",
        "pilot_users": [str(test_user.id)],
        "ai": "on",
    }
    assert (await admin_client.put("/v1/review/switch", json={"mode": "off"})).json()[
        "setting"
    ]["mode"] == "off"
    assert (await admin_client.get("/v1/review/switch")).json()["on"] is False


async def test_admin_put_refuses_unknown_users_and_modes(admin_client: AsyncClient):
    r = await admin_client.put(
        "/v1/review/switch",
        json={"pilot_users": ["00000000-0000-0000-0000-000000000001"]},
    )
    assert r.status_code == 422
    assert (
        await admin_client.put("/v1/review/switch", json={"mode": "shadow"})
    ).status_code == 422


async def test_non_admin_put_is_403(client: AsyncClient, monkeypatch, test_user):
    # Even the owner's email without the admin role can't change it.
    monkeypatch.setattr(settings, "admin_email", test_user.email)
    r = await client.put("/v1/review/switch", json={"mode": "on"})
    assert r.status_code == 403
    assert "setting" not in (await client.get("/v1/review/switch")).json()
