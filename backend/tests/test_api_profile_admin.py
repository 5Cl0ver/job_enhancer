"""The owner's import and switch routes (spec 083, T014)."""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.custom_answer import CustomAnswer
from app.profile import migrate, switch
from app.profile.models import ProfileImportRun
from app.services.users import create_user


@pytest.fixture
def sessions(engine, monkeypatch):
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(migrate, "sessions", lambda: maker)
    return maker


ROUTES = [
    ("POST", "/v1/admin/profile-import", {"mode": "dry_run"}),
    ("GET", "/v1/admin/profile-import/00000000-0000-4000-8000-000000000083", None),
    ("PUT", "/v1/admin/profile-store", {"mode": "on"}),
]


@pytest.mark.parametrize(("method", "url", "body"), ROUTES)
async def test_owner_only(client, method, url, body):
    r = await client.request(method, url, json=body)
    assert r.status_code == 403


async def test_switch(admin_client, db_session):
    r = await admin_client.put("/v1/admin/profile-store", json={"mode": "shadow"})
    assert r.status_code == 200 and r.json() == {"mode": "shadow"}
    assert await switch.mode(db_session) == "shadow"
    r = await admin_client.put("/v1/admin/profile-store", json={"mode": "maybe"})
    assert r.status_code == 422


async def test_one_user_runs_now(admin_client, db_session, test_user):
    db_session.add(
        CustomAnswer(
            user_id=test_user.id,
            question_key="@how_heard",
            question_text="How did you hear?",
            answer="LinkedIn",
        )
    )
    await db_session.commit()
    r = await admin_client.post(
        "/v1/admin/profile-import",
        json={"mode": "dry_run", "user_id": str(test_user.id)},
    )
    assert r.status_code == 200
    (run_id,) = r.json()["run_ids"]
    got = (await admin_client.get(f"/v1/admin/profile-import/{run_id}")).json()
    assert got["mode"] == "dry_run" and got["user_id"] == str(test_user.id)
    assert (
        got["counts"]["moved"] == 1 and got["report"][0]["to_field"] == "app.how_heard"
    )
    assert "LinkedIn" not in str(got)
    assert (
        await admin_client.get(f"/v1/admin/profile-import/{uuid.uuid4()}")
    ).status_code == 404


async def test_everyone_runs_in_the_background(
    admin_client, db_session, test_user, sessions
):
    await create_user(db_session, email="b@test.dev", name="B")
    await db_session.commit()
    r = await admin_client.post("/v1/admin/profile-import", json={"mode": "dry_run"})
    assert r.status_code == 200
    ids = r.json()["run_ids"]
    async with sessions() as s:
        runs = (await s.scalars(select(ProfileImportRun))).all()
    # One row per user (the admin, the test user and B).
    assert len(ids) == 3 and {x.id for x in runs} == {uuid.UUID(i) for i in ids}
    assert all(x.finished_at for x in runs)
