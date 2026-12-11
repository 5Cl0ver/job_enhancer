"""Spec 066 A: a job's stage only goes forward on its own, and Undo puts back
exactly what was there. Invented data; each seen failing first.

- "I applied" (the extension, Apply for me, a board's applied list) never pulls
  a job back from Interview to Applied.
- The company-only guess never picks a job already past Applied.
- A move to the same stage doesn't restart the follow-up clock; a move back
  before Applied clears the applied date.
- A new custom stage goes after the last one, so new saves still show first.
- The saved-job update checks the stage is the user's and sets applied_at.
- Email updates: approving never moves a job backwards; Undo leaves a job the
  user moved on since; Undo brings the update (or the question) back and puts
  the job's applied date back as it was.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models.apply import ApplyRun
from app.models.detected_event import (
    STATUS_APPLIED,
    STATUS_DISMISSED,
    STATUS_PENDING,
    STATUS_REVIEW,
    DetectedEvent,
)
from app.models.email_account import EmailAccount
from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import SavedJob
from app.schemas.pipeline_stage import PipelineStageCreate
from app.schemas.saved_job import ApplicationSyncItem, SavedJobUpdate
from app.services import apply_runs, tracker
from app.services.email_review import (
    apply_event,
    auto_apply,
    resolve_event,
    undo_event,
)
from app.services.saved_jobs import mark_applied, sync_applications, update_saved_job
from app.services.users import create_user

pytestmark = pytest.mark.asyncio

LONG_AGO = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)


async def _stage(db, user, name):
    return await db.scalar(
        select(PipelineStage).where(
            PipelineStage.user_id == user.id, PipelineStage.name == name
        )
    )


async def _job(db, user, stage_id, *, company="Vellacor", title="Data Analyst", **kw):
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=uuid.uuid4().hex,
        source="test",
        title=title,
        company=company,
        location="Remote",
        apply_url="https://jobs.example.com/" + uuid.uuid4().hex[:6],
        content_hash=uuid.uuid4().hex,
        company_normalized=company.lower(),
        title_normalized=title.lower(),
    )
    db.add(listing)
    await db.flush()
    sj = SavedJob(
        id=uuid.uuid4(),
        user_id=user.id,
        job_listing_id=listing.id,
        pipeline_stage_id=stage_id,
        last_stage_change=LONG_AGO,
        **kw,
    )
    db.add(sj)
    await db.flush()
    return sj


def _same(a, b):
    return (
        a is not None
        and b is not None
        and a.replace(tzinfo=None) == b.replace(tzinfo=None)
    )


# --------------------------------------------------------------------------- #
# Never backwards
# --------------------------------------------------------------------------- #
async def test_mark_applied_leaves_an_interview_where_it_is(db_session, test_user):
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interview.id)
    assert await mark_applied(db_session, test_user.id, "", "", saved_job_id=job.id)
    assert job.pipeline_stage_id == interview.id
    assert job.applied_at is not None  # applied, all the same


async def test_mark_applied_moves_a_saved_job_forward(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, interested.id)
    assert await mark_applied(db_session, test_user.id, "", "", saved_job_id=job.id)
    assert job.pipeline_stage_id == applied.id


async def test_company_only_guess_skips_a_job_past_applied(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    interview = await _stage(db_session, test_user, "Interview")
    older = await _job(db_session, test_user, interested.id, title="Store Clerk")
    newer = await _job(db_session, test_user, interview.id, title="Shift Lead")
    newer.created_at = datetime.now(UTC) + timedelta(minutes=5)
    older.created_at = datetime.now(UTC) - timedelta(days=3)
    await db_session.flush()
    assert await mark_applied(db_session, test_user.id, "", "Vellacor")
    assert newer.pipeline_stage_id == interview.id
    assert older.applied_at is not None


async def test_sync_never_pulls_a_job_back(db_session, test_user):
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interview.id)
    await sync_applications(
        db_session,
        test_user.id,
        [
            ApplicationSyncItem(
                title="Data Analyst", company="Vellacor", stage="Applied"
            )
        ],
    )
    assert job.pipeline_stage_id == interview.id


async def test_apply_for_me_sent_never_pulls_a_job_back(db_session, test_user):
    offer = await _stage(db_session, test_user, "Offer")
    job = await _job(db_session, test_user, offer.id)
    run = ApplyRun(
        id=uuid.uuid4(), user_id=test_user.id, saved_job_id=job.id, driver="claude"
    )
    await apply_runs._end_sent(db_session, run, "Sent.")
    assert job.pipeline_stage_id == offer.id
    assert job.applied_at is not None


# --------------------------------------------------------------------------- #
# move_job_to_stage
# --------------------------------------------------------------------------- #
async def test_same_stage_keeps_the_follow_up_clock(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, applied.id)
    await tracker.move_job_to_stage(
        db_session, job.id, applied.id, test_user.id, source="you"
    )
    assert _same(job.last_stage_change, LONG_AGO)


async def test_back_before_applied_clears_the_applied_date(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, applied.id, applied_at=LONG_AGO)
    await tracker.move_job_to_stage(
        db_session, job.id, interested.id, test_user.id, source="you"
    )
    assert job.applied_at is None
    job.applied_at = LONG_AGO
    await tracker.move_job_to_stage(
        db_session, job.id, None, test_user.id, source="you"
    )
    assert job.applied_at is None


async def test_on_to_interview_keeps_the_applied_date(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, applied.id, applied_at=LONG_AGO)
    await tracker.move_job_to_stage(
        db_session, job.id, interview.id, test_user.id, source="you"
    )
    assert _same(job.applied_at, LONG_AGO)


# --------------------------------------------------------------------------- #
# Custom stages
# --------------------------------------------------------------------------- #
async def test_new_stage_goes_last_and_saves_still_show_first(db_session, test_user):
    made = await tracker.create_stage(
        db_session, test_user.id, PipelineStageCreate(name="Coffee chat")
    )
    stages = await tracker.list_stages(db_session, test_user.id)
    assert stages[-1].id == made.id
    assert made.sort_order == max(s.sort_order for s in stages[:-1]) + 1
    # A new save has no stage: it shows in the first one, still Interested.
    assert stages[0].name == "Interested"


async def test_stage_with_a_place_keeps_it(db_session, test_user):
    made = await tracker.create_stage(
        db_session, test_user.id, PipelineStageCreate(name="Coffee chat", sort_order=0)
    )
    assert made.sort_order == 0


# --------------------------------------------------------------------------- #
# update_saved_job
# --------------------------------------------------------------------------- #
async def test_update_rejects_another_users_stage(db_session, test_user):
    other = await create_user(db_session, email="other@test.dev", name="Other")
    theirs = await _stage(db_session, other, "Applied")
    job = await _job(db_session, test_user, None)
    with pytest.raises(HTTPException) as e:
        await update_saved_job(
            db_session,
            job.id,
            test_user.id,
            SavedJobUpdate(pipeline_stage_id=theirs.id),
        )
    assert e.value.status_code == 404


async def test_update_to_applied_sets_applied_at(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, None)
    await update_saved_job(
        db_session, job.id, test_user.id, SavedJobUpdate(pipeline_stage_id=applied.id)
    )
    assert job.pipeline_stage_id == applied.id
    assert job.applied_at is not None


# --------------------------------------------------------------------------- #
# Email updates
# --------------------------------------------------------------------------- #
async def _event(db, user, job, *, target="Interview", kind="interview", **kw):
    acct = await db.scalar(select(EmailAccount).where(EmailAccount.user_id == user.id))
    if acct is None:
        acct = EmailAccount(
            id=uuid.uuid4(),
            user_id=user.id,
            email_address="me@mail.example",
            provider="yahoo",
            imap_host="imap.mail.example",
            imap_port=993,
            secret_encrypted="x",
        )
        db.add(acct)
        await db.flush()
    ev = DetectedEvent(
        id=uuid.uuid4(),
        user_id=user.id,
        email_account_id=acct.id,
        saved_job_id=job.id if job else None,
        event_type=kind,
        target_stage=target,
        from_addr="talent@vellacor.example",
        subject="About your application",
        message_uid=uuid.uuid4().hex[:8],
        previous_stage_id=job.pipeline_stage_id if job else None,
        status=STATUS_PENDING,
        **kw,
    )
    db.add(ev)
    await db.flush()
    return ev


async def test_approve_refuses_a_backward_move(db_session, test_user):
    offer = await _stage(db_session, test_user, "Offer")
    job = await _job(db_session, test_user, offer.id)
    ev = await _event(db_session, test_user, job, target="Interview")
    with pytest.raises(HTTPException) as e:
        await apply_event(db_session, test_user.id, ev.id)
    assert e.value.status_code == 409
    assert e.value.detail == "already at or past that stage"
    assert job.pipeline_stage_id == offer.id


async def test_approve_remembers_where_the_job_is_now(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job)  # came in at Interested
    job.pipeline_stage_id = applied.id  # the user moved it since
    await db_session.flush()
    await apply_event(db_session, test_user.id, ev.id)
    assert ev.previous_stage_id == applied.id
    await undo_event(db_session, test_user.id, ev.id)
    assert job.pipeline_stage_id == applied.id


async def test_undo_leaves_a_job_moved_on_since(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    offer = await _stage(db_session, test_user, "Offer")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job)
    await apply_event(db_session, test_user.id, ev.id)
    job.pipeline_stage_id = offer.id  # an offer came in since
    await db_session.flush()
    out = await undo_event(db_session, test_user.id, ev.id)
    assert job.pipeline_stage_id == offer.id
    assert out.moved_since is True


async def test_undo_after_approving_brings_the_update_back(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job)
    await apply_event(db_session, test_user.id, ev.id)
    assert ev.cleared_at is not None
    out = await undo_event(db_session, test_user.id, ev.id)
    assert out.status == STATUS_PENDING
    assert out.cleared_at is None
    assert job.pipeline_stage_id == interested.id
    # And it can be approved again.
    await apply_event(db_session, test_user.id, ev.id)
    assert ev.status == STATUS_APPLIED


async def test_undo_after_answering_brings_the_question_back(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    other = await _job(db_session, test_user, interested.id, title="Shift Lead")
    ev = await _event(
        db_session,
        test_user,
        None,
        target=None,
        kind="unsure",
        review_candidates=[str(job.id), str(other.id)],
    )
    ev.status = STATUS_REVIEW
    await db_session.flush()
    # One-click answer: which job and what it says, then apply.
    await resolve_event(db_session, test_user.id, ev.id, job.id, "interview")
    await apply_event(db_session, test_user.id, ev.id)
    assert job.pipeline_stage_id != interested.id

    out = await undo_event(db_session, test_user.id, ev.id)
    assert out.status == STATUS_REVIEW
    assert out.saved_job_id is None
    assert out.review_candidates == [str(job.id), str(other.id)]
    assert out.event_type == "unsure"
    assert out.target_stage is None
    assert out.cleared_at is None
    assert job.pipeline_stage_id == interested.id


async def test_undo_puts_the_applied_date_back(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job, target="Applied", kind="applied")
    await apply_event(db_session, test_user.id, ev.id)
    assert job.applied_at is not None
    await undo_event(db_session, test_user.id, ev.id)
    assert job.applied_at is None
    assert job.pipeline_stage_id == interested.id


async def test_undo_keeps_an_applied_date_from_before(db_session, test_user):
    # Applied (with its date) on to Interview, then Undo: the date stays.
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, applied.id, applied_at=LONG_AGO)
    ev = await _event(db_session, test_user, job, target="Interview")
    await apply_event(db_session, test_user.id, ev.id)
    await undo_event(db_session, test_user.id, ev.id)
    assert job.pipeline_stage_id == applied.id
    assert _same(job.applied_at, LONG_AGO)


async def test_undo_of_a_scan_move_still_sets_it_aside(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(
        db_session,
        test_user,
        job,
        target="Applied",
        kind="applied",
        match_evidence="job_url",
    )
    moved = await auto_apply(db_session, test_user.id, [ev])
    assert moved == [ev]
    out = await undo_event(db_session, test_user.id, ev.id)
    assert out.status == STATUS_DISMISSED
    assert job.pipeline_stage_id == interested.id
    assert job.applied_at is None


# --------------------------------------------------------------------------- #
# Review fixes
# --------------------------------------------------------------------------- #
async def test_undo_of_a_move_puts_the_applied_date_back(db_session, test_user):
    # Interview (applied Nov 1) dragged to Interested, then Undo: the board's
    # Undo sends the stage and the date it had.
    interview = await _stage(db_session, test_user, "Interview")
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interview.id, applied_at=LONG_AGO)
    await tracker.move_job_to_stage(
        db_session, job.id, interested.id, test_user.id, source="you"
    )
    assert job.applied_at is None
    await update_saved_job(
        db_session,
        job.id,
        test_user.id,
        SavedJobUpdate(pipeline_stage_id=interview.id, applied_at=LONG_AGO),
    )
    assert job.pipeline_stage_id == interview.id
    assert _same(job.applied_at, LONG_AGO)


async def test_undo_back_to_applied_keeps_the_old_date(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, applied.id, applied_at=LONG_AGO)
    await tracker.move_job_to_stage(
        db_session, job.id, interested.id, test_user.id, source="you"
    )
    await update_saved_job(
        db_session,
        job.id,
        test_user.id,
        SavedJobUpdate(pipeline_stage_id=applied.id, applied_at=LONG_AGO),
    )
    assert _same(job.applied_at, LONG_AGO)  # not stamped "now"


async def test_undo_after_the_stage_was_renamed_still_moves_back(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job)
    await apply_event(db_session, test_user.id, ev.id)
    interview.name = "Talking"  # renamed since: the event's stage is gone
    await db_session.flush()
    out = await undo_event(db_session, test_user.id, ev.id)
    assert job.pipeline_stage_id == interested.id
    assert out.moved_since is False


async def test_approve_when_already_there_marks_it_without_moving(
    db_session, test_user
):
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interview.id)
    ev = await _event(db_session, test_user, job, target="Interview")
    out = await apply_event(db_session, test_user.id, ev.id)
    assert out.status == STATUS_APPLIED
    assert job.pipeline_stage_id == interview.id
    assert _same(job.last_stage_change, LONG_AGO)  # not a move


async def test_undo_sends_the_date_and_it_wins_over_the_move(db_session, test_user):
    # A job that had an applied date before Applied (an older save): Undo
    # puts back exactly what it had, the move doesn't clear it again.
    interested = await _stage(db_session, test_user, "Interested")
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interview.id, applied_at=LONG_AGO)
    await update_saved_job(
        db_session,
        job.id,
        test_user.id,
        SavedJobUpdate(pipeline_stage_id=interested.id, applied_at=LONG_AGO),
    )
    assert job.pipeline_stage_id == interested.id
    assert _same(job.applied_at, LONG_AGO)
