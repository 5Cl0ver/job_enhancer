"""Migration j086a1b2c3d4 (answer once, spec 086 A): a SQLite temp file at
the older shape (only the tables it touches) and offline Postgres SQL, never
a real database (see tests/test_migration_email_sync.py). Additive only: one
nullable column and one new table, no old row changes."""

import re
import sqlite3

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "i085d1a2b3c4", "j086a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def _old_db(tmp_path):
    db = tmp_path / "answer_once.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE profile_wordings (id CHAR(32) PRIMARY KEY,"
        " user_id CHAR(32), cleaned VARCHAR(255) NOT NULL,"
        " original VARCHAR(500) NOT NULL, field_key VARCHAR(80) NOT NULL);"
        "INSERT INTO users VALUES ('u1');"
        "INSERT INTO profile_wordings VALUES"
        " ('w1', 'u1', 'will relocate', 'Willing to relocate?', 'custom.abc');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert "choices" in _cols(con, "profile_wordings")
    assert {
        "id",
        "user_id",
        "cleaned_question",
        "question",
        "field_key",
        "verdict",
        "by",
        "created_at",
        "updated_at",
    } <= set(_cols(con, "profile_meaning_pairs"))
    # The old row is untouched and reads null.
    assert con.execute(
        "SELECT id, cleaned, field_key, choices FROM profile_wordings"
    ).fetchall() == [("w1", "will relocate", "custom.abc", None)]
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert "choices" not in _cols(con, "profile_wordings")
    tables = {
        r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    assert "profile_meaning_pairs" not in tables
    assert con.execute("SELECT id, cleaned FROM profile_wordings").fetchall() == [
        ("w1", "will relocate")
    ]
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE profile_wordings ADD COLUMN choices JSON" in up
    assert "CREATE TABLE profile_meaning_pairs" in up
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    for s in (s.strip() for s in " ".join(lines).split(";")):
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert "ALTER COLUMN" not in s and "DROP COLUMN" not in s, s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP TABLE profile_meaning_pairs" in down
    assert "ALTER TABLE profile_wordings DROP COLUMN choices" in down
