"""The work-experience switch (spec 085 part C): on by default since spec
088 (it was off), admin can turn it off, a pilot
for listed users only, and the bundle's ``work`` part on every reply."""

import pytest
from httpx import AsyncClient

from app.models.usage import AppSetting
from app.services import work_switch
from app.services.users import create_user

pytestmark = pytest.mark.asyncio


async def test_missing_row_means_on(db_session, test_user):
    # Spec 088: no row is on for everyone (it was off).
    assert await work_switch.setting(db_session) == {"mode": "on", "pilot_users": []}
    assert await work_switch.mode_for(db_session, test_user) == "on"


async def test_a_broken_row_reads_as_off(db_session, test_user):
    db_session.add(
        AppSetting(
            key=work_switch.SETTING_KEY,
            value={"mode": "loud", "pilot_users": "everyone"},
        )
    )
    await db_session.flush()
    assert await work_switch.setting(db_session) == {"mode": "off", "pilot_users": []}
    assert await work_switch.mode_for(db_session, test_user) == "off"


@pytest.mark.parametrize(
    ("mode", "in_pilot", "expect"),
    [
        ("off", True, "off"),
        ("pilot", True, "on"),
        ("pilot", False, "off"),
        ("on", False, "on"),
    ],
)
async def test_mode_for(db_session, test_user, mode, in_pilot, expect):
    pilot = [str(test_user.id)] if in_pilot else []
    await work_switch.set_setting(db_session, mode=mode, pilot_users=pilot)
    assert await work_switch.mode_for(db_session, test_user) == expect


async def test_bundle_says_off_and_carries_no_answers(
    client: AsyncClient, db_session, test_user
):
    # Admin turned it off (spec 088: no row is on).
    await work_switch.set_setting(db_session, mode="off")
    await db_session.commit()
    await client.put(
        "/v1/autofill/work-follow-ups",
        json={
            "job_key": "kelso labs|analyst|2021",
            "answers": {"reason_leaving": "Moved"},
        },
    )
    full = (await client.get("/v1/autofill/bundle")).json()
    assert full["work"] == {"mode": "off", "follow_ups": []}
    same = (await client.get(f"/v1/autofill/bundle?version={full['version']}")).json()
    assert same["changed"] is False
    assert same["work"] == {"mode": "off", "follow_ups": []}


async def test_bundle_carries_the_users_own_answers_when_on(
    client: AsyncClient, db_session, test_user
):
    await work_switch.set_setting(
        db_session, mode="pilot", pilot_users=[str(test_user.id)]
    )
    other = await create_user(db_session, email="o@test.dev", name="O")
    from app.models.work_follow_up import WorkFollowUp

    db_session.add(
        WorkFollowUp(
            user_id=other.id,
            job_key="theirs|x|2020",
            answers={"supervisor": "Not mine"},
        )
    )
    await db_session.commit()
    await client.put(
        "/v1/autofill/work-follow-ups",
        json={
            "job_key": "kelso labs|analyst|2021",
            "answers": {"reason_leaving": "Moved"},
        },
    )
    full = (await client.get("/v1/autofill/bundle")).json()
    assert full["work"]["mode"] == "on"
    assert full["work"]["follow_ups"] == [
        {"job_key": "kelso labs|analyst|2021", "answers": {"reason_leaving": "Moved"}}
    ]
    # Said on the cheap "nothing changed" reply too, so a new answer reaches
    # Job Catcher at its next check.
    same = (await client.get(f"/v1/autofill/bundle?version={full['version']}")).json()
    assert same["changed"] is False
    assert same["work"] == full["work"]


async def test_admin_reads_and_changes_the_switch(
    admin_client: AsyncClient, db_session
):
    got = (await admin_client.get("/v1/admin/work-experience")).json()
    assert got == {"setting": {"mode": "on", "pilot_users": []}}  # spec 088
    user = await create_user(db_session, email="p@test.dev", name="P")
    put = await admin_client.put(
        "/v1/admin/work-experience",
        json={"mode": "pilot", "pilot_users": [str(user.id)]},
    )
    assert put.status_code == 200
    assert put.json()["setting"] == {"mode": "pilot", "pilot_users": [str(user.id)]}
    # An id that is nobody: refused, nothing changed.
    bad = await admin_client.put(
        "/v1/admin/work-experience",
        json={"pilot_users": ["00000000-0000-4000-8000-000000000000"]},
    )
    assert bad.status_code == 422
    assert (
        await admin_client.put("/v1/admin/work-experience", json={"mode": "loud"})
    ).status_code == 422


async def test_only_an_admin_may_change_it(client: AsyncClient):
    assert (await client.get("/v1/admin/work-experience")).status_code == 403
    assert (
        await client.put("/v1/admin/work-experience", json={"mode": "on"})
    ).status_code == 403
