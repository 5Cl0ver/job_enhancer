"""Migration e070c1d2e3f4 (screenshots on Report a problem, spec 070 C):
offline Postgres SQL, never a real database (see
tests/test_migration_email_sync.py)."""

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "d066a1b2c3d4", "e070c1d2e3f4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE bug_report_shots ADD COLUMN reporter_id UUID" in up
    assert "ix_bug_report_shots_reporter_id" in up
    assert "REFERENCES users (id) ON DELETE CASCADE" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DROP COLUMN reporter_id" in down
