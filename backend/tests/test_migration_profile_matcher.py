"""Migration h084a1b2c3d4 (profile matcher, spec 084, data-model 1.1 and 1.2,
FR-021): a SQLite temp file at the older shape (only the tables it points
at) and offline Postgres SQL, never a real database (see
tests/test_migration_email_sync.py). Additive only: no old row changes."""

import re
import sqlite3
import uuid

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "g083a1b2c3d4", "h084a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
TABLE = "profile_matcher_shadow"
USER = uuid.uuid4().hex


def _old_db(tmp_path):
    db = tmp_path / "profile_matcher.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        "CREATE TABLE fill_records (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE fill_box_outcomes (id CHAR(32) PRIMARY KEY,"
        " fill_record_id CHAR(32) NOT NULL REFERENCES fill_records (id)"
        " ON DELETE CASCADE, position INTEGER NOT NULL, meaning VARCHAR(40)"
        " NOT NULL, widget VARCHAR(16) NOT NULL, source VARCHAR(16) NOT NULL,"
        " outcome VARCHAR(24) NOT NULL, reason_code VARCHAR(32),"
        " method VARCHAR(16), driver VARCHAR(24));"
        "CREATE INDEX ix_fill_box_outcomes_record ON fill_box_outcomes"
        " (fill_record_id, position);"
        f"INSERT INTO users VALUES ('{USER}', 'a@b.c');"
        "INSERT INTO fill_records VALUES ('r1');"
        "INSERT INTO fill_box_outcomes VALUES ('b1', 'r1', 0, 'phone', 'text',"
        " 'profile', 'verified', NULL, 'set', NULL);"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def _old_box(con):
    return con.execute(
        "SELECT id, fill_record_id, position, meaning, widget, source, outcome,"
        " reason_code, method, driver FROM fill_box_outcomes"
    ).fetchall()


_KEPT = [("b1", "r1", 0, "phone", "text", "profile", "verified", None, "set", None)]


def _indexes(con, table):
    return {r[1] for r in con.execute(f"PRAGMA index_list({table})")}


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _cols(con, TABLE) == {
        "id",
        "user_id",
        "system",
        "host",
        "extension_version",
        "boxes",
        "boxes_seen",
        "boxes_agree",
        "created_at",
    }
    assert {
        "ix_profile_matcher_shadow_user_id",
        "ix_profile_matcher_shadow_created_at",
    } <= _indexes(con, TABLE)
    fks = list(con.execute(f"PRAGMA foreign_key_list({TABLE})"))
    assert [(f[2], f[3], f[4], f[6]) for f in fks] == [
        ("users", "user_id", "id", "CASCADE")
    ]
    assert {"field_key", "match_layer"} <= _cols(con, "fill_box_outcomes")
    # The old box is untouched, and reads null in the two new columns.
    assert _old_box(con) == _KEPT
    assert con.execute(
        "SELECT field_key, match_layer FROM fill_box_outcomes"
    ).fetchall() == [(None, None)]
    assert "ix_fill_box_outcomes_record" in _indexes(con, "fill_box_outcomes")

    # A report goes with its account.
    con.execute("PRAGMA foreign_keys = ON")
    con.execute(
        f"INSERT INTO {TABLE} (id, user_id, system, host, extension_version,"
        " boxes, boxes_seen, boxes_agree) VALUES (?, ?, 'lever',"
        " 'jobs.lever.co', '0.83.0', '[]', 0, 0)",
        [uuid.uuid4().hex, USER],
    )
    # created_at fills itself.
    assert con.execute(f"SELECT created_at FROM {TABLE}").fetchone()[0]
    con.execute("DELETE FROM users WHERE id = ?", [USER])
    assert con.execute(f"SELECT count(*) FROM {TABLE}").fetchone() == (0,)
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert TABLE not in tables
    assert not {"field_key", "match_layer"} & _cols(con, "fill_box_outcomes")
    assert _old_box(con) == _KEPT
    assert "ix_fill_box_outcomes_record" in _indexes(con, "fill_box_outcomes")
    con.close()

    # And up again (the rollback drill, quickstart section 4).
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert _cols(con, TABLE)
    assert _old_box(con) == _KEPT
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert f"CREATE TABLE {TABLE}" in up
    assert f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY" in up
    assert "ON DELETE CASCADE" in up
    assert "boxes JSON NOT NULL" in up
    assert "ix_profile_matcher_shadow_user_id" in up
    assert "ix_profile_matcher_shadow_created_at" in up
    assert "ALTER TABLE fill_box_outcomes ADD COLUMN field_key VARCHAR(80)" in up
    assert "ALTER TABLE fill_box_outcomes ADD COLUMN match_layer VARCHAR(20)" in up
    # Additive: nothing old is dropped, altered or emptied (alembic's own
    # version row is the only UPDATE).
    lines = [ln for ln in up.splitlines() if not ln.startswith("--")]
    statements = [s.strip() for s in " ".join(lines).split(";")]
    assert any(s.startswith("CREATE TABLE") for s in statements)
    for s in statements:
        if s.startswith("UPDATE alembic_version"):
            continue
        assert not re.match(r"(DROP|DELETE|UPDATE|TRUNCATE)\b", s), s
        assert "ALTER COLUMN" not in s and "DROP COLUMN" not in s, s
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert f"DROP TABLE {TABLE}" in down
    assert "ALTER TABLE fill_box_outcomes DROP COLUMN match_layer" in down
    assert "ALTER TABLE fill_box_outcomes DROP COLUMN field_key" in down
    assert not re.search(r"^DELETE|^UPDATE (?!alembic_version)", down, re.M)
