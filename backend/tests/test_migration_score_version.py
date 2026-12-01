"""Migration f8a9b0c1d2e4 (the score's version on bot results; spec 050 C).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "e7f8a9b0c1d3", "f8a9b0c1d2e4"


def test_round_trip(tmp_path):
    db = tmp_path / "version.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE scout_findings (id CHAR(32) PRIMARY KEY, fit_score INTEGER);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO scout_findings VALUES ('" + "a" * 32 + "', 7);"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert con.execute(
        "SELECT fit_score, score_version FROM scout_findings"
    ).fetchone() == (7, None)
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(scout_findings)")}
    rows = con.execute("SELECT fit_score FROM scout_findings").fetchall()
    con.close()
    assert "score_version" not in cols
    assert rows == [(7,)]


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN score_version SMALLINT" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN score_version" in down
