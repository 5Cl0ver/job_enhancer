"""Spec 070 A: Where it's been. Every real stage move writes exactly one row,
saying what moved it; a move to where the job already is writes none; saving
a job writes the first row; only the job's owner can read its history.
Invented data only.
"""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.models.apply import ApplyRun
from app.models.detected_event import STATUS_UNSAVED
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import ORIGIN_EMAIL, ORIGIN_EXTENSION, ORIGIN_SCOUT
from app.models.stage_change import StageChange
from app.schemas.saved_job import (
    ApplicationSyncItem,
    ManualJobCreate,
    SavedJobUpdate,
)
from app.services import apply_runs, job_links, stage_history, tracker
from app.services.actions import apply as apply_actions
from app.services.actions.base import Ctx
from app.services.email_review import apply_event, auto_apply, undo_event
from app.services.saved_jobs import (
    mark_applied,
    save_manual_job,
    sync_applications,
    track_applied,
    update_saved_job,
)
from app.services.users import create_user
from tests.test_stage_pipeline_066 import _event, _job, _stage

pytestmark = pytest.mark.asyncio


async def _rows(db, job) -> list[StageChange]:
    return list(
        (
            await db.scalars(
                select(StageChange)
                .where(StageChange.saved_job_id == job.id)
                .order_by(StageChange.at)
            )
        ).all()
    )


async def _only_row(db, job) -> StageChange:
    rows = await _rows(db, job)
    assert len(rows) == 1, [(r.from_name, r.to_name, r.source) for r in rows]
    return rows[0]


# --------------------------------------------------------------------------- #
# The one place: move_job_to_stage
# --------------------------------------------------------------------------- #
async def test_a_real_move_writes_one_row_with_names(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interested.id)
    await tracker.move_job_to_stage(
        db_session, job.id, interview.id, test_user.id, source="you"
    )
    row = await _only_row(db_session, job)
    assert (row.from_stage_id, row.to_stage_id) == (interested.id, interview.id)
    assert (row.from_name, row.to_name, row.source) == (
        "Interested",
        "Interview",
        "you",
    )
    assert row.user_id == test_user.id


async def test_a_move_to_the_same_stage_writes_nothing(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, applied.id)
    await tracker.move_job_to_stage(
        db_session, job.id, applied.id, test_user.id, source="you"
    )
    assert await _rows(db_session, job) == []


async def test_from_no_stage_names_the_first_stage(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, None)
    await tracker.move_job_to_stage(
        db_session, job.id, applied.id, test_user.id, source="you"
    )
    row = await _only_row(db_session, job)
    assert row.from_stage_id is None
    assert row.from_name == "Interested"  # where a job with no stage shows


async def test_an_unknown_source_is_refused(db_session, test_user):
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, None)
    with pytest.raises(ValueError):
        await tracker.move_job_to_stage(
            db_session, job.id, applied.id, test_user.id, source="magic"
        )


async def test_a_renamed_stage_still_reads_as_it_was(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interested.id)
    await tracker.move_job_to_stage(
        db_session, job.id, interview.id, test_user.id, source="you"
    )
    interview.name = "Final round"
    await db_session.flush()
    row = await _only_row(db_session, job)
    assert row.to_name == "Interview"


# --------------------------------------------------------------------------- #
# Each source, through its own caller
# --------------------------------------------------------------------------- #
async def test_board_move_is_you(client, db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    offer = await _stage(db_session, test_user, "Offer")
    job = await _job(db_session, test_user, interested.id)
    body = {"saved_job_id": str(job.id), "stage_id": str(offer.id)}
    r = await client.post("/v1/pipeline-stages/move", json=body)
    assert r.status_code == 200, r.text
    assert (await _only_row(db_session, job)).source == "you"
    # Again: already there, nothing more.
    r = await client.post("/v1/pipeline-stages/move", json=body)
    assert r.status_code == 200
    assert len(await _rows(db_session, job)) == 1


async def test_update_saved_job_is_you_or_undo(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    applied = await _stage(db_session, test_user, "Applied")
    job = await _job(db_session, test_user, interested.id)
    await update_saved_job(
        db_session, job.id, test_user.id, SavedJobUpdate(pipeline_stage_id=applied.id)
    )
    await update_saved_job(  # no move: only a note
        db_session, job.id, test_user.id, SavedJobUpdate(notes="Called them")
    )
    await update_saved_job(
        db_session,
        job.id,
        test_user.id,
        SavedJobUpdate(
            pipeline_stage_id=interested.id, applied_at=None, stage_source="undo"
        ),
    )
    rows = await _rows(db_session, job)
    assert [(r.to_name, r.source) for r in rows] == [
        ("Applied", "you"),
        ("Interested", "undo"),
    ]


async def test_email_scan_move_is_email_with_the_subject(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job, match_evidence="job_url")
    ev.subject = "Next steps"
    await db_session.flush()
    moved = await auto_apply(db_session, test_user.id, [ev])
    assert moved == [ev]
    row = await _only_row(db_session, job)
    assert (row.to_name, row.source, row.detail) == ("Interview", "email", "Next steps")


async def test_approved_email_then_undo(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, job)
    await apply_event(db_session, test_user.id, ev.id)
    await undo_event(db_session, test_user.id, ev.id)
    rows = await _rows(db_session, job)
    assert [(r.from_name, r.to_name, r.source) for r in rows] == [
        ("Interested", "Interview", "email"),
        ("Interview", "Interested", "undo"),
    ]
    assert rows[0].detail == "About your application"


async def test_linked_email_then_wrong_job(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ev = await _event(db_session, test_user, None)
    ev.status = STATUS_UNSAVED  # an update on no saved job yet
    await db_session.flush()
    await job_links.link_event(db_session, test_user.id, ev.id, job.id)
    assert (await _only_row(db_session, job)).source == "email"
    await job_links.unlink_event(db_session, test_user.id, ev.id)
    rows = await _rows(db_session, job)
    assert [(r.to_name, r.source) for r in rows] == [
        ("Interview", "email"),
        ("Interested", "undo"),
    ]


async def test_job_catcher_applied(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    assert await mark_applied(db_session, test_user.id, "", "", saved_job_id=job.id)
    row = await _only_row(db_session, job)
    assert (row.to_name, row.source) == ("Applied", "job_catcher")
    # Sent again (a double click): already Applied, nothing more.
    await track_applied(db_session, test_user.id, "", "", saved_job_id=job.id)
    assert len(await _rows(db_session, job)) == 1


async def test_applied_past_applied_writes_nothing(db_session, test_user):
    interview = await _stage(db_session, test_user, "Interview")
    job = await _job(db_session, test_user, interview.id)
    assert await mark_applied(db_session, test_user.id, "", "", saved_job_id=job.id)
    assert await _rows(db_session, job) == []


async def test_assistant_moves(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    ctx = Ctx(db=db_session, user=test_user, via="app")
    await apply_actions.set_status(
        ctx, apply_actions.StatusIn(job_id=str(job.id), stage="Phone Screen")
    )
    other = await _job(db_session, test_user, interested.id, title="Shift Lead")
    await apply_actions.mark_applied(ctx, apply_actions.JobIn(job_id=str(other.id)))
    assert (await _only_row(db_session, job)).source == "assistant"
    row = await _only_row(db_session, other)
    assert (row.to_name, row.source) == ("Applied", "assistant")


async def test_apply_for_me_sent(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    run = ApplyRun(
        id=uuid.uuid4(), user_id=test_user.id, saved_job_id=job.id, driver="app"
    )
    await apply_runs._end_sent(db_session, run, "Sent.")
    row = await _only_row(db_session, job)
    assert (row.to_name, row.source, row.detail) == (
        "Applied",
        "apply_for_me",
        str(run.id),
    )
    await apply_runs._end_sent(db_session, run, "Sent.")  # again: no move
    assert len(await _rows(db_session, job)) == 1


async def test_sync_matched_and_imported(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    await sync_applications(
        db_session,
        test_user.id,
        [
            ApplicationSyncItem(
                title="Data Analyst", company="Vellacor", stage="Interview"
            ),
            ApplicationSyncItem(
                title="Line Cook",
                company="Brambleworth Bistro",
                stage="Applied",
                url="https://jobs.example.com/brambleworth/7",
            ),
        ],
    )
    row = await _only_row(db_session, job)
    assert (row.to_name, row.source) == ("Interview", "sync")
    made = await db_session.scalar(
        select(StageChange.saved_job_id).where(
            StageChange.user_id == test_user.id,
            StageChange.saved_job_id != job.id,
        )
    )
    imported = await _rows(db_session, type("J", (), {"id": made}))
    assert [(r.from_name, r.to_name, r.source) for r in imported] == [
        (None, "Interested", "job_catcher"),  # saved
        ("Interested", "Applied", "sync"),
    ]


# --------------------------------------------------------------------------- #
# Saving writes the first row
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("origin", "source"),
    [
        (None, "you"),
        ("manual", "you"),
        (ORIGIN_EMAIL, "email"),
        (ORIGIN_EXTENSION, "job_catcher"),
        (ORIGIN_SCOUT, "bot"),
        ("claude", "assistant"),
    ],
)
async def test_saving_writes_the_first_row(db_session, test_user, origin, source):
    sj = await save_manual_job(
        db_session,
        test_user.id,
        ManualJobCreate(
            url="https://jobs.example.com/quillon/42",
            title="Field Technician",
            company="Quillon",
        ),
        origin=origin,
    )
    row = await _only_row(db_session, sj)
    assert (row.from_name, row.to_name, row.source) == (None, "Interested", source)
    # Saved again: the same job, no second "Saved".
    await save_manual_job(
        db_session,
        test_user.id,
        ManualJobCreate(
            url="https://jobs.example.com/quillon/42",
            title="Field Technician",
            company="Quillon",
        ),
        origin=origin,
    )
    assert len(await _rows(db_session, sj)) == 1


# --------------------------------------------------------------------------- #
# Reading it
# --------------------------------------------------------------------------- #
async def test_history_newest_first_with_sentences(client, db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    db_session.add_all(
        [
            StageChange(
                id=uuid.uuid4(),
                user_id=test_user.id,
                saved_job_id=job.id,
                from_name=None,
                to_name="Interested",
                source="job_catcher",
                at=datetime(2026, 12, 1, 15, 0, tzinfo=UTC),
            ),
            StageChange(
                id=uuid.uuid4(),
                user_id=test_user.id,
                saved_job_id=job.id,
                from_name="Applied",
                to_name="Interview",
                source="email",
                detail="Next steps",
                at=datetime(2026, 12, 8, 21, 14, tzinfo=UTC),
            ),
        ]
    )
    await db_session.flush()
    r = await client.get(
        f"/v1/saved-jobs/{job.id}/history", params={"tz": "America/Chicago"}
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert [b["to_name"] for b in body] == ["Interview", "Interested"]
    assert body[0]["source"] == "email"
    assert body[0]["detail"] == "Next steps"
    assert body[0]["sentence"] == (
        "Moved to Interview by an email: “Next steps” · Tue, Dec 8, 3:14 PM"
    )
    assert (
        body[1]["sentence"]
        == "Saved with Job Catcher in Interested · Tue, Dec 1, 9:00 AM"
    )
    assert body[0]["at"].startswith("2026-12-08T21:14")


async def test_history_without_a_zone_is_utc(db_session, test_user):
    job = await _job(db_session, test_user, None)
    db_session.add(
        StageChange(
            id=uuid.uuid4(),
            user_id=test_user.id,
            saved_job_id=job.id,
            from_name="Applied",
            to_name="Interested",
            source="undo",
            at=datetime(2026, 12, 8, 21, 14, tzinfo=UTC),
        )
    )
    await db_session.flush()
    for tz in (None, "Not/AZone", "America", "../etc", ""):
        rows = await stage_history.history(db_session, job.id, test_user.id, tz=tz)
        assert (
            rows[0]["sentence"] == "Moved to Interested by Undo · Tue, Dec 8, 9:14 PM"
        )


async def test_only_the_owner_reads_the_history(client, db_session, test_user):
    other = await create_user(db_session, email="other@test.dev", name="Other")
    theirs = await _job(db_session, other, None)
    applied = await _stage(db_session, other, "Applied")
    await tracker.move_job_to_stage(
        db_session, theirs.id, applied.id, other.id, source="you"
    )
    r = await client.get(f"/v1/saved-jobs/{theirs.id}/history")
    assert r.status_code == 404
    assert "Applied" not in r.text
    r = await client.get(f"/v1/saved-jobs/{uuid.uuid4()}/history")
    assert r.status_code == 404


async def test_a_deleted_stage_still_reads(db_session, test_user):
    interested = await _stage(db_session, test_user, "Interested")
    job = await _job(db_session, test_user, interested.id)
    extra = PipelineStage(
        id=uuid.uuid4(), user_id=test_user.id, name="Coffee chat", sort_order=20
    )
    db_session.add(extra)
    await db_session.flush()
    await tracker.move_job_to_stage(
        db_session, job.id, extra.id, test_user.id, source="you"
    )
    row = await _only_row(db_session, job)
    # The stage goes (its id is let go on Postgres); the name stays.
    row.to_stage_id = None
    await db_session.delete(extra)
    await db_session.flush()
    rows = await stage_history.history(db_session, job.id, test_user.id)
    assert rows[0]["to_name"] == "Coffee chat"
    assert rows[0]["sentence"].startswith("Moved to Coffee chat by you")
