"""Migration e7f8a9b0c1d3 (Smart boost's second look; spec 049 J).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "d7e9f1a3b5c8", "e7f8a9b0c1d3"


def test_round_trip(tmp_path):
    db = tmp_path / "look.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE scout_findings (id CHAR(32) PRIMARY KEY, fit_score INTEGER);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO scout_findings VALUES ('" + "a" * 32 + "', 8);"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert con.execute(
        "SELECT fit_score, ai_note, ai_nudge FROM scout_findings"
    ).fetchone() == (8, None, None)
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(scout_findings)")}
    rows = con.execute("SELECT fit_score FROM scout_findings").fetchall()
    con.close()
    assert not {"ai_note", "ai_nudge"} & cols
    assert rows == [(8,)]


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN ai_note VARCHAR(300)" in up
    assert "ADD COLUMN ai_nudge SMALLINT" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN ai_note" in down
