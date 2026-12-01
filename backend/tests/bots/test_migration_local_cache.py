"""Migration b3d4e5f6a7c9 (job bots' Local companies cache, spec 046 D).

A SQLite temp file stamped at the previous revision, plus offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py).
"""

import sqlite3

import pytest

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "b3d5e7f9a1c4", "b3d4e5f6a7c9"


def test_round_trip(tmp_path):
    db = tmp_path / "local.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    con.execute(
        "INSERT INTO bot_local_cache (id, kind, key, data) VALUES (?, 'map', ?, '{}')",
        ("a" * 32, "30.10,-97.20|24|tech"),
    )
    assert con.execute("SELECT fetched_at FROM bot_local_cache").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError):  # one row per kind and key
        con.execute(
            "INSERT INTO bot_local_cache (id, kind, key, data)"
            " VALUES (?, 'map', ?, '{}')",
            ("b" * 32, "30.10,-97.20|24|tech"),
        )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "bot_local_cache" not in tables
    con.close()


def test_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE bot_local_cache" in up
    assert "uq_bot_local_cache_kind_key" in up
    assert "ALTER TABLE bot_local_cache ENABLE ROW LEVEL SECURITY" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE bot_local_cache" in down
