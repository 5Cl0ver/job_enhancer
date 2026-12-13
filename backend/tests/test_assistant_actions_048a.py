"""The assistant's action layer (spec 048 A): every action with its owner
checks and validation, the confirmation flow, the routes, the connector's
new tools, and the migration.

Invented people and companies only; no real database, no live sites.
"""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import HTTPException
from jose import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

import app.mcp_server as mcp_mod
from app.api.v1 import apply as apply_api
from app.models.action_confirmation import ActionConfirmation
from app.models.apply import ProfileFact
from app.models.bots import SiteHealth
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import actions
from app.services import letter_builder as letters
from app.services.actions import confirmations
from app.services.actions.base import Ctx
from app.services.bots import engine as bot_engine
from tests.api.test_scout_tracks import _other_user
from tests.bots.test_engine import Fake, item, make_bot
from tests.test_apply_driver_045 import INFO, STEP_2, _box, _job, _report
from tests.test_mcp_server import _connected_user
from tests.test_migration_email_sync import _alembic, _ok
from tests.test_resume_builder_047b import _setup as _builder_job

ALL = {
    "list_bots",
    "run_bot",
    "stop_bot",
    "bot_results",
    "keep_result",
    "skip_result",
    "match_job",
    "build_resume",
    "approve_resume",
    "build_letter",
    "approve_letter",
    "list_resumes",
    "set_job_resume",
    "start_apply_for_me",
    "apply_status",
    "continue_apply",
    "answer_needs_you",
    "stop_apply",
    "mark_applied",
    "set_status",
    "add_fact",
    "edit_fact",
    "needs_you",
}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    apply_api._limiter.reset()
    launched = []
    monkeypatch.setattr(bot_engine, "launch", launched.append)
    return launched


def _token(**claims) -> str:
    return jwt.encode({"email": "user@test.dev", **claims}, "k", algorithm="HS256")


# What the app's own sign-in carries (a session, no OAuth client).
APP_SESSION = {"Authorization": f"Bearer {_token(session_id='s-1')}"}


@pytest.fixture(autouse=True)
def _signed_in_app(request):
    """Route calls come from the user's app session (the auth dependency is
    overridden in tests; the session check reads the token's claims)."""
    if "client" in request.fixturenames:
        request.getfixturevalue("client").headers.update(APP_SESSION)


def _app(db, user) -> Ctx:
    return Ctx(db=db, user=user, via="app")


def _ai(db, user) -> Ctx:
    return Ctx(db=db, user=user, via="ai")


async def _fails(coro, status: int, words: str = "") -> str:
    with pytest.raises(HTTPException) as caught:
        await coro
    assert caught.value.status_code == status, caught.value.detail
    assert words in str(caught.value.detail)
    return str(caught.value.detail)


async def _track(db, user) -> ResumeTrack:
    t = ResumeTrack(
        id=uuid.uuid4(),
        user_id=user.id,
        name="IT Support",
        target_titles=["IT Support Specialist"],
        key_skills=["Windows"],
        years=3,
    )
    db.add(t)
    await db.commit()
    return t


# --------------------------------------------------------------------------- #
# The registry
# --------------------------------------------------------------------------- #
def test_every_action_is_registered_once_with_its_confirm_rule():
    assert set(actions.ACTIONS) == ALL
    assert actions.needs_confirm() == ["add_fact", "edit_fact", "mark_applied"]


async def test_unknown_action_and_bad_input(db_session, test_user):
    await _fails(actions.call(_app(db_session, test_user), "send_it"), 404)
    # Unknown fields are refused, not ignored.
    await _fails(
        actions.call(_app(db_session, test_user), "list_bots", {"all": True}), 422
    )
    await _fails(
        actions.call(_app(db_session, test_user), "match_job", {"job_id": "nope"}),
        422,
        "valid id",
    )
    await _fails(
        actions.call(
            _app(db_session, test_user),
            "start_apply_for_me",
            {"job_id": "x", "mode": "fast"},
        ),
        422,
    )


# --------------------------------------------------------------------------- #
# FIND: bots, runs, results
# --------------------------------------------------------------------------- #
async def test_bots_run_results_keep_skip(db_session, engine, test_user, _quiet):
    track = await _track(db_session, test_user)
    bot = await make_bot(db_session, test_user, track, name="Help desk near me")
    ctx = _ai(db_session, test_user)

    listed = await actions.call(ctx, "list_bots")
    assert [b["name"] for b in listed["bots"]] == ["Help desk near me"]

    # By name, any case; the run starts in the background only after commit.
    run = await actions.call(ctx, "run_bot", {"bot": "help desk NEAR me"})
    assert run["status"] == "running" and _quiet == []
    await db_session.commit()
    for later in ctx.after_commit:
        later()
    assert _quiet == [uuid.UUID(run["run_id"])]
    await _fails(
        actions.call(_app(db_session, test_user), "run_bot", {"bot": str(bot.id)}), 409
    )

    # The run, as the background would do it, with recorded items.
    src = Fake(
        "remotive",
        [item("remotive", 1), item("remotive", 2, title="IT Support Specialist II")],
    )
    sessions = async_sessionmaker(bind=engine, expire_on_commit=False)
    await bot_engine.execute(
        uuid.UUID(run["run_id"]),
        sessions=sessions,
        feeds={},
        apis=[src],
        client=httpx.AsyncClient(),
    )
    db_session.expunge_all()

    found = await actions.call(ctx, "bot_results", {"bot": "Help desk near me"})
    assert found["run_id"] == run["run_id"] and found["results"]
    first, *rest = found["results"]
    assert first["status"] == "new" and first["can_keep"] and first["why_fit"]

    kept = await actions.call(ctx, "keep_result", {"result_id": first["result_id"]})
    assert kept["saved_job_id"] and kept["already"] is False
    again = await actions.call(ctx, "keep_result", {"result_id": first["result_id"]})
    assert again["already"] is True
    saved = await db_session.get(SavedJob, uuid.UUID(kept["saved_job_id"]))
    assert saved.user_id == test_user.id

    assert rest
    skipped = await actions.call(
        ctx, "skip_result", {"result_id": rest[0]["result_id"]}
    )
    assert skipped["status"] == "passed"
    await _fails(
        actions.call(ctx, "skip_result", {"result_id": rest[0]["result_id"]}), 409
    )

    # A finished run: stopping changes nothing.
    stopped = await actions.call(ctx, "stop_bot", {"run_id": run["run_id"]})
    assert stopped["status"] == "done"
    await _fails(actions.call(ctx, "stop_bot", {"bot": "Help desk near me"}), 409)
    await _fails(actions.call(ctx, "stop_bot", {}), 422)


async def test_stop_a_running_bot_by_name(db_session, test_user):
    track = await _track(db_session, test_user)
    await make_bot(db_session, test_user, track, name="Nights")
    ctx = _ai(db_session, test_user)
    run = await actions.call(ctx, "run_bot", {"bot": "Nights"})
    out = await actions.call(ctx, "stop_bot", {"bot": "Nights"})
    assert out["run_id"] == run["run_id"] and out["status"] == "stopped"


async def test_bots_are_the_owners_only(db_session, test_user):
    other = await _other_user(db_session)
    theirs = await make_bot(db_session, other, await _track(db_session, other))
    ctx = _ai(db_session, test_user)
    await _fails(actions.call(ctx, "run_bot", {"bot": str(theirs.id)}), 404)
    words = await _fails(actions.call(ctx, "run_bot", {"bot": theirs.name}), 404)
    assert "none yet" in words  # their bot isn't listed among the user's
    run = await bot_engine.start_run(db_session, other.id, theirs)
    await db_session.commit()
    await _fails(actions.call(ctx, "stop_bot", {"run_id": str(run.id)}), 404)
    await _fails(actions.call(ctx, "bot_results", {"run_id": str(run.id)}), 404)
    await _fails(
        actions.call(ctx, "keep_result", {"result_id": str(uuid.uuid4())}), 404
    )
    assert (await actions.call(ctx, "list_bots"))["bots"] == []


# --------------------------------------------------------------------------- #
# PREPARE: match, résumé, letter, résumés
# --------------------------------------------------------------------------- #
async def test_match_build_and_approve_a_resume(db_session, test_user):
    sj = await _builder_job(db_session, test_user)
    ctx = _ai(db_session, test_user)
    m = await actions.call(ctx, "match_job", {"job_id": str(sj.id)})
    assert 0 <= m["score"] <= 100 and m["matched"]
    assert m["company"] == "Tailspin Clinics"

    preview = await actions.call(ctx, "build_resume", {"job_id": str(sj.id)})
    assert preview["markdown"] and preview["can_approve"]
    assert preview["after"]["score"] >= preview["before"]["score"]
    await db_session.refresh(sj)
    assert sj.resume_id is None  # a preview saves nothing

    done = await actions.call(ctx, "approve_resume", {"job_id": str(sj.id)})
    await db_session.refresh(sj)
    assert sj.resume_id == uuid.UUID(done["resume_id"])
    # Approving again updates that résumé instead of adding one.
    again = await actions.call(ctx, "approve_resume", {"job_id": str(sj.id)})
    assert again["resume_id"] == done["resume_id"]

    listed = await actions.call(ctx, "list_resumes")
    ids = {r["resume_id"] for r in listed["resumes"]}
    assert done["resume_id"] in ids and len(ids) == 2

    # Back to the usual résumé, and to the built one again.
    out = await actions.call(ctx, "set_job_resume", {"job_id": str(sj.id)})
    assert out["resume_id"] is None and out["usual"] is True
    out = await actions.call(
        ctx, "set_job_resume", {"job_id": str(sj.id), "resume_id": done["resume_id"]}
    )
    assert out["resume_id"] == done["resume_id"]


async def test_match_with_no_master_says_so(db_session, test_user):
    sj = await _job(db_session, test_user)
    m = await actions.call(
        _ai(db_session, test_user), "match_job", {"job_id": str(sj.id)}
    )
    assert m["score"] is None and m["no_posting"] is True


async def test_prepare_is_the_owners_only(db_session, test_user):
    other = await _other_user(db_session)
    theirs = await _builder_job(db_session, other)
    their_resume = await db_session.scalar(
        select(Resume).where(Resume.user_id == other.id)
    )
    mine = await _job(db_session, test_user)
    ctx = _ai(db_session, test_user)
    for name in ("match_job", "build_resume", "approve_resume", "build_letter"):
        await _fails(actions.call(ctx, name, {"job_id": str(theirs.id)}), 404)
    await _fails(
        actions.call(
            ctx,
            "set_job_resume",
            {"job_id": str(mine.id), "resume_id": str(their_resume.id)},
        ),
        404,
    )
    names = [
        r["filename"] for r in (await actions.call(ctx, "list_resumes"))["resumes"]
    ]
    assert "master.pdf" not in names


async def test_build_and_approve_a_letter(db_session, test_user):
    sj = await _builder_job(db_session, test_user)
    ctx = _ai(db_session, test_user)
    # No pieces yet: a preview, but nothing to approve.
    empty = await actions.call(ctx, "build_letter", {"job_id": str(sj.id)})
    assert empty["can_approve"] is False
    await _fails(actions.call(ctx, "approve_letter", {"job_id": str(sj.id)}), 422)

    await letters.add(
        db_session,
        test_user.id,
        kind="hook",
        text="I keep a clinic's laptops and printers working so nurses never wait.",
    )
    await letters.add(
        db_session,
        test_user.id,
        kind="story",
        text="At Fernbrook Dental I moved 40 desks to Windows 11 over two weekends.",
    )
    await db_session.commit()
    preview = await actions.call(
        ctx, "build_letter", {"job_id": str(sj.id), "hello_name": "Dana Okafor"}
    )
    assert "Fernbrook Dental" in preview["text"] and preview["can_approve"]
    done = await actions.call(ctx, "approve_letter", {"job_id": str(sj.id)})
    await db_session.refresh(sj)
    assert sj.cover_letter_id == uuid.UUID(done["letter_id"])


# --------------------------------------------------------------------------- #
# APPLY: Apply for me, never the final check
# --------------------------------------------------------------------------- #
async def test_apply_for_me_start_to_needs_you_and_stop(client, db_session, test_user):
    sj = await _job(db_session, test_user, letter=True)
    ctx = _ai(db_session, test_user)
    assert (await actions.call(ctx, "apply_status"))["run_id"] is None

    run = await actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)})
    assert run["status"] == "prepare" and run["job"]["job_id"] == str(sj.id)
    assert run["files"]["letter"] and "OK" in run["next"]
    await db_session.commit()
    # One at a time.
    words = await _fails(
        actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)}), 409
    )
    assert "Platform Engineer" in words

    run = await actions.call(ctx, "continue_apply", {})
    assert run["status"] == "filling"
    await db_session.commit()
    await _fails(actions.call(ctx, "continue_apply", {}), 409, "Nothing is waiting")

    # Job Catcher reports a step with a box only the user can answer.
    boxes = [*INFO, _box("Phone", "", required=True)]
    r = await _report(client, run["run_id"], boxes=boxes, resume="attached")
    assert r.json()["status"] == "needs_you"
    status = await actions.call(ctx, "apply_status", {"run_id": run["run_id"]})
    assert [n["q"] for n in status["needs"]] == ["Phone"]
    await _fails(actions.call(ctx, "continue_apply", {}), 409, "answer")

    run = await actions.call(
        ctx,
        "answer_needs_you",
        {"answers": [{"question": "Phone", "answer": "555-0142"}]},
    )
    assert run["status"] == "filling"
    await db_session.commit()

    run = await actions.call(ctx, "stop_apply", {})
    assert run["status"] == "stopped"
    await _fails(actions.call(ctx, "stop_apply", {}), 404)


async def test_an_ai_never_oks_the_final_check(client, db_session, test_user):
    sj = await _job(db_session, test_user, letter=True)
    ctx = _ai(db_session, test_user)
    run = await actions.call(
        ctx, "start_apply_for_me", {"job_id": str(sj.id), "mode": "keep"}
    )
    await actions.call(ctx, "continue_apply", {"run_id": run["run_id"]})
    await db_session.commit()
    await _report(client, run["run_id"], resume="attached", cover_letter="attached")
    r = await _report(
        client,
        run["run_id"],
        step="Review",
        boxes=[_box("Why us?", "I like the team.", **{"from": "saved"})],
        url=STEP_2,
        final=True,
    )
    assert r.json()["status"] == "final_check"
    words = await _fails(actions.call(ctx, "continue_apply", {}), 409)
    assert "Submit yourself" in words
    status = await actions.call(ctx, "apply_status", {})
    assert status["status"] == "final_check" and status["checklist"]


async def test_apply_is_the_owners_only(db_session, test_user):
    other = await _other_user(db_session)
    theirs = await _job(db_session, other, letter=True)
    ctx = _ai(db_session, test_user)
    await _fails(
        actions.call(ctx, "start_apply_for_me", {"job_id": str(theirs.id)}), 404
    )
    from app.services import apply_driver

    run = await apply_driver.start(db_session, other, theirs.id)
    await db_session.commit()
    for name in ("apply_status", "continue_apply", "stop_apply"):
        await _fails(actions.call(ctx, name, {"run_id": str(run.id)}), 404)
    await _fails(
        actions.call(
            ctx,
            "answer_needs_you",
            {"run_id": str(run.id), "answers": [{"question": "a", "answer": "b"}]},
        ),
        404,
    )


async def test_set_status_and_applied_is_the_users_word(db_session, test_user):
    sj = await _job(db_session, test_user)
    # An AI's Applied waits for the user's OK, as mark_applied does.
    asked = await actions.call(
        _ai(db_session, test_user),
        "set_status",
        {"job_id": str(sj.id), "stage": "applied"},
    )
    assert asked["needs_confirm"] and asked["action"] == "mark_applied"
    await db_session.refresh(sj)
    assert sj.applied_at is None
    out = await actions.call(
        _ai(db_session, test_user),
        "set_status",
        {"job_id": str(sj.id), "stage": "interview"},
    )
    assert out["stage"] == "Interview"
    await _fails(
        actions.call(
            _ai(db_session, test_user),
            "set_status",
            {"job_id": str(sj.id), "stage": "Hired somewhere"},
        ),
        404,
        "Your stages",
    )
    # The user in the app may.
    out = await actions.call(
        _app(db_session, test_user),
        "set_status",
        {"job_id": str(sj.id), "stage": "Applied"},
    )
    assert out["applied_at"]


# --------------------------------------------------------------------------- #
# Confirmations
# --------------------------------------------------------------------------- #
async def test_mark_applied_waits_for_the_users_ok(client, db_session, test_user):
    sj = await _job(db_session, test_user)
    ctx = _ai(db_session, test_user)
    asked = await actions.call(ctx, "mark_applied", {"job_id": str(sj.id)})
    assert asked["needs_confirm"] is True and asked["status"] == "pending"
    assert asked["summary"] == "Mark Platform Engineer at Northwind Labs as applied"
    assert "Nothing has happened yet" in asked["next"]
    await db_session.commit()
    await db_session.refresh(sj)
    assert sj.applied_at is None  # nothing happened

    # Asking again is the same request.
    again = await actions.call(ctx, "mark_applied", {"job_id": str(sj.id)})
    assert again["confirm_id"] == asked["confirm_id"]
    await db_session.commit()

    pending = (await client.get("/v1/actions/pending")).json()
    assert [p["confirm_id"] for p in pending] == [asked["confirm_id"]]
    assert pending[0]["summary"] == asked["summary"]

    r = await client.post(
        f"/v1/actions/confirm/{asked['confirm_id']}", json={"via": "phone"}
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "done" and r.json()["result"]["applied_at"]
    await db_session.refresh(sj)
    applied_at = sj.applied_at
    assert applied_at is not None

    # A second tap runs nothing.
    r = await client.post(f"/v1/actions/confirm/{asked['confirm_id']}")
    assert r.status_code == 200 and r.json()["already"] is True
    row = await db_session.get(ActionConfirmation, uuid.UUID(asked["confirm_id"]))
    await db_session.refresh(row)
    assert (row.status, row.via) == ("done", "phone") and row.confirmed_at
    assert (await client.get("/v1/actions/pending")).json() == []


async def test_decline_and_expiry_keep_the_row(client, db_session, test_user):
    sj = await _job(db_session, test_user)
    ctx = _ai(db_session, test_user)
    no = await actions.call(ctx, "mark_applied", {"job_id": str(sj.id)})
    await db_session.commit()
    r = await client.post(f"/v1/actions/decline/{no['confirm_id']}")
    assert r.status_code == 200 and r.json()["status"] == "declined"
    r = await client.post(f"/v1/actions/confirm/{no['confirm_id']}")
    assert r.status_code == 409
    await db_session.refresh(sj)
    assert sj.applied_at is None

    late = await actions.call(ctx, "add_fact", {"question": "Q?", "answer": "A"})
    assert late["confirm_id"] != no["confirm_id"]
    row = await db_session.get(ActionConfirmation, uuid.UUID(late["confirm_id"]))
    row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    r = await client.post(f"/v1/actions/confirm/{late['confirm_id']}")
    assert r.status_code == 410
    await db_session.refresh(row)
    assert row.status == "expired"
    assert await db_session.scalar(select(ProfileFact)) is None
    statuses = {r.status for r in await db_session.scalars(select(ActionConfirmation))}
    assert statuses == {"declined", "expired"}  # the audit log keeps both


async def test_only_the_owner_confirms_and_never_an_ai(client, db_session, test_user):
    other = await _other_user(db_session)
    theirs = await _job(db_session, other)
    asked = await actions.call(
        _ai(db_session, other), "mark_applied", {"job_id": str(theirs.id)}
    )
    await db_session.commit()
    # The test user can't see, confirm or decline another user's request.
    assert (await client.get("/v1/actions/pending")).json() == []
    for verb in ("confirm", "decline"):
        r = await client.post(f"/v1/actions/{verb}/{asked['confirm_id']}")
        assert r.status_code == 404
    # The owner's AI can't confirm its own request.
    await _fails(
        confirmations.confirm(_ai(db_session, other), uuid.UUID(asked["confirm_id"])),
        403,
    )
    await _fails(
        confirmations.decline(_ai(db_session, other), uuid.UUID(asked["confirm_id"])),
        403,
    )
    # Nor through the route with anything but the app's own session: a
    # connector's token (client_id), a token with no session, an unreadable
    # one, or none at all.
    for token in (
        _token(session_id="s-1", client_id="connector"),
        _token(),
        "not-a-token",
    ):
        r = await client.get(
            "/v1/actions/pending", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 403, token
    del client.headers["Authorization"]
    assert (await client.get("/v1/actions/pending")).status_code == 403
    client.headers.update(APP_SESSION)
    # Only from the app, the panel or the phone.
    r = await client.post(
        f"/v1/actions/confirm/{asked['confirm_id']}", json={"via": "ai"}
    )
    assert r.status_code == 422
    await db_session.refresh(theirs)
    assert theirs.applied_at is None


async def test_a_confirmed_action_that_fails_does_nothing(
    client, db_session, test_user
):
    sj = await _job(db_session, test_user)
    asked = await actions.call(
        _ai(db_session, test_user), "mark_applied", {"job_id": str(sj.id)}
    )
    await db_session.delete(sj)
    await db_session.commit()
    pending = (await client.get("/v1/actions/pending")).json()
    assert pending[0]["summary"].startswith("Can't be done any more")
    r = await client.post(f"/v1/actions/confirm/{asked['confirm_id']}")
    assert r.status_code == 404
    row = await db_session.get(ActionConfirmation, uuid.UUID(asked["confirm_id"]))
    await db_session.refresh(row)
    assert row.status == "confirmed"  # OK'd, never done


async def test_a_changed_payload_is_never_run(client, db_session, test_user):
    sj = await _job(db_session, test_user)
    other_job = await _job(db_session, test_user)
    asked = await actions.call(
        _ai(db_session, test_user), "mark_applied", {"job_id": str(sj.id)}
    )
    row = await db_session.get(ActionConfirmation, uuid.UUID(asked["confirm_id"]))
    row.payload = {"job_id": str(other_job.id)}
    await db_session.commit()
    r = await client.post(f"/v1/actions/confirm/{asked['confirm_id']}")
    assert r.status_code == 409
    await db_session.refresh(other_job)
    assert other_job.applied_at is None


async def test_facts_are_added_and_changed_only_after_the_ok(
    client, db_session, test_user
):
    ctx = _ai(db_session, test_user)
    asked = await actions.call(
        ctx, "add_fact", {"question": "Earliest start date?", "answer": "June 1"}
    )
    await db_session.commit()
    assert await db_session.scalar(select(ProfileFact)) is None
    r = await client.post(f"/v1/actions/confirm/{asked['confirm_id']}")
    assert r.status_code == 200, r.text
    fact = await db_session.scalar(select(ProfileFact))
    assert (fact.question, fact.answer) == ("Earliest start date?", "June 1")

    change = await actions.call(
        ctx, "edit_fact", {"fact_id": str(fact.id), "answer": "July 15"}
    )
    assert change["summary"] == (
        'Change "Earliest start date?" from "June 1" to "July 15"'
    )
    await db_session.commit()
    await db_session.refresh(fact)
    assert fact.answer == "June 1"
    await client.post(f"/v1/actions/confirm/{change['confirm_id']}")
    await db_session.refresh(fact)
    assert fact.answer == "July 15"

    # Another user's fact can't even be asked about.
    other = await _other_user(db_session)
    theirs = ProfileFact(user_id=other.id, question="Q", answer="A")
    db_session.add(theirs)
    await db_session.commit()
    await _fails(
        actions.call(ctx, "edit_fact", {"fact_id": str(theirs.id), "answer": "B"}),
        404,
    )
    # The user in the app adds a fact straight away (the app already asked).
    out = await actions.call(
        _app(db_session, test_user),
        "add_fact",
        {"question": "Willing to travel?", "answer": "Yes, 25%"},
    )
    assert out["fact_id"]


async def test_too_many_waiting(db_session, test_user, monkeypatch):
    monkeypatch.setattr(confirmations, "MAX_PENDING", 2)
    ctx = _ai(db_session, test_user)
    for n in range(2):
        await actions.call(ctx, "add_fact", {"question": f"Q{n}?", "answer": "A"})
    await _fails(actions.call(ctx, "add_fact", {"question": "Q9?", "answer": "A"}), 429)


# --------------------------------------------------------------------------- #
# Needs you, across features
# --------------------------------------------------------------------------- #
async def test_needs_you_lists_everything_waiting(client, db_session, test_user):
    ctx = _ai(db_session, test_user)
    assert (await actions.call(ctx, "needs_you"))["items"] == []

    sj = await _job(db_session, test_user, letter=True)
    await actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)})
    await actions.call(ctx, "add_fact", {"question": "Shift?", "answer": "Days"})
    db_session.add(
        SiteHealth(
            user_id=test_user.id,
            site="indeed",
            status="needs_you",
            problem="A check is showing",
            waiting_since=datetime.now(UTC),
        )
    )
    # A board's check is listed only with "Job boards in your browser" on (082).
    test_user.browser_boards = True
    await db_session.commit()
    got = await actions.call(ctx, "needs_you")
    kinds = [i["kind"] for i in got["items"]]
    assert kinds == ["apply", "site_check", "confirm"]
    assert "Northwind Labs" in got["items"][0]["title"]
    assert got["items"][2]["title"] == 'Remember "Shift?": "Days"'


# --------------------------------------------------------------------------- #
# The connector's tools
# --------------------------------------------------------------------------- #
async def test_tools_are_registered_and_existing_ones_kept():
    names = {t.name for t in await mcp_mod.mcp.list_tools()}
    new = {t.__name__ for t in mcp_mod.ASSISTANT_TOOLS}
    assert new <= names and len(new) == 22
    assert {"set_status", "get_job", "get_apply_brief", "save_job"} <= names
    # No tool confirms, declines or submits anything.
    assert not any(
        word in n for n in names for word in ("confirm", "decline", "submit")
    )
    for d in mcp_mod.assistant_tool_descriptions():
        assert len(d["description"]) > 40, d["name"]


async def test_tools_end_to_end_with_a_connected_user(engine, monkeypatch):
    maker = await _connected_user(engine, monkeypatch, email="pat@example.com")
    job = await mcp_mod.save_job(
        title="Help Desk Analyst",
        company="Bramblewood Health",
        apply_url="https://jobs.example.com/bramblewood/12",
        description="Windows, Active Directory and ticketing. " * 10,
    )
    asked = await mcp_mod.mark_applied(job["job_id"])
    assert asked["needs_confirm"] is True
    assert "Help Desk Analyst at Bramblewood Health" in asked["summary"]
    fact = await mcp_mod.add_fact("Notice period?", "Two weeks")
    assert fact["needs_confirm"] is True

    waiting = await mcp_mod.needs_you()
    assert [i["kind"] for i in waiting["items"]] == ["confirm", "confirm"]

    async with maker() as s:
        user = await s.scalar(select(User).where(User.email == "pat@example.com"))
        sj = await s.get(SavedJob, uuid.UUID(job["job_id"]))
        assert sj.applied_at is None
        assert await s.scalar(select(ProfileFact)) is None
        rows = list(await s.scalars(select(ActionConfirmation)))
        assert {r.status for r in rows} == {"pending"}
        assert all(r.user_id == user.id for r in rows)

    m = await mcp_mod.match_job(job["job_id"])
    assert m["no_master"] is True
    assert (await mcp_mod.list_bots()) == {"bots": []}
    assert (await mcp_mod.apply_status())["run_id"] is None
    # Errors come back as plain tool errors.
    with pytest.raises(ValueError, match="No bot named"):
        await mcp_mod.run_bot("Nightly")
    with pytest.raises(ValueError, match="isn't yours"):
        await mcp_mod.build_resume(str(uuid.uuid4()))


# --------------------------------------------------------------------------- #
# Migration c4e5f6a7b8d0 (temp SQLite file + offline Postgres SQL)
# --------------------------------------------------------------------------- #
PREV, HEAD = "c5e7a9b1d3f6", "c4e5f6a7b8d0"


def test_migration_round_trip(tmp_path):
    import sqlite3

    db = tmp_path / "actions.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO users VALUES ('u1');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    con.execute(
        "INSERT INTO action_confirmations (id, user_id, action, payload_hash,"
        " payload, expires_at) VALUES ('c1', 'u1', 'mark_applied', 'h', '{}',"
        " '2026-11-30 10:30:00')"
    )
    status, created = con.execute(
        "SELECT status, created_at FROM action_confirmations"
    ).fetchone()
    assert status == "pending" and created
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "action_confirmations" not in tables
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE action_confirmations" in up
    assert "REFERENCES users (id) ON DELETE CASCADE" in up
    assert "ix_action_confirmations_user_id" in up
    assert "ALTER TABLE action_confirmations ENABLE ROW LEVEL SECURITY" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE action_confirmations" in down


# --------------------------------------------------------------------------- #
# Review fixes: an AI's answers, Applied by the old tool, fact cards
# --------------------------------------------------------------------------- #
async def _needs_you_run(client, db_session, test_user, *boxes):
    sj = await _job(db_session, test_user, letter=True)
    ctx = _ai(db_session, test_user)
    run = await actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)})
    await actions.call(ctx, "continue_apply", {})
    await db_session.commit()
    r = await _report(client, run["run_id"], boxes=[*INFO, *boxes], resume="attached")
    assert r.json()["status"] == "needs_you", r.text
    return run["run_id"]


async def test_an_ai_answers_only_open_needs_and_never_personal_ones(
    client, db_session, test_user
):
    rid = await _needs_you_run(
        client,
        db_session,
        test_user,
        _box("Phone", "", required=True),
        _box("Gender", "", required=True),
    )
    ctx = _ai(db_session, test_user)
    # A personal (self-ID) question: only the user answers it.
    await _fails(
        actions.call(
            ctx,
            "answer_needs_you",
            {"answers": [{"question": "Gender", "answer": "Female"}]},
        ),
        403,
        "Only the user",
    )
    # A box the run isn't waiting on (here, one already filled).
    await _fails(
        actions.call(
            ctx,
            "answer_needs_you",
            {"answers": [{"question": "First name", "answer": "Jo"}]},
        ),
        409,
        "isn't waiting",
    )
    run = await actions.call(
        ctx,
        "answer_needs_you",
        {"answers": [{"question": "phone", "answer": "555-0142"}]},
    )
    assert run["status"] == "filling"
    from app.models.apply import ApplyRun

    row = await db_session.get(ApplyRun, uuid.UUID(rid))
    await db_session.refresh(row)
    (fix,) = row.fixes
    # The run's own question, never saved for next time, marked as the AI's.
    assert (fix["q"], fix["to"], fix["keep"], fix["by"]) == (
        "Phone",
        "555-0142",
        False,
        "ai",
    )
    # Not waiting on the user any more: nothing an AI can answer.
    await db_session.commit()
    await _fails(
        actions.call(
            ctx,
            "answer_needs_you",
            {"answers": [{"question": "Phone", "answer": "555-0199"}]},
        ),
        409,
    )


async def test_the_user_in_the_app_still_fixes_any_box(client, db_session, test_user):
    rid = await _needs_you_run(
        client, db_session, test_user, _box("Gender", "", required=True)
    )
    run = await actions.call(
        _app(db_session, test_user),
        "answer_needs_you",
        {"run_id": rid, "answers": [{"question": "Gender", "answer": "Female"}]},
    )
    assert run["status"] == "filling"


async def test_answers_refuse_a_run_claude_drives(db_session, test_user):
    from app.services import apply_runs

    sj = await _job(db_session, test_user)
    run = await apply_runs.create_run(db_session, test_user, sj.id)
    await db_session.commit()
    await _fails(
        actions.call(
            _ai(db_session, test_user),
            "answer_needs_you",
            {"run_id": str(run.id), "answers": [{"question": "a", "answer": "b"}]},
        ),
        409,
        "run by Claude",
    )


def test_the_final_check_flags_a_personal_box_an_ai_filled():
    from app.services import apply_driver as drv

    sheet = {
        "steps": [
            {
                "key": "eeo",
                "title": "Voluntary questions",
                "rows": [
                    {"q": "Gender", "a": "Female"},
                    {"q": "Phone", "a": "555-0142"},
                ],
            }
        ]
    }
    # The user's settings say Job Catcher may answer it (on, any choice).
    profile = {"sensitive_answers": {"gender": {"on": True, "choices": []}}}
    by_user = [{"step": "eeo", "q": "Gender", "to": "Female", "status": "done"}]
    by_ai = [{**by_user[0], "by": "ai"}]
    phone_ai = [{"step": "eeo", "q": "Phone", "to": "555-0142", "by": "ai"}]

    def flagged(fixes):
        items = drv.final_checklist(sheet, fixes, {}, profile)
        return next(i for i in items if i["key"] == "sensitive")["boxes"]

    assert flagged(by_user) == []
    assert [b["q"] for b in flagged(by_ai)] == ["Gender"]
    assert flagged(phone_ai) == []  # not a personal question


async def test_old_set_status_tool_asks_before_applied(engine, monkeypatch):
    maker = await _connected_user(engine, monkeypatch, email="lee@example.com")
    job = await mcp_mod.save_job(
        title="Field Technician",
        company="Copperline Utilities",
        apply_url="https://jobs.example.com/copperline/4",
    )
    moved = await mcp_mod.set_status(job["job_id"], "Interview")
    assert moved["stage"] == "Interview" and moved["title"] == "Field Technician"
    asked = await mcp_mod.set_status(job["job_id"], "applied")
    assert asked["needs_confirm"] is True and asked["action"] == "mark_applied"
    async with maker() as s:
        sj = await s.get(SavedJob, uuid.UUID(job["job_id"]))
        assert sj.applied_at is None
    with pytest.raises(ValueError, match="No stage named"):
        await mcp_mod.set_status(job["job_id"], "Hired")


async def test_claudes_own_apply_flow_still_marks_applied(db_session, test_user):
    """Apply with Claude's "I sent it" (finish_apply / mark_sent) moves the job
    to Applied itself, as before: the user pressed Submit."""
    from app.models.apply import APPLY_SUBMITTING
    from app.services import apply_runs

    sj = await _job(db_session, test_user)
    run = await apply_runs.create_run(db_session, test_user, sj.id)
    run.status = APPLY_SUBMITTING
    run.review = {"decision": "submit"}
    await db_session.commit()
    await apply_runs.mark_sent(db_session, test_user.id, run.id, "You sent it.")
    await db_session.commit()
    await db_session.refresh(sj)
    assert sj.applied_at is not None
    assert await db_session.scalar(select(ActionConfirmation)) is None


async def test_fact_cards_show_every_word_and_a_change(db_session, test_user):
    ctx = _ai(db_session, test_user)
    long = "Weekdays after 3 pm, " + "and every other weekend " * 6 + "too"
    asked = await actions.call(
        ctx, "add_fact", {"question": "When can you work?", "answer": long}
    )
    assert asked["summary"] == f'Remember "When can you work?": "{long}"'
    db_session.add(
        ProfileFact(
            user_id=test_user.id, question="Earliest start date?", answer="June 1"
        )
    )
    await db_session.commit()
    asked = await actions.call(
        ctx, "add_fact", {"question": "earliest start date?", "answer": "July 15"}
    )
    assert asked["summary"] == (
        'Change "Earliest start date?" from "June 1" to "July 15"'
    )
