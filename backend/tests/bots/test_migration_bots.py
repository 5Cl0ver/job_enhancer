"""Migration a2c3d4e5f6b8 (job bots, spec 046 B).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

import pytest

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "f1b2c3d4e5f7", "a2c3d4e5f6b8"
USER, TRACK, RUN = "a" * 32, "b" * 32, "c" * 32

_OLD = f"""
CREATE TABLE users (id CHAR(32) PRIMARY KEY);
CREATE TABLE resume_tracks (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL REFERENCES users (id),
    name VARCHAR(60) NOT NULL
);
CREATE TABLE scout_runs (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL REFERENCES users (id),
    status VARCHAR(10) NOT NULL,
    stats JSON
);
CREATE TABLE scout_findings (
    id CHAR(32) PRIMARY KEY,
    run_id CHAR(32) NOT NULL REFERENCES scout_runs (id),
    fit_score SMALLINT NOT NULL
);
CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);
INSERT INTO alembic_version VALUES ('{PREV}');
INSERT INTO users VALUES ('{USER}');
INSERT INTO resume_tracks VALUES ('{TRACK}', '{USER}', 'IT Support');
INSERT INTO scout_runs VALUES ('{RUN}', '{USER}', 'done', NULL);
INSERT INTO scout_findings VALUES ('{"d" * 32}', '{RUN}', 7);
"""


def _cols(con, table):
    return {r[1] for r in con.execute(f"PRAGMA table_info({table})")}


def test_round_trip(tmp_path):
    db = tmp_path / "bots.db"
    con = sqlite3.connect(db)
    con.executescript(_OLD)
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert {
        "bots",
        "scout_drops",
        "site_health",
        "company_feeds",
        "bot_work_orders",
    } <= tables
    # Every Scout run so far is Claude's.
    assert con.execute("SELECT driver, bot_id FROM scout_runs").fetchone() == (
        "claude",
        None,
    )
    assert {"score_parts", "flags"} <= _cols(con, "scout_findings")
    assert "level_words" in _cols(con, "resume_tracks")
    con.execute(
        "INSERT INTO bots (id, user_id, name, resume_track_id, titles, sources,"
        " limits, schedule) VALUES (?, ?, 'Bot', ?, '[]', '{}', '{}', '{}')",
        ("e" * 32, USER, TRACK),
    )
    row = con.execute(
        "SELECT radius_unit, remote, posted_within_days, paused FROM bots"
    ).fetchone()
    assert row == ("mi", "any", 7, 0)
    con.execute(
        "INSERT INTO site_health (id, user_id, site) VALUES (?, ?, 'indeed')",
        ("f" * 32, USER),
    )
    with pytest.raises(sqlite3.IntegrityError):  # one row per user and site
        con.execute(
            "INSERT INTO site_health (id, user_id, site) VALUES (?, ?, 'indeed')",
            ("1" * 32, USER),
        )
    con.execute(
        "INSERT INTO company_feeds (id, user_id, company, ats, board, found_from)"
        " VALUES (?, ?, 'Brambleworks', 'lever', 'brambleworks', 'user')",
        ("2" * 32, USER),
    )
    with pytest.raises(sqlite3.IntegrityError):  # one row per board
        con.execute(
            "INSERT INTO company_feeds (id, user_id, company, ats, board, found_from)"
            " VALUES (?, ?, 'Again', 'lever', 'brambleworks', 'user')",
            ("3" * 32, USER),
        )
    con.execute(
        "INSERT INTO scout_drops (id, run_id, user_id, source, stage, reason)"
        " VALUES (?, ?, ?, 'greenhouse', 'row', 'too_senior')",
        ("4" * 32, RUN, USER),
    )
    row = con.execute("SELECT title, company FROM scout_drops").fetchone()
    assert row == ("", "")
    # One running run per bot; a finished one doesn't count.
    bot_run = (
        "INSERT INTO scout_runs (id, user_id, status, driver, bot_id)"
        " VALUES (?, ?, ?, 'bot', ?)"
    )
    con.execute(bot_run, ("5" * 32, USER, "running", "e" * 32))
    con.execute(bot_run, ("6" * 32, USER, "done", "e" * 32))
    with pytest.raises(sqlite3.IntegrityError):
        con.execute(bot_run, ("7" * 32, USER, "running", "e" * 32))
    con.execute(
        "INSERT INTO bot_work_orders (id, run_id, user_id, site, search_url,"
        " limits, counts) VALUES (?, ?, ?, 'indeed', 'https://www.indeed.com/jobs',"
        " '{}', '{}')",
        ("8" * 32, "5" * 32, USER),
    )
    assert con.execute("SELECT status, title FROM bot_work_orders").fetchone() == (
        "queued",
        "",
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert (
        not {"bots", "scout_drops", "site_health", "company_feeds", "bot_work_orders"}
        & tables
    )
    assert not {"driver", "bot_id"} & _cols(con, "scout_runs")
    assert not {"score_parts", "flags"} & _cols(con, "scout_findings")
    assert "level_words" not in _cols(con, "resume_tracks")
    assert con.execute("SELECT count(*) FROM scout_findings").fetchone() == (1,)
    con.close()


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for table in (
        "bots",
        "scout_drops",
        "site_health",
        "company_feeds",
        "bot_work_orders",
    ):
        assert f"CREATE TABLE {table}" in up
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in up
    assert "ADD COLUMN driver VARCHAR(10) DEFAULT 'claude' NOT NULL" in up
    assert "ADD COLUMN bot_id UUID" in up
    assert "FOREIGN KEY(bot_id) REFERENCES bots (id) ON DELETE SET NULL" in up
    assert "ADD COLUMN score_parts JSON" in up
    assert "ADD COLUMN level_words JSON" in up
    assert "uq_site_health_user_site" in up and "uq_company_feed_board" in up
    assert (
        "CREATE UNIQUE INDEX uq_scout_runs_one_bot_run ON scout_runs (bot_id) "
        "WHERE driver = 'bot' AND status = 'running'"
    ) in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE bots" in down
    assert "DROP COLUMN driver" in down


def test_one_head():
    out = _ok(_alembic(None, "heads", url="postgresql+asyncpg://x@offline.invalid/x"))
    # Exactly one head (a later migration may sit on top of this one).
    assert out.stdout.count("(head)") == 1
