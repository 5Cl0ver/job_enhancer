"""Migration f1b2c3d4e5f7 (Apply for me; spec 045).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

import pytest

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "f0a1b2c3d4e6", "f1b2c3d4e5f7"
USER, RUN, JOB = "a" * 32, "b" * 32, "c" * 32


def test_round_trip(tmp_path):
    db = tmp_path / "apply_for_me.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        "CREATE TABLE saved_jobs (id CHAR(32) PRIMARY KEY, user_id CHAR(32));"
        "CREATE TABLE apply_runs (id CHAR(32) PRIMARY KEY, user_id CHAR(32),"
        " status VARCHAR(20));"
        "CREATE UNIQUE INDEX uq_apply_runs_one_open ON apply_runs (user_id)"
        " WHERE status IN ('waiting', 'reading', 'questions', 'writing',"
        " 'resume_review', 'filling', 'needs_you', 'review', 'submitting');"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        f"INSERT INTO users VALUES ('{USER}', 'alex@example.com');"
        f"INSERT INTO saved_jobs VALUES ('{JOB}', '{USER}');"
        f"INSERT INTO apply_runs VALUES ('{RUN}', '{USER}', 'sent');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    # Every run so far was Claude's.
    assert con.execute("SELECT driver, drive FROM apply_runs").fetchone() == (
        "claude",
        None,
    )
    assert con.execute("SELECT applied_receipt FROM saved_jobs").fetchone() == (None,)
    con.execute(
        "INSERT INTO apply_runs (id, user_id, status, driver) VALUES"
        f" ('{'d' * 32}', '{USER}', 'final_check', 'app')"
    )
    con.commit()
    # A second open run (any open status, the new ones too) is refused.
    for status in ("prepare", "filling"):
        with pytest.raises(sqlite3.IntegrityError):
            con.execute(
                "INSERT INTO apply_runs (id, user_id, status, driver) VALUES"
                f" ('{'e' * 32}', '{USER}', '{status}', 'app')"
            )
    # Other users: an app run filling, a Claude run filling.
    con.execute(
        "INSERT INTO apply_runs (id, user_id, status, driver) VALUES"
        f" ('{'f' * 32}', '{'1' * 32}', 'filling', 'app'),"
        f" ('{'0' * 32}', '{'2' * 32}', 'filling', 'claude')"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    rows = dict(con.execute("SELECT id, status FROM apply_runs").fetchall())
    # Every open app run stops; Claude's runs are left as they were.
    assert rows == {
        RUN: "sent",
        "d" * 32: "stopped",
        "f" * 32: "stopped",
        "0" * 32: "filling",
    }
    cols = {r[1] for r in con.execute("PRAGMA table_info(apply_runs)")}
    assert "driver" not in cols and "drive" not in cols
    cols = {r[1] for r in con.execute("PRAGMA table_info(saved_jobs)")}
    assert "applied_receipt" not in cols
    con.close()


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN driver VARCHAR(10) DEFAULT 'claude' NOT NULL" in up
    assert "ADD COLUMN applied_receipt JSON" in up
    assert "'prepare', 'final_check'" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "WHERE driver = 'app' AND status IN ('waiting'" in down
    assert "DROP COLUMN driver" in down
    assert "DROP COLUMN applied_receipt" in down
