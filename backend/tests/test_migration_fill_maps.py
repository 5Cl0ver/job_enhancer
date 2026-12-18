"""Migration k087f6a1b2c3 (AI page maps, spec 087 PR 6): a SQLite temp file
at the older shape and offline Postgres SQL, never a real database (see
tests/test_migration_email_sync.py). Additive only: one new table."""

import re
import sqlite3

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "k087d4a5b6c7", "k087f6a1b2c3"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def _old_db(tmp_path):
    db = tmp_path / "fill_maps.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);INSERT INTO users VALUES ('u1');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert {
        "id",
        "user_id",
        "scope",
        "fingerprint",
        "key",
        "widget",
        "label",
        "confirmed",
        "rejected",
        "promoted",
        "agree",
        "fails",
        "expires_at",
        "created_at",
        "updated_at",
    } == set(_cols(con, "fill_maps"))
    assert con.execute("SELECT id FROM users").fetchall() == [("u1",)]
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {
        r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    assert "fill_maps" not in tables
    assert con.execute("SELECT id FROM users").fetchall() == [("u1",)]
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "CREATE TABLE fill_maps" in up
    assert "REFERENCES users (id) ON DELETE CASCADE" in up
    assert "WHERE user_id IS NULL" in up and "WHERE user_id IS NOT NULL" in up
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    for s in (s.strip() for s in " ".join(lines).split(";")):
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert "ALTER COLUMN" not in s and "DROP COLUMN" not in s, s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP TABLE fill_maps" in down


def test_one_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    script = ScriptDirectory.from_config(Config("alembic.ini"))
    # Exactly one head; a later migration (088's l088a1b2c3d4) sits on top.
    assert len(script.get_heads()) == 1
    assert HEAD in {r.revision for r in script.walk_revisions()}
