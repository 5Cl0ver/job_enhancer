"""Migration m090a1b2c3d4 (spec 090): profile_answers.needs_look grows from
20 to 32 characters. A SQLite temp file and offline Postgres SQL, never a
real database (see tests/test_migration_email_sync.py). Only the width
changes: no row, table or other column."""

import re
import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "l088a1b2c3d4", "m090a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def _old_db(tmp_path):
    db = tmp_path / "needs_look.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE profile_answers (id CHAR(32) PRIMARY KEY,"
        " field_key VARCHAR(80) NOT NULL, needs_look VARCHAR(20));"
        "INSERT INTO profile_answers VALUES ('a1', 'pay.expected', NULL);"
        "INSERT INTO profile_answers VALUES ('a2', 'id.first_name', 'import_clash');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def _width(con):
    sql = con.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'profile_answers'"
    ).fetchone()[0]
    return int(re.search(r"needs_look VARCHAR\((\d+)\)", sql).group(1))


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _width(con) == 32
    con.execute(
        "UPDATE profile_answers SET needs_look = 'unconfirmed_sensitive' WHERE id = 'a1'"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert _width(con) == 20
    assert con.execute(
        "SELECT id, field_key, needs_look FROM profile_answers ORDER BY id"
    ).fetchall() == [
        ("a1", "pay.expected", None),
        ("a2", "id.first_name", "import_clash"),
    ]
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    stmts = [s.strip() for s in " ".join(lines).split(";") if s.strip()]
    stmts = [
        s
        for s in stmts
        if not s.startswith(("UPDATE alembic_version", "BEGIN", "COMMIT"))
    ]
    assert stmts == [
        "ALTER TABLE profile_answers ALTER COLUMN needs_look TYPE VARCHAR(32)"
    ], stmts


def test_one_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    assert ScriptDirectory.from_config(Config("alembic.ini")).get_heads() == [
        "o093a1b2c3d4"
    ]  # 092, then 093, follow
