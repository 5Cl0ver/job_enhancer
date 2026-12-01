"""Migration d6e7f8a9b0c2 (Smart boost; spec 049 I).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "d5f6a7b8c9e1", "d6e7f8a9b0c2"


def test_round_trip(tmp_path):
    db = tmp_path / "boost.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO users VALUES ('" + "a" * 32 + "', 'pat@example.com');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert con.execute(
        "SELECT smart_boost, smart_boost_consented_at FROM users"
    ).fetchone() == (0, None)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "ai_cache" in tables
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    cols = {r[1] for r in con.execute("PRAGMA table_info(users)")}
    rows = con.execute("SELECT email FROM users").fetchall()
    con.close()
    assert "ai_cache" not in tables
    assert not {"smart_boost", "smart_boost_consented_at"} & cols
    assert rows == [("pat@example.com",)]


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN smart_boost BOOLEAN DEFAULT false NOT NULL" in up
    assert "CREATE TABLE ai_cache" in up
    assert "ALTER TABLE ai_cache ENABLE ROW LEVEL SECURITY" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE ai_cache" in down
    assert "DROP COLUMN smart_boost" in down
