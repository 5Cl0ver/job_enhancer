"""Migration a0e1f2a3b4c5 (a posting's facts, read once; spec 053).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "f8a9b0c1d2e4", "a0e1f2a3b4c5"

HYBRID_TEXT = "About the role\nSchedule Type: Hybrid (3 days per week in-office).\n"
PAY_TEXT = "About the role\nPay range: $70,000 - $85,000 per year.\n"
EARLY_TEXT = (
    "KEY RESPONSIBILITI\nESInstall gear\nwork chang\nesFeature\nPROFI\nLEStrong\n"
)
VAGUE_TEXT = "You will run a hybrid environment of on-prem and cloud servers.\n"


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
        # Pay the posting's own words state; text with the early-break fault.
        (
            "d" * 32,
            "Field Technician",
            "Dunmore, QX",
            EARLY_TEXT + PAY_TEXT,
            0,
            70000,
            85000,
            "yearly",
            "USD",
        ),
        # A remote job whose text only mentions a hybrid environment.
        (
            "e" * 32,
            "Systems Engineer",
            "Remote - US",
            VAGUE_TEXT,
            1,
            None,
            None,
            None,
            "GBP",
        ),
    ]
    con.executemany("INSERT INTO job_listings VALUES (?,?,?,?,?,?,?,?,?)", rows)
    con.commit()
    con.close()
    return db


COLS = "id, title, location, description, is_remote, salary_min, salary_max, salary_period, currency"


def test_upgrade_fills_the_two_columns_and_touches_nothing_else(tmp_path):
    db = _db(tmp_path)
    con = sqlite3.connect(db)
    before = con.execute(f"SELECT {COLS} FROM job_listings ORDER BY id").fetchall()
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    after = con.execute(f"SELECT {COLS} FROM job_listings ORDER BY id").fetchall()
    got = dict(
        (r[0][0], r[1:])
        for r in con.execute("SELECT id, workplace, salary_source FROM job_listings")
    )
    con.close()
    # Every place, text, pay, currency and remote flag exactly as it was.
    assert after == before
    assert got["a"] == ("hybrid", None)
    # The text states other amounts: the stored pay is the site's number.
    assert got["b"] == ("unknown", "listing")
    assert got["c"] == ("unknown", None)
    assert got["d"] == ("unknown", "posting")
    assert got["e"] == ("remote", None)


def test_round_trip(tmp_path):
    db = _db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(job_listings)")}
    count = con.execute("SELECT COUNT(*) FROM job_listings").fetchone()[0]
    con.close()
    assert not {"workplace", "salary_source"} & cols
    assert count == 5
    _ok(_alembic(db, "upgrade", HEAD))


def test_the_migration_reads_like_the_app_does_today():
    """The frozen copy in the migration agrees with the app's own rules on
    the cases above (they may drift later; the migration must not)."""
    import importlib.util
    from pathlib import Path

    from app.services.workplace import workplace

    path = (
        Path(__file__).parents[1] / "alembic" / "versions" / "a0e1f2a3b4c5_job_facts.py"
    )
    spec = importlib.util.spec_from_file_location("job_facts_migration", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    cases = [
        ("Technology Analyst", "Fernwick, QX", HYBRID_TEXT, True),
        ("Systems Engineer", "Remote - US", VAGUE_TEXT, True),
        (
            "Field Technician",
            "Fernwick, QX",
            "This role is not on-site; it is fully remote.",
            False,
        ),
        (
            "Field Technician",
            "Fernwick, QX",
            "While we are not fully remote, we flex.",
            True,
        ),
        ("Field Technician", "Fernwick, QX", "#LI-Onsite", True),
    ]
    for title, location, text, flag in cases:
        assert mod.read_workplace(title, location, text, flag) == workplace(
            title, location, text, flag
        )


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN workplace VARCHAR(10)" in up
    assert "ADD COLUMN salary_source VARCHAR(20)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN salary_source" in down
    assert "DROP COLUMN workplace" in down
