"""Migration d066a1b2c3d4 (Undo brings an email update back): offline Postgres
SQL, never a real database (see tests/test_migration_email_sync.py)."""

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "c060t1r2u3t4", "d066a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE detected_events ADD COLUMN before_move JSON" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP COLUMN before_move" in down
