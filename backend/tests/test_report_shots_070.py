"""Screenshots on Report a problem (spec 070 C): up to 3 pictures (PNG, JPEG
or WebP by their bytes, 5 MB each) on a report the user sent themselves;
only that user and the owner can open them; the owner sees them in Bugs &
ideas and Claude through read_bug_report. Invented people throughout."""

import struct
import uuid

import pytest
from sqlalchemy import select

from app.api.v1 import bugs as bugs_api
from app.main import app
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.bug_report import BugReportShot
from app.services import bug_reports as svc
from app.services.users import create_user

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200
WEBP = b"RIFF" + struct.pack("<I", 200) + b"WEBP" + b"\x00" * 200
GIF = b"GIF89a" + b"\x00" * 200


@pytest.fixture(autouse=True)
def _fresh():
    bugs_api._limiter.reset()
    svc._user_sent.clear()
    yield
    bugs_api._limiter.reset()
    svc._user_sent.clear()


def _as(user) -> None:
    """The test client now speaks for ``user``."""
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_user_or_pass] = lambda: user


async def _report(client, what="The Save button did nothing") -> str:
    r = await client.post("/v1/bugs/report", json={"what": what, "place": "/find"})
    assert r.status_code == 201, r.text
    assert r.json()["sent"] is True
    return r.json()["id"]


async def _shot(client, rid, data=PNG, mime="image/png"):
    return await client.post(
        f"/v1/bugs/report/{rid}/shots", content=data, headers={"Content-Type": mime}
    )


@pytest.mark.asyncio
async def test_up_to_three_pictures_on_your_own_report(client, db_session, test_user):
    rid = await _report(client)
    ids = []
    for data, mime in ((PNG, "image/png"), (JPEG, "image/jpeg"), (WEBP, "image/webp")):
        r = await _shot(client, rid, data, mime)
        assert r.status_code == 201, r.text
        assert r.json()["size"] == len(data)
        ids.append(r.json()["id"])
    assert (await _shot(client, rid)).status_code == 409
    shots = (await db_session.scalars(select(BugReportShot))).all()
    assert {str(s.id) for s in shots} == set(ids)
    assert all(s.reporter_id == test_user.id for s in shots)
    # The sender can open their own again; never cached.
    got = await client.get(f"/v1/bugs/shots/{ids[1]}")
    assert got.status_code == 200
    assert got.content == JPEG
    assert got.headers["content-type"] == "image/jpeg"
    assert got.headers["cache-control"] == "private, no-store"


@pytest.mark.asyncio
async def test_only_pictures_and_at_most_5_mb(client):
    rid = await _report(client)
    # Not a picture the server takes, by its type or by its bytes.
    assert (await _shot(client, rid, GIF, "image/gif")).status_code == 415
    assert (await _shot(client, rid, b"%PDF-1.4 x", "image/png")).status_code == 415
    assert (await _shot(client, rid, JPEG, "image/png")).status_code == 415
    # 5 MB is the most; a 2 MB phone screenshot goes.
    big = PNG + b"\x00" * (5 * 1024 * 1024)
    r = await _shot(client, rid, big)
    assert r.status_code == 413
    assert "5 MB" in r.json()["detail"]
    assert (await _shot(client, rid, PNG + b"\x00" * 2_000_000)).status_code == 201


@pytest.mark.asyncio
async def test_no_one_else_adds_to_or_reads_a_report(
    client, admin_client, db_session, test_user, admin_user
):
    other = await create_user(db_session, email="sam.other@test.dev", name="Sam Other")
    _as(test_user)
    rid = await _report(client)
    shot_id = (await _shot(client, rid)).json()["id"]

    _as(other)
    # Another person: not their report, not their picture (never "not yours").
    assert (await _shot(client, rid)).status_code == 404
    assert (await client.get(f"/v1/bugs/shots/{shot_id}")).status_code == 404
    # Nor through the owner's door.
    assert (await client.get(f"/v1/admin/bugs/shots/{shot_id}")).status_code == 403
    # A report the owner made isn't the user's either.
    own = await svc.create(db_session, {"title": "Owner's", "section": "app"})
    await db_session.commit()
    assert (await _shot(client, str(own.id))).status_code == 404
    assert (await _shot(client, str(uuid.uuid4()))).status_code == 404

    # The owner sees them in Bugs & ideas.
    _as(admin_user)
    detail = (await admin_client.get(f"/v1/admin/bugs/{rid}")).json()
    assert [s["id"] for s in detail["shots"]] == [shot_id]
    got = await admin_client.get(f"/v1/admin/bugs/shots/{shot_id}")
    assert got.status_code == 200 and got.content == PNG


@pytest.mark.asyncio
async def test_pictures_need_a_sign_in(anon_client, db_session):
    report = await svc.create(db_session, {"title": "x", "section": "app"})
    await db_session.commit()
    app.dependency_overrides.pop(get_current_user, None)
    app.dependency_overrides.pop(get_user_or_pass, None)
    assert (await _shot(anon_client, str(report.id))).status_code == 401
    assert (await anon_client.get(f"/v1/bugs/shots/{uuid.uuid4()}")).status_code == 401


def test_a_purged_account_takes_its_pictures():
    # Accounts are purged by deleting the user row (services/users.py): the
    # pictures go with it; the report itself never says who sent it.
    [fk] = BugReportShot.__table__.c.reporter_id.foreign_keys
    assert fk.column.table.name == "users"
    assert fk.ondelete == "CASCADE"


# --------------------------------------------------------------------------- #
# Claude reads them through the connector (owner only)
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_claude_reads_a_reports_screenshots(engine, monkeypatch):
    from app import mcp_server as mcp_mod
    from tests.test_bug_reports_claude import _owner

    maker = await _owner(engine, monkeypatch)
    async with maker() as s:
        sender = await create_user(s, email="riley.sender@test.dev", name="Riley")
        report = await svc.user_report(
            s,
            what="Upload did nothing",
            place="/welcome",
            section="app",
            context={},
            reporter=str(sender.id),
        )
        shot = await svc.add_shot(
            s,
            report.id,
            "image/png",
            PNG,
            reporter_id=sender.id,
            max_bytes=svc.USER_SHOT_MAX_BYTES,
        )
        await s.commit()
        rid, sid = report.id, shot.id

    out = await mcp_mod.read_bug_report(str(rid))
    assert out["screenshots"] == 1
    assert out["screenshot_ids"] == [str(sid)]
    picture = await mcp_mod.read_bug_screenshot(str(sid))
    content = picture.to_image_content()
    assert content.mimeType == "image/png"
    assert "read_bug_screenshot" in {t.name for t in await mcp_mod.mcp.list_tools()}
    with pytest.raises(ValueError, match="No such screenshot"):
        await mcp_mod.read_bug_screenshot(str(uuid.uuid4()))


@pytest.mark.asyncio
async def test_no_one_else_reads_a_screenshot_through_the_connector(
    engine, monkeypatch
):
    from app import mcp_server as mcp_mod
    from tests.test_mcp_server import _connected_user

    maker = await _connected_user(engine, monkeypatch, email="someone@test.dev")
    async with maker() as s:
        report = await svc.create(s, {"title": "x", "section": "app"})
        shot = await svc.add_shot(s, report.id, "image/png", PNG)
        await s.commit()
        sid = shot.id
    with pytest.raises(ValueError, match="Only the app's owner can use this."):
        await mcp_mod.read_bug_screenshot(str(sid))
