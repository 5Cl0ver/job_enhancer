"""Email updates as New and Done, grouped by check or by job (spec 058 E2).

Every person, company and email here is invented."""

import sqlite3
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.detected_event import DetectedEvent
from app.models.email_account import EmailAccount
from app.models.email_scan_run import EmailScanRun
from app.services.email_inbox import group_by_job, group_by_scan
from app.services.users import create_user
from tests.api.test_email import _create_saved_job
from tests.test_migration_email_sync import _alembic, _ok

NOW = datetime.now(tz=UTC)


@pytest.fixture
def enc_key(monkeypatch):
    from cryptography.fernet import Fernet

    from app.config import settings

    monkeypatch.setattr(settings, "mail_enc_key", Fernet.generate_key().decode())


def _run(account, user, hours_ago):
    start = NOW - timedelta(hours=hours_ago)
    return EmailScanRun(
        id=uuid.uuid4(),
        user_id=user.id,
        account_id=account.id,
        kind="scan",
        state="done",
        started_at=start,
        finished_at=start + timedelta(minutes=2),
    )


def _row(account, user, status, *, run=None, job=None, hours_ago=0, **kw):
    return DetectedEvent(
        id=uuid.uuid4(),
        user_id=user.id,
        email_account_id=account.id,
        saved_job_id=job.id if job else None,
        from_addr="Hiring Team <jobs@vellacor.example>",
        subject=kw.pop("subject", "An email"),
        folder="INBOX",
        uidvalidity=1,
        message_uid=uuid.uuid4().hex[:8],
        event_type=kw.pop("event_type", "interview"),
        target_stage=kw.pop("target_stage", None),
        status=status,
        email_date=NOW - timedelta(hours=hours_ago),
        scan_run_id=run.id if run else None,
        **kw,
    )


async def _setup(client, db_session, test_user):
    r = await client.post(
        "/v1/email/connect",
        json={"email_address": "pat.example@yahoo.com", "app_password": "pw"},
    )
    assert r.status_code == 201
    account = await db_session.scalar(select(EmailAccount))
    vell = await _create_saved_job(
        db_session, test_user, "Vellacor", "Platform Engineer"
    )
    brig = await _create_saved_job(
        db_session, test_user, "Brightwave Relays", "IT Systems Engineer"
    )
    old, mid, new = (_run(account, test_user, h) for h in (50, 26, 2))
    db_session.add_all([old, mid, new])
    await db_session.flush()
    rows = {
        "moved": _row(
            account,
            test_user,
            "auto_applied",
            run=new,
            job=vell,
            target_stage="Interview",
            subject="Let's talk",
        ),
        "waiting": _row(
            account,
            test_user,
            "pending",
            run=new,
            job=brig,
            event_type="rejected",
            target_stage="Rejected",
            subject="Update",
            hours_ago=1,
        ),
        "recruiter": _row(
            account, test_user, "contact", run=new, event_type="recruiter"
        ),
        "unsure": _row(account, test_user, "unsaved", run=mid, job_company="Corvane"),
        "noted": _row(account, test_user, "noted", run=old, job=vell, hours_ago=1),
        "alert": _row(account, test_user, "skipped", run=old, skip_reason="job_alert"),
        "earlier": _row(account, test_user, "pending", job=vell, hours_ago=200),
        "done": _row(
            account,
            test_user,
            "dismissed",
            run=new,
            job=brig,
            cleared_at=NOW - timedelta(days=2),
        ),
        "long_done": _row(
            account,
            test_user,
            "dismissed",
            run=old,
            cleared_at=NOW - timedelta(days=40),
        ),
    }
    db_session.add_all(rows.values())
    await db_session.commit()
    return account, (old, mid, new), (vell, brig), rows


async def _badge(client) -> int:
    return (await client.get("/v1/attention")).json()["email_review"]


@pytest.mark.asyncio
async def test_new_grouped_by_scan_newest_first_and_one_count(
    client, db_session, test_user, enc_key
):
    _, (old, mid, new), _, rows = await _setup(client, db_session, test_user)
    body = (await client.get("/v1/email/updates")).json()
    assert body["state"] == "new" and body["group"] == "scan"
    keys = [g["key"] for g in body["groups"]]
    assert keys == [str(new.id), str(mid.id), str(old.id), "earlier"]
    newest = body["groups"][0]
    assert newest["scan"]["started_at"]
    # What waits on the user first, then the app's own move, "Other" last.
    assert [e["subject"] for e in newest["events"]] == [
        "Update",
        "Let's talk",
        "An email",
    ]
    # Only what needs the user counts: not the recruiter email (folded), nor
    # the app's own move (066).
    assert newest["count"] == 1
    assert [g["count"] for g in body["groups"]] == [1, 1, 1, 1]
    # One count: the tab, the groups and the badge agree.
    assert body["new_count"] == 4 == sum(g["count"] for g in body["groups"])
    assert await _badge(client) == 4


@pytest.mark.asyncio
async def test_by_job_and_done(client, db_session, test_user, enc_key):
    _, _, (vell, brig), rows = await _setup(client, db_session, test_user)
    body = (await client.get("/v1/email/updates", params={"group": "job"})).json()
    kinds = [
        (g["kind"], g["job"]["company"] if g["job"] else None) for g in body["groups"]
    ]
    assert kinds == [
        ("job", "Vellacor"),
        ("job", "Brightwave Relays"),
        ("no_job", None),
    ]
    assert body["groups"][0]["job"]["job_listing_id"] == str(vell.job_listing_id)
    done = (await client.get("/v1/email/updates", params={"state": "done"})).json()
    # Done keeps 30 days: the 40-day-old one is off the page (still stored).
    assert [e["id"] for g in done["groups"] for e in g["events"]] == [
        str(rows["done"].id)
    ]
    assert await db_session.get(DetectedEvent, rows["long_done"].id) is not None


@pytest.mark.asyncio
async def test_clear_a_scan_then_move_back(client, db_session, test_user, enc_key):
    _, (_, _, new), _, rows = await _setup(client, db_session, test_user)
    r = await client.post("/v1/email/updates/clear", json={"scan_run_id": str(new.id)})
    assert r.status_code == 200
    # The waiting update still needs you: it stays (066).
    assert r.json() == {"changed": 2, "new_count": 4, "skipped": 1}
    assert await _badge(client) == 4
    body = (await client.get("/v1/email/updates")).json()
    (still,) = [g for g in body["groups"] if g["key"] == str(new.id)]
    assert [e["subject"] for e in still["events"]] == ["Update"]
    # Nothing moved or deleted: the auto-move is still applied, under Done.
    moved = await db_session.get(DetectedEvent, rows["moved"].id)
    await db_session.refresh(moved)
    assert moved.status == "auto_applied" and moved.cleared_at is not None
    done = (await client.get("/v1/email/updates", params={"state": "done"})).json()
    assert done["groups"][0]["key"] == str(new.id)

    r = await client.post(
        "/v1/email/updates/unclear", json={"ids": [str(rows["moved"].id)]}
    )
    assert r.json() == {"changed": 1, "new_count": 4, "skipped": 0}


@pytest.mark.asyncio
async def test_clear_by_job_earlier_and_ids(client, db_session, test_user, enc_key):
    _, _, (vell, _), rows = await _setup(client, db_session, test_user)
    r = await client.post("/v1/email/updates/clear", json={"earlier": True})
    assert r.json()["changed"] == 0 and r.json()["skipped"] == 1  # waiting
    r = await client.post(
        "/v1/email/updates/clear", json={"saved_job_id": str(vell.id)}
    )
    # The move and the noted email; the waiting "earlier" one stays.
    assert r.json()["changed"] == 2 and r.json()["skipped"] == 1
    r = await client.post(
        "/v1/email/updates/clear", json={"ids": [str(rows["unsure"].id)]}
    )
    assert r.json() == {"changed": 0, "new_count": 3, "skipped": 1}


@pytest.mark.asyncio
async def test_clear_needs_exactly_one_choice_and_only_your_own(
    client, db_session, test_user, enc_key
):
    _, (_, _, new), _, rows = await _setup(client, db_session, test_user)
    assert (await client.post("/v1/email/updates/clear", json={})).status_code == 422
    both = {"earlier": True, "scan_run_id": str(new.id)}
    assert (await client.post("/v1/email/updates/clear", json=both)).status_code == 422

    other = await create_user(db_session, email="sam.example@example.com", name="Sam")
    await db_session.commit()
    from app.main import app
    from app.middleware.auth import get_current_user

    app.dependency_overrides[get_current_user] = lambda: other
    r = await client.post(
        "/v1/email/updates/clear", json={"ids": [str(rows["waiting"].id)]}
    )
    assert r.json()["changed"] == 0
    app.dependency_overrides[get_current_user] = lambda: test_user


@pytest.mark.asyncio
async def test_handling_an_update_moves_it_to_done_and_wrong_job_back(
    client, db_session, test_user, enc_key
):
    _, _, (vell, _), rows = await _setup(client, db_session, test_user)
    r = await client.post(f"/v1/email/events/{rows['waiting'].id}/apply")
    assert r.status_code == 200
    assert r.json()["cleared_at"] is not None
    assert await _badge(client) == 3
    # Undo brings the update back to decide again, in New (spec 066), and the
    # card goes back.
    r = await client.post(f"/v1/email/events/{rows['waiting'].id}/undo")
    assert r.status_code == 200 and r.json()["cleared_at"] is None
    assert r.json()["status"] == "pending"

    # The app's guess, then "Wrong job": waiting on the user again, so New.
    guess = rows["moved"]
    guess.match_evidence = "likely_job"
    guess.cleared_at = NOW
    await db_session.commit()
    r = await client.post(f"/v1/email/events/{guess.id}/unlink")
    assert r.status_code == 200
    assert r.json()["status"] == "unsaved" and r.json()["cleared_at"] is None

    # Opening a job sees (and clears) its noted emails.
    r = await client.post(
        "/v1/email/job-emails/seen", json={"job_listing_id": str(vell.job_listing_id)}
    )
    noted = await db_session.get(DetectedEvent, rows["noted"].id)
    await db_session.refresh(noted)
    assert noted.cleared_at is not None


@pytest.mark.asyncio
async def test_job_card_line_knows_its_scan(client, db_session, test_user, enc_key):
    _, (_, _, new), (vell, _), _ = await _setup(client, db_session, test_user)
    latest = (await client.get("/v1/email/job-emails/latest")).json()
    mine = next(x for x in latest if x["saved_job_id"] == str(vell.id))
    assert mine["scan_started_at"] is not None


def _ev(status, *, run=None, job=None, hours=0):
    return DetectedEvent(
        id=uuid.uuid4(),
        status=status,
        scan_run_id=run.id if run else None,
        saved_job_id=job,
        email_date=NOW - timedelta(hours=hours),
        created_at=NOW,
    )


def test_group_by_scan_pure():
    a = EmailScanRun(id=uuid.uuid4(), started_at=NOW - timedelta(days=1))
    b = EmailScanRun(id=uuid.uuid4(), started_at=NOW)
    rows = [
        _ev("noted", run=a, hours=1),
        _ev("hidden", run=b, hours=0),
        _ev("auto_applied", run=b, hours=0),
        _ev("pending", run=b, hours=5),
        _ev("pending"),
        _ev("pending", run=EmailScanRun(id=uuid.uuid4())),  # its run is gone
    ]
    groups = group_by_scan(rows, {a.id: a, b.id: b})
    assert [g.kind for g in groups] == ["scan", "scan", "earlier"]
    assert groups[0].run is b
    assert [e.status for e in groups[0].events] == ["pending", "auto_applied", "hidden"]
    # Only what needs the user counts (066): not the app's own move.
    assert [g.count for g in groups] == [1, 1, 2]


def test_group_by_job_pure():
    j1, j2 = uuid.uuid4(), uuid.uuid4()
    rows = [
        _ev("noted", job=j1, hours=5),
        _ev("pending", job=j2, hours=1),
        _ev("unsaved", hours=0),
    ]
    groups = group_by_job(rows)
    assert [g.saved_job_id for g in groups] == [j2, j1, None]
    assert groups[-1].kind == "no_job"


PREV, HEAD = "e058a1b2c3d4", "e058b2c3d4e5"


def test_migration_backfill_and_round_trip(tmp_path):
    """The owner starts with only what still matters as New; the rest is
    under Done (cleared now, so Done shows it for 30 days). Nothing deleted."""
    db = tmp_path / "local.db"
    con = sqlite3.connect(db)
    recent = "datetime('now', '-1 day')"
    old = "'2026-11-01 09:00:00'"
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "CREATE TABLE detected_events (id VARCHAR(32) PRIMARY KEY, user_id"
        " VARCHAR(32), status VARCHAR(20), event_type VARCHAR(20), seen_at"
        " DATETIME, applied_at DATETIME, created_at DATETIME);"
        "INSERT INTO detected_events VALUES"
        " ('seen', 'u', 'noted', 'interview', '2026-12-01 10:00:00', NULL,"
        f"  {old}),"
        f" ('noted_new', 'u', 'noted', 'interview', NULL, NULL, {recent}),"
        f" ('noted_old', 'u', 'noted', 'interview', NULL, NULL, {old}),"
        f" ('noted_conf', 'u', 'noted', 'applied', NULL, NULL, {recent}),"
        " ('moved', 'u', 'auto_applied', 'offer', NULL, '2026-12-02 08:00:00',"
        f"  {old}),"
        " ('dismissed', 'u', 'dismissed', 'rejected', NULL, NULL,"
        "  '2026-12-03 07:00:00'),"
        f" ('skipped', 'u', 'skipped', 'applied', NULL, NULL, {old}),"
        f" ('hidden', 'u', 'hidden', 'unsure', NULL, NULL, {recent}),"
        f" ('contact', 'u', 'contact', 'recruiter', NULL, NULL, {recent}),"
        f" ('conf', 'u', 'pending', 'applied', NULL, NULL, {recent}),"
        f" ('waiting', 'u', 'pending', 'rejected', NULL, NULL, {old}),"
        f" ('question', 'u', 'needs_review', 'interview', NULL, NULL, {old}),"
        f" ('unsure', 'u', 'unsaved', 'offer', NULL, NULL, {old});"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    got = dict(con.execute("SELECT id, cleared_at FROM detected_events").fetchall())
    still_new = {k for k, v in got.items() if v is None}
    assert still_new == {"noted_new", "waiting", "question", "unsure"}
    assert got["seen"] == "2026-12-01 10:00:00"
    assert got["moved"] == "2026-12-02 08:00:00"
    assert got["dismissed"] == "2026-12-03 07:00:00"
    # Cleared by the migration: now, so they show under Done for 30 days.
    today = con.execute("SELECT date('now')").fetchone()[0]
    for k in ("noted_old", "noted_conf", "hidden", "contact", "conf"):
        assert got[k].startswith(today), k
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(detected_events)")}
    assert "cleared_at" not in cols
    assert con.execute("SELECT count(*) FROM detected_events").fetchone() == (13,)
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ALTER TABLE detected_events ADD COLUMN cleared_at TIMESTAMP" in up
    assert "SET cleared_at = seen_at" in up
    assert "now() - interval '7 days'" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "ALTER TABLE detected_events DROP COLUMN cleared_at" in down


@pytest.mark.asyncio
async def test_old_other_emails_clear_themselves(
    client, db_session, test_user, enc_key
):
    _, _, _, rows = await _setup(client, db_session, test_user)
    stale = rows["recruiter"]
    stale.created_at = NOW - timedelta(days=15)
    await db_session.commit()
    body = (await client.get("/v1/email/updates")).json()
    ids = [e["id"] for g in body["groups"] for e in g["events"]]
    assert str(stale.id) not in ids
    assert str(rows["alert"].id) in ids  # found today: still New
    await db_session.refresh(stale)
    assert stale.cleared_at is not None  # under Done, not deleted


@pytest.mark.asyncio
async def test_pages_of_updates_with_show_more(
    client, db_session, test_user, enc_key, monkeypatch
):
    from app.services import email_inbox

    await _setup(client, db_session, test_user)
    monkeypatch.setattr(email_inbox, "PAGE_SIZE", 4)
    first = (await client.get("/v1/email/updates")).json()
    assert first["has_more"] is True and first["next_offset"] == 4
    seen = [e["id"] for g in first["groups"] for e in g["events"]]
    assert len(seen) == 4
    rest = (await client.get("/v1/email/updates", params={"offset": 4})).json()
    more = [e["id"] for g in rest["groups"] for e in g["events"]]
    assert rest["has_more"] is False and not set(seen) & set(more)
    assert len(seen) + len(more) == 7  # every New row, once
    assert first["new_count"] == rest["new_count"] == 4


@pytest.mark.asyncio
async def test_move_back_by_group_only_within_done(
    client, db_session, test_user, enc_key
):
    _, (old, _, _), _, rows = await _setup(client, db_session, test_user)
    r = await client.post(
        "/v1/email/updates/unclear", json={"scan_run_id": str(old.id)}
    )
    # The 40-day-old cleared row isn't on Done's page: it stays where it is.
    assert r.json()["changed"] == 0
    await db_session.refresh(rows["long_done"])
    assert rows["long_done"].cleared_at is not None


@pytest.mark.asyncio
async def test_sort_and_date_choice_and_months(client, db_session, test_user, enc_key):
    _, _, _, rows = await _setup(client, db_session, test_user)

    async def flat(**params):
        body = (await client.get("/v1/email/updates", params=params)).json()
        return body, [e for g in body["groups"] for e in g["events"]]

    newest, a = await flat(group="job")
    _, b = await flat(group="job", sort="oldest")
    assert {e["id"] for e in a} == {e["id"] for e in b}
    assert newest["months"] == sorted(newest["months"], reverse=True)
    assert newest["months"]
    # Oldest first, one page of 2: the 200-hour-old email comes first.
    from app.services import email_inbox

    email_inbox.PAGE_SIZE, keep = 2, email_inbox.PAGE_SIZE
    try:
        _, page = await flat(sort="oldest")
        assert str(rows["earlier"].id) in [e["id"] for e in page]
    finally:
        email_inbox.PAGE_SIZE = keep
    assert (
        await client.get("/v1/email/updates", params={"by": "found"})
    ).status_code == 200
    bad = await client.get("/v1/email/updates", params={"sort": "x"})
    assert bad.status_code == 422


WAIT_PREV, WAIT_HEAD = "a9c2e4f6b8d1", "e058c3d4e5f6"


def test_waiting_confirmations_go_back_to_new(tmp_path):
    """Only pending "applied" updates whose card isn't at Applied or later
    leave Done; everything else stays where it is."""
    db = tmp_path / "local.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{WAIT_PREV}');"
        "CREATE TABLE pipeline_stages (id VARCHAR(32) PRIMARY KEY, user_id"
        " VARCHAR(32), name VARCHAR(50), sort_order INTEGER);"
        "INSERT INTO pipeline_stages VALUES ('s1', 'u', 'Interested', 1),"
        " ('s3', 'u', 'Applied', 3), ('s5', 'u', 'Interview', 5);"
        "CREATE TABLE saved_jobs (id VARCHAR(32) PRIMARY KEY,"
        " pipeline_stage_id VARCHAR(32));"
        "INSERT INTO saved_jobs VALUES ('j_int', 's1'), ('j_app', 's3'),"
        " ('j_iv', 's5'), ('j_none', NULL);"
        "CREATE TABLE detected_events (id VARCHAR(32) PRIMARY KEY, user_id"
        " VARCHAR(32), saved_job_id VARCHAR(32), status VARCHAR(20), event_type"
        " VARCHAR(20), target_stage VARCHAR(50), cleared_at DATETIME);"
        "INSERT INTO detected_events VALUES"
        " ('back1', 'u', 'j_int', 'pending', 'applied', 'Applied', '2026-12-07'),"
        " ('back2', 'u', 'j_none', 'pending', 'applied', 'Applied', '2026-12-07'),"
        " ('there', 'u', 'j_app', 'pending', 'applied', 'Applied', '2026-12-07'),"
        " ('past', 'u', 'j_iv', 'pending', 'applied', 'Applied', '2026-12-07'),"
        " ('done', 'u', 'j_int', 'applied', 'applied', 'Applied', '2026-12-07'),"
        " ('rej', 'u', 'j_int', 'pending', 'rejected', 'Rejected', '2026-12-07'),"
        " ('nojob', 'u', NULL, 'pending', 'applied', 'Applied', '2026-12-07');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "upgrade", WAIT_HEAD))
    con = sqlite3.connect(db)
    new = {
        r[0]
        for r in con.execute("SELECT id FROM detected_events WHERE cleared_at IS NULL")
    }
    assert new == {"back1", "back2"}
    con.close()
    _ok(_alembic(db, "downgrade", WAIT_PREV))


@pytest.mark.asyncio
async def test_each_update_says_where_its_job_came_from_and_each_check_its_counts(
    client, db_session, test_user, enc_key
):
    """062: the Inbox shows "Moved Applied → Interview at 9:14 AM" and each
    check's heading ("Read 120 emails · moved 1 job")."""
    from app.models.pipeline_stage import PipelineStage

    _, (_, _, new), _, rows = await _setup(client, db_session, test_user)
    applied = await db_session.scalar(
        select(PipelineStage).where(
            PipelineStage.user_id == test_user.id, PipelineStage.name == "Applied"
        )
    )
    assert applied is not None  # every account starts with the default stages
    moved_at = NOW - timedelta(hours=2)
    rows["moved"].previous_stage_id = applied.id
    rows["moved"].applied_at = moved_at
    new.read_count, new.found, new.moved = 120, 3, 1
    await db_session.commit()

    body = (await client.get("/v1/email/updates")).json()
    events = {e["id"]: e for g in body["groups"] for e in g["events"]}
    moved = events[str(rows["moved"].id)]
    assert moved["previous_stage"] == "Applied"
    assert moved["applied_at"] is not None
    assert events[str(rows["waiting"].id)]["previous_stage"] is None
    scan = next(
        g["scan"]
        for g in body["groups"]
        if g["scan"] and g["scan"]["id"] == str(new.id)
    )
    assert (scan["read_count"], scan["found"], scan["moved"]) == (120, 3, 1)
    assert scan["state"] == "done" and scan["finished_at"] is not None


@pytest.mark.asyncio
async def test_put_an_email_on_the_right_job_or_on_none(
    client, db_session, test_user, enc_key
):
    """064: a recruiter email the app tied to the wrong job goes on the right
    one, or on none; it never moves a card, and the wrong job is remembered."""
    _, _, (vell, brig), rows = await _setup(client, db_session, test_user)
    noted = rows["noted"]  # on Vellacor
    r = await client.post(
        f"/v1/email/events/{noted.id}/put-on", json={"saved_job_id": str(brig.id)}
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["saved_job_id"] == str(brig.id) and body["status"] == "noted"
    await db_session.refresh(noted)
    assert str(vell.id) in (noted.not_jobs or [])

    r = await client.post(f"/v1/email/events/{noted.id}/put-on", json={})
    assert r.status_code == 200
    # Set aside, not "looked at": a scan doesn't read it again and put it back.
    assert r.json()["saved_job_id"] is None and r.json()["status"] == "dismissed"
    await db_session.refresh(noted)
    from app.services.email_scan import _Seen

    seen = _Seen([noted])
    assert noted.logical_key is None or noted.logical_key in seen.keys
    assert (noted.folder, noted.uidvalidity, noted.message_uid) in seen.locations

    # An alert nobody tied: put on a job, then Undo puts it back exactly.
    alert = rows["alert"]
    before = {
        "status": alert.status,
        "saved_job_id": None,
        "skip_reason": alert.skip_reason,
        "match_evidence": alert.match_evidence,
        "seen_at": None,
        "cleared_at": None,
    }
    r = await client.post(
        f"/v1/email/events/{alert.id}/put-on", json={"saved_job_id": str(vell.id)}
    )
    assert r.status_code == 200 and r.json()["status"] == "noted"
    r = await client.post(f"/v1/email/events/{alert.id}/put-on/undo", json=before)
    assert r.status_code == 200, r.text
    await db_session.refresh(alert)
    assert alert.status == "skipped" and alert.skip_reason == "job_alert"
    assert alert.saved_job_id is None and alert.cleared_at is None
    # Undo never marks the job it took the email off as "not this job".
    assert str(vell.id) not in (alert.not_jobs or [])

    # A move or a waiting update: use Undo / Not this job instead.
    for key in ("moved", "waiting"):
        r = await client.post(
            f"/v1/email/events/{rows[key].id}/put-on",
            json={"saved_job_id": str(brig.id)},
        )
        assert r.status_code == 409
