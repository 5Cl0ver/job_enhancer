"""Migration a0e1f2a3b4c5 (a posting's facts, read once; spec 053).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "f8a9b0c1d2e4", "a0e1f2a3b4c5"

HYBRID_TEXT = "About the role\nSchedule Type: Hybrid (3 days per week in-office).\n"
PAY_TEXT = "About the role\nPay range: $70,000 - $85,000 per year.\n"


def _db(tmp_path):
    db = tmp_path / "facts.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE job_listings (id CHAR(32) PRIMARY KEY, title VARCHAR(500),"
        " location VARCHAR(255), description TEXT, is_remote BOOLEAN,"
        " salary_min INTEGER, salary_max INTEGER, salary_period VARCHAR(20),"
        " currency VARCHAR(10));"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
    )
    rows = [
        # The title's end run into the city, a remote flag on a hybrid job.
        (
            "a" * 32,
            "Technology Analyst",
            "Technology Analyst Fernwick, QX",
            HYBRID_TEXT,
            1,
            None,
            None,
            None,
            "USD",
        ),
        # A site's number that the posting's own words correct.
        (
            "b" * 32,
            "Field Technician",
            "Dunmore, QX",
            PAY_TEXT,
            0,
            50000,
            60000,
            "yearly",
            "USD",
        ),
        # Nothing to change.
        ("c" * 32, "Analyst", "Dunmore, QX", None, 0, None, None, None, "USD"),
    ]
    con.executemany("INSERT INTO job_listings VALUES (?,?,?,?,?,?,?,?,?)", rows)
    con.commit()
    con.close()
    return db


def test_upgrade_reads_every_listing_and_round_trips(tmp_path):
    db = _db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    got = {
        r[0][0]: r[1:]
        for r in con.execute(
            "SELECT id, location, is_remote, workplace, salary_min, salary_max,"
            " salary_source FROM job_listings"
        )
    }
    con.close()
    assert got["a"] == ("Fernwick, QX", 0, "hybrid", None, None, None)
    assert got["b"] == ("Dunmore, QX", 0, "unknown", 70000, 85000, "posting")
    assert got["c"] == ("Dunmore, QX", 0, "unknown", None, None, None)

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(job_listings)")}
    count = con.execute("SELECT COUNT(*) FROM job_listings").fetchone()[0]
    con.close()
    assert not {"workplace", "salary_source"} & cols
    assert count == 3
    _ok(_alembic(db, "upgrade", HEAD))


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN workplace VARCHAR(10)" in up
    assert "ADD COLUMN salary_source VARCHAR(20)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN salary_source" in down
    assert "DROP COLUMN workplace" in down
