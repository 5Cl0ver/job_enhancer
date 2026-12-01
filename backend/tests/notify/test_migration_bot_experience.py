"""Migration c5e7a9b1d3f6 (job bots experience + morning summary, 046 E).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

import pytest

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "b3d5e7f9a1c4", "c5e7a9b1d3f6"
USER = "a" * 32

_OLD = f"""
CREATE TABLE users (id CHAR(32) PRIMARY KEY);
CREATE TABLE bots (id CHAR(32) PRIMARY KEY, name VARCHAR(80) NOT NULL);
CREATE TABLE scout_findings (id CHAR(32) PRIMARY KEY, fit_score SMALLINT NOT NULL);
CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);
INSERT INTO alembic_version VALUES ('{PREV}');
INSERT INTO users VALUES ('{USER}');
INSERT INTO bots VALUES ('{"b" * 32}', 'IT near home');
INSERT INTO scout_findings VALUES ('{"c" * 32}', 7);
"""


def _cols(con, table):
    return {r[1] for r in con.execute(f"PRAGMA table_info({table})")}


def test_round_trip(tmp_path):
    db = tmp_path / "e.db"
    con = sqlite3.connect(db)
    con.executescript(_OLD)
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert "rules" in _cols(con, "bots")
    assert "skip_reason" in _cols(con, "scout_findings")
    assert con.execute("SELECT rules FROM bots").fetchone() == (None,)
    con.execute("INSERT INTO notify_prefs (user_id) VALUES (?)", (USER,))
    row = con.execute(
        "SELECT digest_time, tz, push_on, email_on FROM notify_prefs"
    ).fetchone()
    assert row == ("08:00", "UTC", 0, 0)
    add = (
        "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)"
        " VALUES (?, ?, 'https://push.example.com/1', 'k', 'a')"
    )
    con.execute(add, ("d" * 32, USER))
    with pytest.raises(sqlite3.IntegrityError):  # one row per device
        con.execute(add, ("e" * 32, USER))
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert not {"notify_prefs", "push_subscriptions"} & tables
    assert "rules" not in _cols(con, "bots")
    assert "skip_reason" not in _cols(con, "scout_findings")
    assert con.execute("SELECT count(*) FROM scout_findings").fetchone() == (1,)
    con.close()


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for table in ("notify_prefs", "push_subscriptions"):
        assert f"CREATE TABLE {table}" in up
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in up
    assert "ADD COLUMN rules JSON" in up
    assert "ADD COLUMN skip_reason VARCHAR(20)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE push_subscriptions" in down
    assert "DROP COLUMN skip_reason" in down
