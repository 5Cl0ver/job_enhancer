"""Migration e070f0a1b2c3 (Forward your job emails): a SQLite temp file at the
older shape (only the tables it touches) and offline Postgres SQL — never a
real database (see tests/test_migration_email_sync.py)."""

import sqlite3
import uuid

import pytest

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "d066a1b2c3d4", "e070f0a1b2c3"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"

_OLD = """
CREATE TABLE users (id CHAR(32) PRIMARY KEY);
CREATE TABLE email_accounts (id CHAR(32) PRIMARY KEY, user_id CHAR(32));
CREATE TABLE detected_events (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email_account_id CHAR(32) NOT NULL
        REFERENCES email_accounts(id) ON DELETE CASCADE,
    event_type VARCHAR(20) NOT NULL,
    message_uid VARCHAR(255) NOT NULL,
    logical_key VARCHAR(255),
    status VARCHAR(20) NOT NULL,
    CONSTRAINT uq_detected_event_logical UNIQUE (email_account_id, logical_key)
);
"""
USER, ACCT = uuid.uuid4().hex, uuid.uuid4().hex


@pytest.fixture
def old_db(tmp_path):
    db = tmp_path / "forward.db"
    con = sqlite3.connect(db)
    con.executescript(_OLD)
    con.execute("INSERT INTO users VALUES (?)", [USER])
    con.execute("INSERT INTO email_accounts VALUES (?, ?)", [ACCT, USER])
    con.execute(
        "INSERT INTO detected_events VALUES (?, ?, ?, 'rejected', '1', 'k1', 'pending')",
        [uuid.uuid4().hex, USER, ACCT],
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_upgrade_then_downgrade(old_db):
    _ok(_alembic(old_db, "upgrade", HEAD))
    con = sqlite3.connect(old_db)
    assert "email_forward_id" in _cols(con, "detected_events")
    fwd = uuid.uuid4().hex
    con.execute(
        "INSERT INTO email_forwards (id, user_id, token) VALUES (?, ?, 'abcde12345')",
        [fwd, USER],
    )
    # A forwarded update: no inbox.
    con.execute(
        "INSERT INTO detected_events (id, user_id, email_account_id, "
        "email_forward_id, event_type, message_uid, logical_key, status) "
        "VALUES (?, ?, NULL, ?, 'rejected', 'f1', 'fwd:1', 'pending')",
        [uuid.uuid4().hex, USER, fwd],
    )
    con.commit()
    with pytest.raises(sqlite3.IntegrityError):  # stored once per address
        con.execute(
            "INSERT INTO detected_events (id, user_id, email_account_id, "
            "email_forward_id, event_type, message_uid, logical_key, status) "
            "VALUES (?, ?, NULL, ?, 'rejected', 'f2', 'fwd:1', 'pending')",
            [uuid.uuid4().hex, USER, fwd],
        )
    con.close()

    _ok(_alembic(old_db, "downgrade", PREV))
    con = sqlite3.connect(old_db)
    assert "email_forward_id" not in _cols(con, "detected_events")
    # The inbox's update is kept; the forwarded one had nowhere to go.
    assert con.execute("SELECT count(*) FROM detected_events").fetchone() == (1,)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "email_forwards" not in tables
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    assert "CREATE TABLE email_forwards" in up
    assert "ALTER TABLE email_forwards ENABLE ROW LEVEL SECURITY" in up
    assert "ALTER COLUMN email_account_id DROP NOT NULL" in up
    assert "ADD COLUMN email_forward_id UUID" in up
    assert "uq_detected_event_forward" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    assert "DELETE FROM detected_events WHERE email_account_id IS NULL" in down
    assert "ALTER COLUMN email_account_id SET NOT NULL" in down
    assert "DROP TABLE email_forwards" in down
