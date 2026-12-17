"""Migration i085d1a2b3c4 (shared know-how consent and echo, spec 085-D): a
SQLite temp file at the older shape (only the tables it touches) and offline
Postgres SQL, never a real database (see tests/test_migration_email_sync.py).
Additive only: two nullable columns, no old row changes."""

import re
import sqlite3

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "h084a1b2c3d4", "i085d1a2b3c4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def _old_db(tmp_path):
    db = tmp_path / "fill_sharing.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE fill_records (id CHAR(32) PRIMARY KEY, system VARCHAR(32));"
        "CREATE TABLE fill_box_outcomes (id CHAR(32) PRIMARY KEY,"
        " fill_record_id CHAR(32) NOT NULL REFERENCES fill_records (id)"
        " ON DELETE CASCADE, method VARCHAR(16));"
        "INSERT INTO fill_records VALUES ('r1', 'workday');"
        "INSERT INTO fill_box_outcomes VALUES ('b1', 'r1', 'typed');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert "shared" in _cols(con, "fill_records")
    assert "hinted" in _cols(con, "fill_box_outcomes")
    # Old rows are untouched and read null: never counted as shared.
    assert con.execute("SELECT id, system, shared FROM fill_records").fetchall() == [
        ("r1", "workday", None)
    ]
    assert con.execute(
        "SELECT id, method, hinted FROM fill_box_outcomes"
    ).fetchall() == [("b1", "typed", None)]
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert "shared" not in _cols(con, "fill_records")
    assert "hinted" not in _cols(con, "fill_box_outcomes")
    assert con.execute("SELECT id, system FROM fill_records").fetchall() == [
        ("r1", "workday")
    ]
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE fill_records ADD COLUMN shared BOOLEAN" in up
    assert "ALTER TABLE fill_box_outcomes ADD COLUMN hinted BOOLEAN" in up
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    for s in (s.strip() for s in " ".join(lines).split(";")):
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert "ALTER COLUMN" not in s and "DROP COLUMN" not in s, s
        assert "NOT NULL" not in s, s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "ALTER TABLE fill_box_outcomes DROP COLUMN hinted" in down
    assert "ALTER TABLE fill_records DROP COLUMN shared" in down
