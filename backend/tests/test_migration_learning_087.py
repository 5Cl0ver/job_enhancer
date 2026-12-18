"""Migration k087d4a5b6c7 (answer anywhere, learning, spec 087 PR 4, T401):
a SQLite temp file at the older shape and offline Postgres SQL, never a
real database (see tests/test_migration_email_sync.py). Additive only: five
columns on ``profile_meaning_pairs`` with defaults, two new tables; no old
row changes. One alembic head."""

import re
import sqlite3

from alembic.config import Config
from alembic.script import ScriptDirectory

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "j086a1b2c3d4", "k087d4a5b6c7"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
NEW_PAIR_COLS = {"confirmations", "confirm_sites", "soft", "card_only", "from_ai"}


def _old_db(tmp_path):
    db = tmp_path / "learning.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE profile_meaning_pairs (id CHAR(32) PRIMARY KEY,"
        " user_id CHAR(32) NOT NULL, cleaned_question VARCHAR(255) NOT NULL,"
        " question VARCHAR(500) NOT NULL DEFAULT '', field_key VARCHAR(80) NOT NULL,"
        " verdict VARCHAR(10) NOT NULL, by VARCHAR(4) NOT NULL,"
        " created_at DATETIME, updated_at DATETIME);"
        "INSERT INTO users VALUES ('u1');"
        "INSERT INTO profile_meaning_pairs VALUES ('p1', 'u1', 'will relocate',"
        " 'Willing to relocate?', 'custom.abc', 'same', 'you', NULL, NULL);"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_one_head():
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    heads = script.get_heads()
    # Exactly one head (a later migration may sit on top of this one).
    assert len(heads) == 1
    assert HEAD in {r.revision for r in script.walk_revisions()}


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _cols(con, "profile_meaning_pairs") >= NEW_PAIR_COLS
    assert {"id", "cleaned_a", "cleaned_b", "users", "rejects"} <= _cols(
        con, "shared_meaning_pairs"
    )
    # A shared pair holds no user id and no value.
    assert not {"user_id", "value", "answer"} & _cols(con, "shared_meaning_pairs")
    assert {"id", "pair_id", "user_id", "verdict"} <= _cols(
        con, "shared_meaning_pair_votes"
    )
    # The old row is untouched and reads the defaults.
    assert con.execute(
        "SELECT id, verdict, by, confirmations, soft, card_only, from_ai"
        " FROM profile_meaning_pairs"
    ).fetchall() == [("p1", "same", "you", 0, 0, 0, 0)]
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert not NEW_PAIR_COLS & _cols(con, "profile_meaning_pairs")
    tables = {
        r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    assert not {"shared_meaning_pairs", "shared_meaning_pair_votes"} & tables
    assert con.execute("SELECT id, verdict FROM profile_meaning_pairs").fetchall() == [
        ("p1", "same")
    ]
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    for col in NEW_PAIR_COLS:
        assert f"ALTER TABLE profile_meaning_pairs ADD COLUMN {col}" in up
    assert "CREATE TABLE shared_meaning_pairs" in up
    assert "CREATE TABLE shared_meaning_pair_votes" in up
    assert "ON DELETE CASCADE" in up
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    for s in (s.strip() for s in " ".join(lines).split(";")):
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert "ALTER COLUMN" not in s and "DROP COLUMN" not in s, s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP TABLE shared_meaning_pair_votes" in down
    assert "DROP TABLE shared_meaning_pairs" in down
