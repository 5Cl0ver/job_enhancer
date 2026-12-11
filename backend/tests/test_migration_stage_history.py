"""Migration e070a1b2c3d4 (Where it's been; spec 070 A).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "d066a1b2c3d4", "e070a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
USER, JOB, STAGE = "a" * 32, "b" * 32, "c" * 32


def test_round_trip(tmp_path):
    db = tmp_path / "history.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE saved_jobs (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE pipeline_stages (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        f"INSERT INTO users VALUES ('{USER}');"
        f"INSERT INTO saved_jobs VALUES ('{JOB}');"
        f"INSERT INTO pipeline_stages VALUES ('{STAGE}');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(stage_changes)")}
    assert cols == {
        "id",
        "user_id",
        "saved_job_id",
        "from_stage_id",
        "to_stage_id",
        "from_name",
        "to_name",
        "source",
        "detail",
        "at",
    }
    indexes = {r[1] for r in con.execute("PRAGMA index_list(stage_changes)")}
    assert "ix_stage_changes_job_at" in indexes
    assert [
        r[2] for r in con.execute("PRAGMA index_info(ix_stage_changes_job_at)")
    ] == ["saved_job_id", "at"]
    con.execute(
        "INSERT INTO stage_changes (id, user_id, saved_job_id, from_stage_id,"
        " to_stage_id, from_name, to_name, source, detail, at)"
        " VALUES (?, ?, ?, NULL, ?, 'Interested', 'Applied', 'you', NULL,"
        " '2026-12-08 21:14:00')",
        ("d" * 32, USER, JOB, STAGE),
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "stage_changes" not in tables
    assert con.execute("SELECT count(*) FROM saved_jobs").fetchone() == (1,)
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))  # and it upgrades again


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "CREATE TABLE stage_changes" in up
    assert "ALTER TABLE stage_changes ENABLE ROW LEVEL SECURITY" in up
    assert "REFERENCES saved_jobs (id) ON DELETE CASCADE" in up
    assert "REFERENCES pipeline_stages (id) ON DELETE SET NULL" in up
    assert "at TIMESTAMP WITH TIME ZONE NOT NULL" in up
    assert (
        "CREATE INDEX ix_stage_changes_job_at ON stage_changes (saved_job_id, at)" in up
    )
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP INDEX ix_stage_changes_job_at" in down
    assert "DROP TABLE stage_changes" in down
