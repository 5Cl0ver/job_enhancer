"""Email updates: never lost, never backwards, same words everywhere (066 D).

Every person, company and email here is invented."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.models.detected_event import DetectedEvent
from app.models.email_account import EmailAccount
from app.models.email_scan_run import EmailScanRun
from app.services import job_links
from app.services.actions import call
from app.services.actions.base import Ctx
from app.services.email_scan import detect_events
from tests.api.test_email_updates_058 import _badge, _setup
from tests.api.test_job_links import TITLE, _applied_job, _scan, _stage
from tests.services.test_email_kept import _mail as _kept_mail
from tests.services.test_email_kept import _rows
from tests.services.test_email_scan import _make_account, _make_saved_job

NOW = datetime.now(tz=UTC)
# What the Inbox puts under "Needs you" (frontend lib/inboxSections.ts).
INBOX_NEEDS = {"needs_review", "unsaved", "pending", "noted"}


@pytest.fixture
def enc_key(monkeypatch):
    from cryptography.fernet import Fernet

    from app.config import settings

    monkeypatch.setattr(settings, "mail_enc_key", Fernet.generate_key().decode())


def _aware(dt):
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


async def _leftover(client, db_session, test_user, monkeypatch, **names):
    """An update about a job that wasn't saved when its email came."""
    await _scan(client, monkeypatch)  # connects the inbox; no mail yet
    account = await db_session.scalar(select(EmailAccount))
    ev = DetectedEvent(
        id=uuid.uuid4(),
        user_id=test_user.id,
        email_account_id=account.id,
        event_type="interview",
        target_stage="Interview",
        from_addr="Rowan Pike <rowan.pike@gmail.com>",
        subject="Next phase of our recruitment process",
        message_uid=uuid.uuid4().hex[:8],
        status=names.get("status", "unsaved"),
        job_company=names.get("company", "Vellacor"),
        job_title=names.get("title"),
    )
    db_session.add(ev)
    await db_session.flush()
    return account, ev


# --------------------------------------------------------------------------- #
# 1. "Clear" never parks an update still waiting for the user
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_clear_leaves_what_still_needs_you(
    client, db_session, test_user, enc_key
):
    _, _, _, rows = await _setup(client, db_session, test_user)
    ids = [str(rows[k].id) for k in ("waiting", "unsure", "noted", "recruiter")]
    r = await client.post("/v1/email/updates/clear", json={"ids": ids})
    assert r.status_code == 200
    assert r.json()["changed"] == 2 and r.json()["skipped"] == 2
    for key in ("waiting", "unsure"):
        row = await db_session.get(DetectedEvent, rows[key].id)
        await db_session.refresh(row)
        assert row.cleared_at is None, key


@pytest.mark.asyncio
async def test_a_placed_update_is_back_under_needs_you(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Vellacor")
    _, ev = await _leftover(client, db_session, test_user, monkeypatch)
    ev.cleared_at = NOW  # cleared before 066 made that impossible
    await db_session.flush()
    await _scan(client, monkeypatch)
    await db_session.refresh(ev)
    assert ev.status == "pending" and ev.saved_job_id == sj.id
    assert ev.cleared_at is None


# --------------------------------------------------------------------------- #
# 2. One rule for "needs you" counts
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_badge_inbox_and_today_agree(client, db_session, test_user, enc_key):
    await _setup(client, db_session, test_user)
    body = (await client.get("/v1/email/updates")).json()
    inbox_needs = [
        e for g in body["groups"] for e in g["events"] if e["status"] in INBOX_NEEDS
    ]
    # The app's own move is New, but it doesn't need you.
    assert any(
        e["status"] == "auto_applied" for g in body["groups"] for e in g["events"]
    )
    today = await call(Ctx(db=db_session, user=test_user), "needs_you")
    (mail,) = [i for i in today["items"] if i["kind"] == "email"]
    assert (
        len(inbox_needs) == body["new_count"] == await _badge(client) == mail["count"]
    )


# --------------------------------------------------------------------------- #
# 3. Undo after "Not this job" / "Wrong job" restores exactly
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_undo_wrong_job_puts_everything_back(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Vellacor, Inc.")
    _, ev = await _leftover(
        client, db_session, test_user, monkeypatch, company="Vellacor", title=TITLE
    )
    body = await _scan(client, monkeypatch)
    assert body["moved"] == 1
    other_no = str(uuid.uuid4())
    ev.not_jobs = [other_no]
    ev.cleared_at = NOW - timedelta(hours=3)
    await db_session.commit()
    await db_session.refresh(ev)
    before = {
        c: getattr(ev, c)
        for c in (
            "status",
            "saved_job_id",
            "match_evidence",
            "previous_stage_id",
            "applied_at",
            "cleared_at",
            "not_jobs",
        )
    }
    interview = (await _stage(db_session, test_user, "Interview")).id
    applied = (await _stage(db_session, test_user, "Applied")).id

    r = await client.post(f"/v1/email/events/{ev.id}/unlink")
    assert r.status_code == 200 and r.json()["status"] == "unsaved"
    undo = r.json()["unlink_undo"]
    assert undo["job_id"] == str(sj.id)
    await db_session.refresh(sj)
    assert sj.pipeline_stage_id == applied

    r = await client.post(f"/v1/email/events/{ev.id}/unlink/undo", json=undo)
    assert r.status_code == 200, r.text
    await db_session.refresh(ev)
    await db_session.refresh(sj)
    after = {c: getattr(ev, c) for c in before}
    for c in ("applied_at", "cleared_at"):
        assert _aware(after.pop(c)) == _aware(before.pop(c)), c
    assert after == before
    assert ev.not_jobs == [other_no]  # the wrong job is no longer remembered
    assert sj.pipeline_stage_id == interview

    # Sent once: a second Undo finds nothing to undo.
    r = await client.post(f"/v1/email/events/{ev.id}/unlink/undo", json=undo)
    assert r.status_code == 409


@pytest.mark.asyncio
async def test_undo_refuses_an_email_handled_since(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Vellacor")
    _, ev = await _leftover(client, db_session, test_user, monkeypatch)
    await _scan(client, monkeypatch)
    await db_session.refresh(ev)
    assert ev.status == "pending" and ev.saved_job_id == sj.id
    undo = (await client.post(f"/v1/email/events/{ev.id}/unlink")).json()["unlink_undo"]
    other = await _create_job(db_session, test_user, "Brightwave Relays")
    r = await client.post(
        f"/v1/email/events/{ev.id}/link", json={"saved_job_id": str(other.id)}
    )
    assert r.status_code == 200
    r = await client.post(f"/v1/email/events/{ev.id}/unlink/undo", json=undo)
    assert r.status_code == 409


async def _create_job(db, user, company):
    from tests.api.test_email import _create_saved_job

    return await _create_saved_job(db, user, company, "Data Engineer")


@pytest.mark.asyncio
async def test_link_forgets_not_this_job_for_that_job(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Brightwave Relays")
    _, ev = await _leftover(client, db_session, test_user, monkeypatch)
    keep = str(uuid.uuid4())
    ev.not_jobs = sorted([str(sj.id), keep])
    await db_session.commit()
    r = await client.post(
        f"/v1/email/events/{ev.id}/link", json={"saved_job_id": str(sj.id)}
    )
    assert r.status_code == 200
    await db_session.refresh(ev)
    assert ev.not_jobs == [keep]


# --------------------------------------------------------------------------- #
# 5. Questions: "Another job…" lists every saved job
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_question_can_pick_any_saved_job(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Brightwave Relays")
    _, ev = await _leftover(
        client, db_session, test_user, monkeypatch, status="needs_review"
    )
    r = await client.get(f"/v1/email/events/{ev.id}/link-options")
    assert r.status_code == 200
    assert str(sj.id) in [o["saved_job_id"] for o in r.json()]


# --------------------------------------------------------------------------- #
# 6. A running check
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_placing_never_overwrites_what_you_did_meanwhile(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Vellacor")
    _, ev = await _leftover(client, db_session, test_user, monkeypatch)
    real = job_links.active_jobs

    async def user_acts_meanwhile(db, user_id):
        # The user dismisses it in another request while the check runs.
        await db.execute(
            update(DetectedEvent)
            .where(DetectedEvent.id == ev.id)
            .values(status="dismissed", cleared_at=NOW)
            .execution_options(synchronize_session=False)
        )
        return await real(db, user_id)

    monkeypatch.setattr(job_links, "active_jobs", user_acts_meanwhile)
    await _scan(client, monkeypatch)
    await db_session.refresh(ev)
    assert ev.status == "dismissed" and ev.saved_job_id is None
    assert sj.id is not None


@pytest.mark.asyncio
async def test_link_track_and_dismiss_wait_for_a_running_check(
    client, db_session, test_user, enc_key, monkeypatch
):
    sj = await _applied_job(db_session, test_user, company="Brightwave Relays")
    account, ev = await _leftover(client, db_session, test_user, monkeypatch)
    db_session.add(
        EmailScanRun(
            id=uuid.uuid4(),
            user_id=test_user.id,
            account_id=account.id,
            kind="scan",
            state="running",
            started_at=NOW,
        )
    )
    await db_session.commit()
    calls = [
        (f"/v1/email/events/{ev.id}/link", {"saved_job_id": str(sj.id)}),
        (f"/v1/email/events/{ev.id}/track", {"company": "Vellacor", "title": TITLE}),
        (f"/v1/email/events/{ev.id}/dismiss", {}),
        (f"/v1/email/events/{ev.id}/unlink", {}),
    ]
    for path, body in calls:
        r = await client.post(path, json=body)
        assert r.status_code == 409, path
        assert r.json()["detail"] == "A check is running. Try again in a moment."
    await db_session.refresh(ev)
    assert ev.status == "unsaved"


# --------------------------------------------------------------------------- #
# 8. Reading a looked-at email again
# --------------------------------------------------------------------------- #
def _thanks(uid):
    return _kept_mail(
        "Thank you for applying to Brightwave Relays",
        "Thank you for applying for the IT Systems Engineer role at Brightwave "
        "Relays. We have received your application.",
        "Brightwave Relays <careers@brightwaverelays.example>",
        uid=uid,
    )


@pytest.mark.asyncio
async def test_reread_never_puts_it_on_a_job_you_said_it_isnt(db_session, test_user):
    acct = await _make_account(db_session, test_user)
    (looked,) = (await detect_events(db_session, acct, [_thanks("911")])).looked_at
    job = await _make_saved_job(
        db_session, test_user, "Brightwave Relays", "IT Systems Engineer"
    )
    looked.not_jobs = [str(job.id)]
    await db_session.flush()
    again = await detect_events(db_session, acct, [_thanks("911")])
    assert [*again.created, *again.noted, *again.review] == []
    (row,) = await _rows(db_session, acct)
    assert row.status == "skipped" and row.saved_job_id is None
    assert row.not_jobs == [str(job.id)]


@pytest.mark.asyncio
async def test_reread_keeps_what_you_did_to_it(db_session, test_user):
    acct = await _make_account(db_session, test_user)
    (looked,) = (await detect_events(db_session, acct, [_thanks("912")])).looked_at
    other_no = str(uuid.uuid4())
    seen = NOW - timedelta(days=1)
    looked.not_jobs = [other_no]
    looked.seen_at = seen
    looked.cleared_at = seen
    await db_session.flush()
    job = await _make_saved_job(
        db_session, test_user, "Brightwave Relays", "IT Systems Engineer"
    )
    again = await detect_events(db_session, acct, [_thanks("912")])
    (row,) = [*again.created, *again.noted]
    assert row.id == looked.id and row.saved_job_id == job.id
    assert row.not_jobs == [other_no]
    assert _aware(row.seen_at) == seen
    if row.status == "pending":
        assert row.cleared_at is None  # waits on you: under Needs you
    else:
        assert _aware(row.cleared_at) == seen
