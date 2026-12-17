"""Migration i085c1a2b3c4 (spec 085 part C, answers kept per past job): a
SQLite temp file at the older shape (only the tables it points at) and
offline Postgres SQL, never a real database (see
tests/test_migration_email_sync.py). Additive only: one new table."""

import re
import sqlite3
import uuid

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "h084a1b2c3d4", "i085c1a2b3c4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
TABLE = "work_follow_ups"
USER = uuid.uuid4().hex


def _old_db(tmp_path):
    db = tmp_path / "work_follow_ups.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        f"INSERT INTO users VALUES ('{USER}', 'a@b.c');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _cols(con, TABLE) == {
        "id",
        "user_id",
        "job_key",
        "job_label",
        "answers",
        "updated_at",
    }
    fks = list(con.execute(f"PRAGMA foreign_key_list({TABLE})"))
    assert [(f[2], f[3], f[4], f[6]) for f in fks] == [
        ("users", "user_id", "id", "CASCADE")
    ]
    con.execute("PRAGMA foreign_keys = ON")
    con.execute(
        f"INSERT INTO {TABLE} (id, user_id, job_key, job_label, answers) VALUES (?, ?, 'a|b|2020', 'B at A', '{{}}')",
        [uuid.uuid4().hex, USER],
    )
    # updated_at fills itself; one row per job per user.
    assert con.execute(f"SELECT updated_at FROM {TABLE}").fetchone()[0]
    try:
        con.execute(
            f"INSERT INTO {TABLE} (id, user_id, job_key, job_label, answers) VALUES (?, ?, 'a|b|2020', '', '{{}}')",
            [uuid.uuid4().hex, USER],
        )
        raise AssertionError("a second row for the same job was allowed")
    except sqlite3.IntegrityError:
        pass
    # The rows go with the account.
    con.execute("DELETE FROM users WHERE id = ?", [USER])
    assert con.execute(f"SELECT count(*) FROM {TABLE}").fetchone() == (0,)
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert TABLE not in {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert _cols(con, "users") == {"id", "email"}
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert f"CREATE TABLE {TABLE}" in up
    assert f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY" in up
    assert "ON DELETE CASCADE" in up
    # Additive: nothing old is dropped, altered or emptied (alembic's own
    # version row is the only UPDATE).
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    for s in (s.strip() for s in " ".join(lines).split(";")):
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert not re.match(r"ALTER TABLE (?!work_follow_ups)", s), s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert f"DROP TABLE {TABLE}" in down
    assert not re.search(r"^DELETE|^UPDATE (?!alembic_version)", down, re.M)
