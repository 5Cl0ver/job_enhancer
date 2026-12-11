"""Migration f072d2a1b2c3 (widget drivers, 072 D2a): a SQLite temp file at the
older shape (only the table it touches) and offline Postgres SQL — never a
real database (see tests/test_migration_email_sync.py)."""

import sqlite3
import uuid

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "e071a1b2c3d4", "f072d2a1b2c3"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"

_OLD = """
CREATE TABLE fill_box_outcomes (
    id CHAR(32) PRIMARY KEY,
    fill_record_id CHAR(32) NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    meaning VARCHAR(40) NOT NULL,
    widget VARCHAR(16) NOT NULL,
    source VARCHAR(16) NOT NULL,
    outcome VARCHAR(24) NOT NULL,
    reason_code VARCHAR(32),
    method VARCHAR(16)
);
"""


def _old_db(tmp_path):
    db = tmp_path / "fill_driver.db"
    con = sqlite3.connect(db)
    con.executescript(_OLD)
    con.execute(
        "INSERT INTO fill_box_outcomes (id, fill_record_id, meaning, widget,"
        " source, outcome, method) VALUES (?, ?, 'state', 'combobox', 'profile',"
        " 'verified', 'set')",
        [uuid.uuid4().hex, uuid.uuid4().hex],
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert "driver" in _cols(con, "fill_box_outcomes")
    # A box kept before 0.72.0 names no driver.
    assert con.execute("SELECT driver FROM fill_box_outcomes").fetchone() == (None,)
    con.execute(
        "INSERT INTO fill_box_outcomes (id, fill_record_id, meaning, widget,"
        " source, outcome, driver) VALUES (?, ?, 'country', 'combobox',"
        " 'profile', 'verified', 'react_select')",
        [uuid.uuid4().hex, uuid.uuid4().hex],
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert "driver" not in _cols(con, "fill_box_outcomes")
    assert con.execute("SELECT count(*) FROM fill_box_outcomes").fetchone() == (2,)
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE fill_box_outcomes ADD COLUMN driver VARCHAR(24)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "ALTER TABLE fill_box_outcomes DROP COLUMN driver" in down
