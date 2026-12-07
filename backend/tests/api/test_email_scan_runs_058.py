"""Email checks the server finishes by itself (spec 058 E1).

Through the real sync engine against the fake IMAP server (invented mail
only): a check is a server-side run that saves every small step, so a killed
server loses one step and the next one carries on (nothing lost, nothing
doubled), a graceful stop pauses it, a dropped connection reconnects within
the run, and the database allows one active run per account. The migration
round-trips on a SQLite temp file and as offline Postgres SQL — never a real
database.
"""

import asyncio
import sqlite3
from datetime import UTC, datetime, timedelta

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.models.detected_event import DetectedEvent
from app.models.email_account import EmailAccount
from app.models.email_scan_run import EmailScanRun
from app.services import email_sync
from tests.api.test_email import scan_now
from tests.fake_imap import FakeFolder, FakeIMAP, make_raw
from tests.test_migration_email_sync import _alembic, _ok

N = 12  # emails in the fake inbox; 3 per step -> at least 4 steps
PREV, HEAD = "f7a1c3e5b9d2", "e058a1b2c3d4"


def _server() -> FakeIMAP:
    inbox = FakeFolder("INBOX", flags=(), uidvalidity=5)
    now = datetime.now(UTC)
    for i in range(N):
        inbox.add(
            make_raw(
                f"Thank you for applying to Brambleworks (#{i})",
                body="Thank you for applying for the Data Analyst role at "
                "Brambleworks. We have received your application.",
                message_id=f"apply{i}@brambleworks.example",
            ),
            now - timedelta(days=N - i),
            email_id=f"E{i}",
        )
    return FakeIMAP([inbox])


@pytest.fixture
def mailbox(monkeypatch, email_runs):
    monkeypatch.setattr(settings, "mail_enc_key", Fernet.generate_key().decode())
    monkeypatch.setattr(email_runs, "STEP_BODIES", 3)
    monkeypatch.setattr(email_runs, "STEP_JUNK_SHARE", 0)
    server = _server()
    monkeypatch.setattr(email_sync, "_connect", lambda host, port: server)
    return server


def _wrap_sync(monkeypatch, on_call):
    """Call ``on_call(n)`` before the n-th step's sync (1-based)."""
    real = email_sync.sync_mailbox
    calls = {"n": 0}

    async def wrapped(*args, **kwargs):
        calls["n"] += 1
        on_call(calls["n"])
        return await real(*args, **kwargs)

    monkeypatch.setattr(email_sync, "sync_mailbox", wrapped)
    return calls


async def _connect(client):
    r = await client.post(
        "/v1/email/connect",
        json={"email_address": "me@yahoo.com", "app_password": "pw"},
    )
    assert r.status_code == 201


async def _rows(email_runs):
    async with email_runs.sessions()() as db:
        return (
            await db.execute(
                select(
                    func.count(DetectedEvent.id),
                    func.count(func.distinct(DetectedEvent.logical_key)),
                )
            )
        ).one()


async def _run(email_runs) -> EmailScanRun:
    async with email_runs.sessions()() as db:
        (run,) = list(await db.scalars(select(EmailScanRun)))
        return run


@pytest.mark.asyncio
async def test_the_server_runs_the_check_in_small_saved_steps(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    rechecks = []
    real = email_sync.sync_mailbox

    async def watched(*args, **kwargs):
        rechecks.append(args[5].recheck_days)
        return await real(*args, **kwargs)

    monkeypatch.setattr(email_sync, "sync_mailbox", watched)
    r = await client.post("/v1/email/scan")
    # Started and answered at once; the page only asks how it's going.
    assert r.status_code == 202 and r.json()["state"] == "running"
    # The page is closed now: no more requests until the run is over.
    await email_runs.wait_all()

    run = await _run(email_runs)
    assert run.state == "done" and run.passes >= N // 3
    assert run.read_count >= N and run.found == 0  # confirmations, no saved job
    assert tuple(await _rows(email_runs)) == (N, N)
    # The last couple of days are read again once, in the last step only.
    assert rechecks[-1] == email_sync.RECHECK_DAYS and set(rechecks[:-1]) == {0}
    async with email_runs.sessions()() as db:
        assert set(await db.scalars(select(DetectedEvent.scan_run_id))) == {run.id}
        account = await db.scalar(select(EmailAccount))
        assert account.last_scan_at is not None and account.status == "connected"


@pytest.mark.asyncio
async def test_a_killed_server_loses_one_step_and_the_next_carries_on(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)

    def kill_on_third(n):
        if n == 3:
            raise asyncio.CancelledError  # the process dies mid-step

    _wrap_sync(monkeypatch, kill_on_third)
    assert (await client.post("/v1/email/scan")).status_code == 202
    await email_runs.wait_all()

    # Two steps were saved; the third was lost with the server.
    run = await _run(email_runs)
    assert (run.state, run.passes) == ("running", 2)
    assert tuple(await _rows(email_runs)) == (6, 6)
    latest = (await client.get("/v1/email/scan-runs/latest")).json()
    assert latest["paused"] is False  # heartbeat still fresh

    # The heartbeat goes quiet: the page says it's paused.
    async with email_runs.sessions()() as db:
        await db.execute(
            update(EmailScanRun).values(
                heartbeat_at=datetime.now(UTC) - timedelta(minutes=5)
            )
        )
        await db.commit()
    assert (await client.get("/v1/email/scan-runs/latest")).json()["paused"] is True

    # The next server picks it up from its saved cursors.
    _wrap_sync(monkeypatch, lambda n: None)
    assert await email_runs.resume_stale() == 1
    await email_runs.wait_all()
    run = await _run(email_runs)
    assert run.state == "done" and run.passes > 2
    assert tuple(await _rows(email_runs)) == (N, N)  # nothing lost or doubled
    # Already picked up: a second look finds nothing to take.
    assert await email_runs.resume_stale() == 0


@pytest.mark.asyncio
async def test_a_graceful_stop_pauses_and_the_next_server_carries_on(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)

    def stop_on_second(n):
        if n == 2:
            email_runs._STOP.set()  # SIGTERM arrives during step 2

    _wrap_sync(monkeypatch, stop_on_second)
    assert (await client.post("/v1/email/scan")).status_code == 202
    await email_runs.wait_all()

    latest = (await client.get("/v1/email/scan-runs/latest")).json()
    assert (latest["state"], latest["stop_reason"]) == ("queued", "restarting")
    assert latest["paused"] is True
    saved = (await _rows(email_runs))[0]
    assert 0 < saved < N
    # The page pressing again meanwhile gets the same run, not a second one.
    again = await client.post("/v1/email/scan")
    assert again.status_code == 202 and again.json()["id"] == latest["id"]

    email_runs.begin()  # the new server starts
    assert await email_runs.resume_stale() == 1
    await email_runs.wait_all()
    run = await _run(email_runs)
    assert (run.state, run.stop_reason) == ("done", None)
    assert tuple(await _rows(email_runs)) == (N, N)


@pytest.mark.asyncio
async def test_a_dropped_connection_reconnects_within_the_run(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)

    def drop_on_second(n):
        if n == 2:
            raise email_sync.SyncInterrupted(email_sync.CONNECTION_LOST, "connect")

    _wrap_sync(monkeypatch, drop_on_second)
    run = await scan_now(client)
    assert (run["state"], run["stop_reason"]) == ("done", None)
    assert tuple(await _rows(email_runs)) == (N, N)
    async with email_runs.sessions()() as db:
        account = await db.scalar(select(EmailAccount))
        # One drop is not a reason to make the account wait.
        assert account.sync_backoff_level == 0 and account.sync_backoff_until is None


@pytest.mark.asyncio
async def test_no_database_session_is_open_while_the_mail_server_answers(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    maker = email_runs.sessions()
    open_now = {"n": 0}

    class Counting:
        def __call__(self):
            session = maker()

            class _Ctx:
                async def __aenter__(self_):
                    open_now["n"] += 1
                    return await session.__aenter__()

                async def __aexit__(self_, *exc):
                    open_now["n"] -= 1
                    return await session.__aexit__(*exc)

            return _Ctx()

    monkeypatch.setattr(email_runs, "sessions", lambda: Counting())
    seen = []
    _wrap_sync(monkeypatch, lambda n: seen.append(open_now["n"]))
    assert (await client.post("/v1/email/scan")).status_code == 202
    await email_runs.wait_all()
    assert seen and set(seen) == {0}
    assert (await _run(email_runs)).state == "done"


@pytest.mark.asyncio
async def test_a_server_whose_claim_was_taken_stops_and_saves_nothing(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    sessions = email_runs.sessions()

    calls = []
    real = email_sync.sync_mailbox

    async def taken_during_second_read(*args, **kwargs):
        calls.append(1)
        result = await real(*args, **kwargs)
        if len(calls) == 2:  # a new server claims the run meanwhile
            async with sessions() as db:
                await db.execute(update(EmailScanRun).values(claim_token="b" * 32))
                await db.commit()
        return result

    monkeypatch.setattr(email_sync, "sync_mailbox", taken_during_second_read)
    assert (await client.post("/v1/email/scan")).status_code == 202
    await email_runs.wait_all()

    run = await _run(email_runs)
    # The old server stopped: its second read was not saved, no third read.
    assert len(calls) == 2
    assert (run.state, run.passes, run.claim_token) == ("running", 1, "b" * 32)
    assert (await _rows(email_runs))[0] == 3


@pytest.mark.asyncio
async def test_a_look_back_that_keeps_dropping_leaves_the_inbox_alone(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    real = email_sync.sync_mailbox

    async def drops(*args, **kwargs):
        raise email_sync.SyncInterrupted(email_sync.CONNECTION_LOST, "connect")

    monkeypatch.setattr(email_sync, "sync_mailbox", drops)
    run = await scan_now(client, kind="look_back", days=30)
    assert (run["state"], run["stop_reason"]) == ("stopped", "connection_lost")
    async with email_runs.sessions()() as db:
        account = await db.scalar(select(EmailAccount))
        assert account.status == "connected" and account.last_error is None
        assert account.sync_backoff_level == 0 and account.sync_backoff_until is None

    # "Check email" still works.
    monkeypatch.setattr(email_sync, "sync_mailbox", real)
    assert (await scan_now(client))["state"] == "done"


@pytest.mark.asyncio
async def test_the_database_allows_one_active_run_per_account(
    client, db_session, test_user, mailbox
):
    await _connect(client)
    account = await db_session.scalar(select(EmailAccount))
    db_session.add(
        EmailScanRun(user_id=test_user.id, account_id=account.id, state="done")
    )
    db_session.add(
        EmailScanRun(user_id=test_user.id, account_id=account.id, state="running")
    )
    await db_session.commit()
    db_session.add(
        EmailScanRun(user_id=test_user.id, account_id=account.id, state="queued")
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()


@pytest.mark.asyncio
async def test_new_sorting_rules_look_further_back_once(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    # A new inbox is read with today's rules: no look back.
    await scan_now(client)
    async with email_runs.sessions()() as db:
        kinds = list(await db.scalars(select(EmailScanRun.kind)))
        assert kinds == ["scan"]
        # An inbox last read with older rules (as after an app update) …
        await db.execute(update(EmailAccount).values(rules_version=None))
        await db.commit()

    await scan_now(client)
    async with email_runs.sessions()() as db:
        runs = list(
            await db.scalars(select(EmailScanRun).order_by(EmailScanRun.started_at))
        )
        account = await db.scalar(select(EmailAccount))
    # … gets one look back by itself, which moves no card.
    assert [(r.kind, r.state) for r in runs] == [
        ("scan", "done"),
        ("scan", "done"),
        ("look_back", "done"),
    ]
    assert runs[-1].window_days == 30 and runs[-1].moved == 0
    assert account.rules_version == email_runs.RULES_VERSION
    await scan_now(client)
    async with email_runs.sessions()() as db:
        assert await db.scalar(select(func.count(EmailScanRun.id))) == 4


@pytest.mark.asyncio
async def test_a_check_that_gets_nowhere_stops_instead_of_spinning(
    client, mailbox, email_runs, monkeypatch
):
    await _connect(client)
    calls = []

    async def stuck(*args, **kwargs):
        calls.append(1)
        cursor = email_sync.FolderCursor("INBOX", "inbox", 5, 10, 1, 1)
        report = email_sync.FolderReport("inbox", status="carried_over")
        report.carried_over = 7  # mail left, but nothing read and no cursor moved
        return email_sync.SyncResult(cursors={"INBOX": cursor}, reports=[report])

    monkeypatch.setattr(email_sync, "sync_mailbox", stuck)
    run = await scan_now(client)
    assert (run["state"], run["stop_reason"]) == ("stopped", "too_long")
    # The first step moved the cursor (progress); then IDLE_PASSES idle steps.
    assert len(calls) == email_runs.IDLE_PASSES + 1


def test_paused_means_restarting_or_a_quiet_heartbeat():
    from app.services.email_scan_runs import is_paused

    now = datetime.now(UTC)
    fresh = EmailScanRun(state="running", heartbeat_at=now)
    quiet = EmailScanRun(state="running", heartbeat_at=now - timedelta(minutes=3))
    queued = EmailScanRun(state="queued", stop_reason="restarting")
    done = EmailScanRun(state="done", heartbeat_at=now - timedelta(hours=1))
    assert [is_paused(r, now) for r in (fresh, quiet, queued, done)] == [
        False,
        True,
        True,
        False,
    ]


def test_migration_round_trip(tmp_path):
    db = tmp_path / "local.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "CREATE TABLE users (id VARCHAR(32) PRIMARY KEY);"
        "CREATE TABLE email_accounts (id VARCHAR(32) PRIMARY KEY);"
        "CREATE TABLE detected_events (id VARCHAR(32) PRIMARY KEY);"
        "INSERT INTO detected_events VALUES ('a1');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(detected_events)")}
    assert "scan_run_id" in cols
    assert con.execute("SELECT id FROM detected_events").fetchall() == [("a1",)]
    acct = {r[1] for r in con.execute("PRAGMA table_info(email_accounts)")}
    assert "rules_version" in acct
    index_sql = con.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'uq_email_scan_runs_one_active'"
    ).fetchone()[0]
    assert "UNIQUE" in index_sql and "WHERE state IN ('queued', 'running')" in index_sql
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(detected_events)")}
    assert "scan_run_id" not in cols
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "email_scan_runs" not in tables
    assert con.execute("SELECT id FROM detected_events").fetchall() == [("a1",)]
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE email_scan_runs" in up
    assert (
        "CREATE UNIQUE INDEX uq_email_scan_runs_one_active ON email_scan_runs "
        "(account_id) WHERE state IN ('queued', 'running')"
    ) in up
    assert "ALTER TABLE detected_events ADD COLUMN scan_run_id UUID" in up
    assert "ON DELETE SET NULL" in up
    assert "ALTER TABLE email_accounts ADD COLUMN rules_version INTEGER" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE email_scan_runs" in down
    assert "ALTER TABLE detected_events DROP COLUMN scan_run_id" in down
