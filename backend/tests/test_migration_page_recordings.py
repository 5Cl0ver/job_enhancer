"""Migration b1c2d3e4f5a6 (saved test pages; spec 053).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "a0e1f2a3b4c5", "b1c2d3e4f5a6"


def test_round_trip(tmp_path):
    db = tmp_path / "rec.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(page_recordings)")}
    assert {"id", "user_id", "place", "size", "raw_size", "data", "replaced"} <= cols
    con.execute(
        "INSERT INTO page_recordings (id, size, raw_size, data) "
        "VALUES ('" + "a" * 32 + "', 3, 9, x'1f8b00')"
    )
    assert con.execute("SELECT place, boxes FROM page_recordings").fetchone() == ("", 0)
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    con.close()
    assert "page_recordings" not in tables


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE page_recordings" in up
    assert "data BYTEA NOT NULL" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE page_recordings" in down
