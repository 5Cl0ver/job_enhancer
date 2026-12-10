"""API tests for the navigation badge counts."""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient

from app.models.detected_event import (
    STATUS_AUTO_APPLIED,
    STATUS_DISMISSED,
    STATUS_HIDDEN,
    STATUS_PENDING,
    STATUS_REVIEW,
    DetectedEvent,
)
from app.models.email_account import EmailAccount
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User


async def _account(db, user):
    acct = EmailAccount(
        id=uuid.uuid4(),
        user_id=user.id,
        email_address=f"{uuid.uuid4().hex[:6]}@yahoo.com",
        provider="yahoo",
        imap_host="imap.mail.yahoo.com",
        imap_port=993,
        secret_encrypted="x",
    )
    db.add(acct)
    await db.flush()
    return acct


async def _saved_job(db, user):
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=uuid.uuid4().hex,
        source="test",
        title="IT Systems Administrator",
        company="Vellacor",
        location="Springfield, IL",
        apply_url="https://vellacor.example/jobs/1",
        content_hash=uuid.uuid4().hex,
        company_normalized="vellacor",
        title_normalized="it systems administrator",
    )
    db.add(listing)
    await db.flush()
    saved = SavedJob(id=uuid.uuid4(), user_id=user.id, job_listing_id=listing.id)
    db.add(saved)
    await db.flush()
    return saved


async def _event(
    db,
    user,
    acct,
    event_type,
    status,
    saved_job_id=None,
    email_date=None,
    cleared_at=None,
):
    db.add(
        DetectedEvent(
            id=uuid.uuid4(),
            user_id=user.id,
            email_account_id=acct.id,
            saved_job_id=saved_job_id,
            email_date=email_date,
            logical_key=f"emailid:{uuid.uuid4().hex[:27]}",  # one per email
            event_type=event_type,
            from_addr="talent@vellacor.example",
            subject="About your application",
            message_uid=uuid.uuid4().hex,
            status=status,
            cleared_at=cleared_at,
        )
    )
    await db.flush()


@pytest.mark.asyncio
class TestAttention:
    async def test_nothing_waiting(self, client: AsyncClient):
        r = await client.get("/v1/attention")
        assert r.status_code == 200, r.text
        assert r.json() == {
            "tasks_open": 0,
            "tasks_overdue": 0,
            "email_review": 0,
            "scout_review": 0,
            "bugs_new": 0,
        }

    async def test_counts_what_is_new_on_the_email_page(
        self, client: AsyncClient, db_session, test_user
    ):
        """Spec 058 E2 / 066: the badge is the Inbox's "Needs you" — every
        update not cleared yet that waits on the user. Not the app's own
        moves, nor the low-value emails folded under "Other emails"."""
        acct = await _account(db_session, test_user)
        await _event(db_session, test_user, acct, "interview", STATUS_PENDING)
        await _event(db_session, test_user, acct, "rejected", STATUS_REVIEW)
        await _event(db_session, test_user, acct, "applied", STATUS_PENDING)
        await _event(db_session, test_user, acct, "offer", STATUS_AUTO_APPLIED)
        # Not counted: cleared (handled), or folded under "Other emails".
        done = datetime.now(tz=UTC)
        await _event(
            db_session, test_user, acct, "rejected", STATUS_DISMISSED, cleared_at=done
        )
        await _event(db_session, test_user, acct, "interview", STATUS_HIDDEN)

        assert (await client.get("/v1/attention")).json()["email_review"] == 3
        page = (await client.get("/v1/email/updates")).json()
        assert page["new_count"] == 3 == sum(g["count"] for g in page["groups"])

    async def test_every_email_is_one_row_like_the_page(
        self, client: AsyncClient, db_session, test_user
    ):
        acct = await _account(db_session, test_user)
        job = await _saved_job(db_session, test_user)
        # The page shows one row per email (no folding), so the count does too.
        for _ in range(3):
            await _event(
                db_session, test_user, acct, "rejected", STATUS_PENDING, job.id
            )
        await _event(db_session, test_user, acct, "rejected", STATUS_REVIEW)

        assert (await client.get("/v1/attention")).json()["email_review"] == 4

    async def test_other_peoples_updates_are_not_counted(
        self, client: AsyncClient, db_session
    ):
        other = User(id=uuid.uuid4(), email="other@test.dev")
        db_session.add(other)
        await db_session.flush()
        acct = await _account(db_session, other)
        await _event(db_session, other, acct, "interview", STATUS_PENDING)

        assert (await client.get("/v1/attention")).json()["email_review"] == 0


@pytest.mark.asyncio
class TestLatestEmailPerJob:
    async def test_the_email_that_moved_the_card_explains_it(
        self, client: AsyncClient, db_session, test_user
    ):
        acct = await _account(db_session, test_user)
        job = await _saved_job(db_session, test_user)
        # Oldest first: a confirmation, then the email that moved the card, then
        # a newer one still waiting, and one the user dismissed.
        await _event(db_session, test_user, acct, "applied", STATUS_PENDING, job.id)
        await _event(
            db_session, test_user, acct, "interview", STATUS_AUTO_APPLIED, job.id
        )
        await _event(db_session, test_user, acct, "assessment", STATUS_PENDING, job.id)
        await _event(db_session, test_user, acct, "rejected", STATUS_DISMISSED, job.id)

        rows = (await client.get("/v1/email/job-emails/latest")).json()
        assert len(rows) == 1
        assert rows[0]["saved_job_id"] == str(job.id)
        assert rows[0]["event_type"] == "interview"
        assert rows[0]["status"] == STATUS_AUTO_APPLIED
        assert rows[0]["count"] == 3

    async def test_jobs_without_emails_and_other_users_are_left_out(
        self, client: AsyncClient, db_session, test_user
    ):
        await _saved_job(db_session, test_user)
        other = User(id=uuid.uuid4(), email="other2@test.dev")
        db_session.add(other)
        await db_session.flush()
        theirs = await _saved_job(db_session, other)
        acct = await _account(db_session, other)
        await _event(db_session, other, acct, "interview", STATUS_PENDING, theirs.id)

        assert (await client.get("/v1/email/job-emails/latest")).json() == []

    async def test_weak_guesses_and_recruiter_mail_do_not_explain_a_stage(
        self, client: AsyncClient, db_session, test_user
    ):
        acct = await _account(db_session, test_user)
        job = await _saved_job(db_session, test_user)
        await _event(db_session, test_user, acct, "interview", STATUS_HIDDEN, job.id)
        await _event(db_session, test_user, acct, "recruiter", "contact", job.id)
        assert (await client.get("/v1/email/job-emails/latest")).json() == []

    async def test_newest_means_when_it_was_sent_not_when_it_was_found(
        self, client: AsyncClient, db_session, test_user
    ):
        acct = await _account(db_session, test_user)
        job = await _saved_job(db_session, test_user)
        # One scan found both; the interview invite is the later email.
        old = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)
        new = datetime(2026, 11, 10, 9, 0, tzinfo=UTC)
        await _event(
            db_session, test_user, acct, "interview", STATUS_PENDING, job.id, new
        )
        await _event(
            db_session, test_user, acct, "applied", STATUS_PENDING, job.id, old
        )

        (row,) = (await client.get("/v1/email/job-emails/latest")).json()
        assert row["event_type"] == "interview"
        assert row["email_date"].startswith("2026-11-10")
        # The board's quick view can still get out to the user's own mail.
        assert row["mail_link"].startswith(
            "https://mail.yahoo.com/d/folders/1/messages/"
        )
        assert "/d/search/keyword=" in row["mail_search_link"]
