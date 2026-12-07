"""Saved test pages (spec 053): anyone signed in can send one (gzip, capped,
rate-limited); only the owner can list, download and delete them. Invented
pages and people throughout."""

import gzip
import json

import pytest
from sqlalchemy import select

from app.api.v1 import recordings as rec_api
from app.models.page_recording import PageRecording
from app.services import page_recordings as svc


@pytest.fixture(autouse=True)
def _fresh():
    rec_api._limiter.reset()
    yield
    rec_api._limiter.reset()


def _page(**over) -> dict:
    body = {
        "kind": "job_catcher_recording",
        "version": "0.58.1",
        "url": "https://boards.example.com/acme/jobs/123?token=abc#top",
        "replaced": 7,
        "frames": [
            {
                "frameId": 0,
                "html": "<form><input name='first_name' value='[FIRST_NAME]'></form>",
                "boxes": [{"label": "First name", "kind": "text"}],
            },
            {"frameId": 3, "html": "<p>inner</p>", "boxes": []},
        ],
    }
    body.update(over)
    return body


def _gz(body) -> bytes:
    return gzip.compress(json.dumps(body).encode())


def _post(client, data: bytes, mime: str = "application/gzip"):
    return client.post("/v1/recordings", content=data, headers={"Content-Type": mime})


@pytest.mark.asyncio
async def test_a_signed_in_user_saves_a_page(client, db_session, test_user):
    r = await _post(client, _gz(_page()))
    assert r.status_code == 201, r.text
    assert set(r.json()) == {"id"}
    [rec] = (await db_session.scalars(select(PageRecording))).all()
    assert rec.user_id == test_user.id
    # Site and path only: never the query or fragment.
    assert rec.place == "boards.example.com/acme/jobs/123"
    assert (rec.frames, rec.boxes, rec.replaced) == (2, 1, 7)
    assert rec.job_catcher == "0.58.1"
    assert rec.size == len(_gz(_page())) and rec.raw_size > rec.size // 2


@pytest.mark.asyncio
async def test_only_gzip_is_taken(client):
    r = await _post(client, json.dumps(_page()).encode(), "application/json")
    assert r.status_code == 415
    r = await _post(client, b"not gzip at all")
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_not_a_recording_is_refused(client):
    assert (await _post(client, _gz({"kind": "other"}))).status_code == 422
    assert (await _post(client, _gz(_page(frames=[])))).status_code == 422
    assert (await _post(client, _gz(_page(frames=[{"html": 3}])))).status_code == 422
    assert (await _post(client, gzip.compress(b"\xff\xfe{"))).status_code == 422


@pytest.mark.asyncio
async def test_too_big_is_refused(client, monkeypatch):
    monkeypatch.setattr(svc, "MAX_BYTES", 200)
    big = _gz(_page(frames=[{"html": "x" * 5000 + str(list(range(500)))}]))
    assert len(big) > 200
    assert (await _post(client, big)).status_code == 413


@pytest.mark.asyncio
async def test_a_page_that_unpacks_too_big_is_refused(client, monkeypatch):
    monkeypatch.setattr(svc, "RAW_MAX_BYTES", 1000)
    # Small when packed, big when unpacked: refused part-way.
    bomb = _gz(_page(frames=[{"html": "a" * 50_000}]))
    assert len(bomb) < 1000
    assert (await _post(client, bomb)).status_code == 413


@pytest.mark.asyncio
async def test_ten_in_a_burst(client):
    # Ten at once at most (the hour's 60 are in tests/test_job_saves_055.py).
    for _ in range(10):
        assert (await _post(client, _gz(_page()))).status_code == 201
    assert (await _post(client, _gz(_page()))).status_code == 429


@pytest.mark.asyncio
async def test_one_person_keeps_at_most_the_cap(client, monkeypatch):
    monkeypatch.setattr(svc, "PER_USER_MAX", 2)
    assert (await _post(client, _gz(_page()))).status_code == 201
    assert (await _post(client, _gz(_page()))).status_code == 201
    r = await _post(client, _gz(_page()))
    assert r.status_code == 429 and "enough" in r.json()["detail"]


@pytest.mark.asyncio
async def test_signed_out_cannot_save(anon_client):
    assert (await _post(anon_client, _gz(_page()))).status_code == 401


@pytest.mark.asyncio
async def test_nobody_but_the_owner_reads_them(client, db_session):
    await _post(client, _gz(_page()))
    [rec] = (await db_session.scalars(select(PageRecording))).all()
    assert (await client.get("/v1/admin/recordings")).status_code == 403
    assert (await client.get(f"/v1/admin/recordings/{rec.id}/file")).status_code == 403
    assert (await client.delete(f"/v1/admin/recordings/{rec.id}")).status_code == 403


@pytest.mark.asyncio
async def test_the_owner_lists_downloads_and_deletes(admin_client, db_session):
    sent = _gz(_page())
    assert (await _post(admin_client, sent)).status_code == 201
    listing = (await admin_client.get("/v1/admin/recordings")).json()
    assert listing["total"] == 1
    [row] = listing["items"]
    assert row["place"] == "boards.example.com/acme/jobs/123"
    assert row["boxes"] == 1 and row["replaced"] == 7 and row["frames"] == 2
    assert row["file_name"].startswith("boards.example.com-")
    assert row["file_name"].endswith(".json.gz")

    got = await admin_client.get(f"/v1/admin/recordings/{row['id']}/file")
    assert got.status_code == 200
    assert got.headers["content-type"] == "application/gzip"
    assert "no-store" in got.headers["cache-control"]
    assert row["file_name"] in got.headers["content-disposition"]
    assert got.content == sent
    assert json.loads(gzip.decompress(got.content))["kind"] == "job_catcher_recording"

    assert (
        await admin_client.delete(f"/v1/admin/recordings/{row['id']}")
    ).status_code == 204
    assert (await admin_client.get("/v1/admin/recordings")).json()["total"] == 0
    assert (
        await admin_client.delete(f"/v1/admin/recordings/{row['id']}")
    ).status_code == 404
    gone = await admin_client.get(f"/v1/admin/recordings/{row['id']}/file")
    assert gone.status_code == 404


def test_place_of():
    assert (
        svc.place_of("https://www.jobs.example.org/a/b?x=1#y") == "jobs.example.org/a/b"
    )
    assert svc.place_of("chrome://extensions") == ""
    assert svc.place_of(None) == ""
