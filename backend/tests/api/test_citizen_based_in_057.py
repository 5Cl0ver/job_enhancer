"""Citizenship and where the user lives (spec 057 J2): two Yes / No /
unanswered profile facts, saved, returned and sent to Job Catcher. The
migration round-trips (a SQLite temp file and offline Postgres SQL, never a
real database). Invented data only."""

import sqlite3

import pytest
from httpx import AsyncClient

from tests.test_migration_email_sync import _alembic, _ok

URL = "/v1/users/me/application-profile"
PREV, HEAD = "e058a1b2c3d4", "a9c2e4f6b8d1"


@pytest.mark.asyncio
async def test_citizen_and_based_in_saved_returned_and_sent_to_job_catcher(
    client: AsyncClient,
):
    got = (await client.get(URL)).json()
    assert got["citizen"] is None and got["based_in_country"] is None

    r = await client.put(URL, json={"citizen": True, "based_in_country": False})
    assert r.status_code == 200, r.text
    assert r.json()["citizen"] is True and r.json()["based_in_country"] is False
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["profile"]["citizen"] is True
    assert bundle["profile"]["based_in_country"] is False

    # Another field's save keeps them; null clears one (unanswered).
    await client.put(URL, json={"city": "Maplewood"})
    assert (await client.get(URL)).json()["citizen"] is True
    await client.put(URL, json={"citizen": None})
    assert (await client.get(URL)).json()["citizen"] is None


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
    assert {"citizen", "based_in_country"} <= cols
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(application_profiles)")}
    assert not {"citizen", "based_in_country"} & cols
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ALTER TABLE application_profiles ADD COLUMN citizen BOOLEAN" in up
    assert "ALTER TABLE application_profiles ADD COLUMN based_in_country BOOLEAN" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "ALTER TABLE application_profiles DROP COLUMN citizen" in down
    assert "ALTER TABLE application_profiles DROP COLUMN based_in_country" in down
