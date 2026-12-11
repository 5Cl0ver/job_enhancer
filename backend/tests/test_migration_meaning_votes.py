"""Migration e072d4a1b2c3 (shared meaning votes, 072 D4): a SQLite temp file
at the older shape (only the table it points at) and offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py)."""

import sqlite3
import uuid

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "e071a1b2c3d4", "e072d4a1b2c3"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def _old_db(tmp_path):
    db = tmp_path / "meaning_votes.db"
    con = sqlite3.connect(db)
    con.executescript("CREATE TABLE users (id CHAR(32) PRIMARY KEY);")
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _cols(con, "meaning_votes") >= {
        "user_id",
        "system",
        "label_sha",
        "options_sha",
        "kind",
        "meaning",
        "polarity",
        "created_at",
    }
    row = [uuid.uuid4().hex, uuid.uuid4().hex, "ashby", "a" * 64, "text", "city", 1]
    sql = (
        "INSERT INTO meaning_votes (id, user_id, system, label_sha, kind, meaning,"
        " polarity) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    con.execute(sql, row)
    con.commit()
    # One per person per question and meaning.
    try:
        con.execute(sql, [uuid.uuid4().hex, *row[1:]])
        raise AssertionError("a second vote was kept")
    except sqlite3.IntegrityError:
        pass
    con.close()
    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "meaning_votes" not in tables
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "CREATE TABLE meaning_votes" in up
    assert "ON DELETE CASCADE" in up
    assert "ALTER TABLE meaning_votes ENABLE ROW LEVEL SECURITY" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP TABLE meaning_votes" in down
