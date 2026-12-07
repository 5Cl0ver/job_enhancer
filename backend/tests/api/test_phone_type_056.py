"""The profile's phone type (spec 056 D2): mobile, home or work; empty is
mobile. Saved, returned, sent to Job Catcher; anything else refused. The
migration round-trips (a SQLite temp file and offline Postgres SQL, never a
real database). Invented data only."""

import sqlite3

import pytest
from httpx import AsyncClient

from tests.test_migration_email_sync import _alembic, _ok

URL = "/v1/users/me/application-profile"
PREV, HEAD = "c2d3e4f5a6b7", "f7a1c3e5b9d2"


@pytest.mark.asyncio
async def test_phone_type_saved_returned_and_sent_to_job_catcher(client: AsyncClient):
    got = (await client.get(URL)).json()
    assert got["phone_type"] is None  # not set: Job Catcher treats it as mobile

    r = await client.put(URL, json={"phone": "(555) 010-0199", "phone_type": "Work"})
    assert r.status_code == 200, r.text
    assert r.json()["phone_type"] == "work"
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["profile"]["phone_type"] == "work"

    # Another field's save keeps it; blank goes back to mobile (none).
    await client.put(URL, json={"city": "Maplewood"})
    assert (await client.get(URL)).json()["phone_type"] == "work"
    await client.put(URL, json={"phone_type": " "})
    assert (await client.get(URL)).json()["phone_type"] is None


@pytest.mark.asyncio
async def test_unknown_phone_type_refused(client: AsyncClient):
    r = await client.put(URL, json={"phone_type": "pager"})
    assert r.status_code == 422


def test_migration_round_trip(tmp_path):
    db = tmp_path / "local.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "CREATE TABLE application_profiles (id VARCHAR(32) PRIMARY KEY);"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(application_profiles)")}
    assert "phone_type" in cols
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(application_profiles)")}
    assert "phone_type" not in cols
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ALTER TABLE application_profiles ADD COLUMN phone_type VARCHAR(10)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "ALTER TABLE application_profiles DROP COLUMN phone_type" in down
