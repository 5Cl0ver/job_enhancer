"""Migration e070b1c2d3e4 (is the posting still open, spec 070 B): offline
Postgres SQL, never a real database (see tests/test_migration_email_sync.py)."""

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "d066a1b2c3d4", "e070b1c2d3e4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "ALTER TABLE saved_jobs ADD COLUMN posting_status VARCHAR(10)" in up
    assert (
        "ALTER TABLE saved_jobs ADD COLUMN posting_checked_at TIMESTAMP WITH TIME ZONE"
        in up
    )
    assert "ALTER TABLE saved_jobs ADD COLUMN posting_closed_reason VARCHAR(300)" in up
    # Additive: nothing rewritten or dropped.
    assert "DROP COLUMN" not in up and "UPDATE saved_jobs" not in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    for col in ("posting_status", "posting_checked_at", "posting_closed_reason"):
        assert f"DROP COLUMN {col}" in down
