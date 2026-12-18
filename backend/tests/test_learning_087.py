"""Answer anywhere, learning (spec 087 PR 4: T404 T405 T407 T409 T410).

- "Use it" links the two wordings (``same`` by ``you``). A link from an AI
  card, or from a card at a likeness under 0.50, links only after a second
  "Use it" on another site (FR-8).
- "Not the same question" blocks the pair for good and takes the wording
  off that field, so the new answer is kept as its own.
- Changing a filled value makes the pair card-only (never a fill again,
  still a card).
- Typing into a missed box the same non-trivial answer as a past one makes
  a soft link: a card next time, never a fill.
- Read-back never overwrites a profile value; only the user's own tap on
  "Update your profile?" / "Use this new answer everywhere?" does.
- Shared links: only sanitized wordings 3+ people linked with no "not the
  same"; they only raise a miss to a card; a value planted in a wording is
  never shared.
- Every new per-user row is in the export and goes with the account.
- Saved jobs and résumés are untouched by a whole teach-and-fill run.

No test reaches NVIDIA: the AI is off for the user here (``ai_on`` false).
"""

import hashlib
import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import delete, select, text

from app.api.v1 import answer_once as api
from app.config import settings
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.profile import answer_once as svc
from app.profile import learning, shared_pairs, switch, write
from app.profile.clean import clean_question
from app.profile.models import (
    ProfileAnswer,
    ProfileMeaningPair,
    ProfileWording,
    SharedMeaningPair,
    SharedMeaningVote,
)
from app.services.users import create_user, soft_delete_user

URL = "/v1/answers/answer-once"
VERDICT = URL + "/verdict"
TYPED = URL + "/typed"
EDITED = URL + "/edited"
UPDATE = URL + "/update-answer"
SITE_A = "jobs.alpha-hire.example"
SITE_B = "careers.beta-works.example"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    api._limiter.reset()
    svc._PAST_CACHE.clear()
    monkeypatch.setattr(settings, "admin_email", "user@test.dev")


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    test_user.smart_boost = False
    await db_session.commit()
    return test_user


async def teach(db, user, wording, value, *, kind="radio", options=("Yes", "No")):
    (res,) = await write.save_form_answers(
        db,
        user.id,
        [
            write.FormAnswer(
                wording=wording,
                kind=kind,
                value=value,
                options=list(options) if options else None,
            )
        ],
        site=SITE_A,
    )
    assert res.error is None, res
    await db.commit()
    return res.field_key


def box(id, question, kind="radio", options=("Yes", "No")):
    return {"id": id, "question": question, "kind": kind, "options": list(options)}


async def rules(client, *boxes) -> dict:
    r = await client.post(URL, json={"boxes": list(boxes)})
    assert r.status_code == 200, r.text
    return {b["box"]: b for b in r.json()["boxes"]}


async def say(client, **body) -> dict:
    r = await client.post(VERDICT, json=body)
    assert r.status_code == 200, r.text
    return r.json()


FRESH = {"populate_existing": True}


async def pair(db, user_id, question, field_key) -> ProfileMeaningPair | None:
    return await db.scalar(
        select(ProfileMeaningPair)
        .where(
            ProfileMeaningPair.user_id == user_id,
            ProfileMeaningPair.cleaned_question == clean_question(question),
            ProfileMeaningPair.field_key == field_key,
        )
        .execution_options(**FRESH)
    )


async def linked_to(db, user_id, question) -> tuple[str, str] | None:
    w = await db.scalar(
        select(ProfileWording)
        .where(
            ProfileWording.user_id == user_id,
            ProfileWording.cleaned == clean_question(question),
        )
        .execution_options(**FRESH)
    )
    if w is None:
        return None
    return w.field_key, w.linked_by


async def _saved_job(db, user, company, title="Engineer"):
    listing = JobListing(
        title=title,
        company=company,
        source="manual",
        external_id=f"x-{company}",
        location="Remote",
        apply_url="https://example.com/apply",
        content_hash=f"h-{company}".ljust(64, "0"),
        title_normalized=title.lower(),
        company_normalized=company.lower(),
    )
    db.add(listing)
    await db.flush()
    job = SavedJob(user_id=user.id, job_listing_id=listing.id)
    db.add(job)
    await db.commit()
    return job


RELOCATE = "Are you open to relocating?"
MOVE = "Would you consider moving to another city?"


# ── T404: Use it ──────────────────────────────────────────────────────────
async def test_use_it_on_a_rules_card_links_the_wording(client, on, db_session):
    key = await teach(db_session, on, RELOCATE, "Yes")
    out = await say(
        client,
        question=MOVE,
        field_key=key,
        verdict="same",
        by="you",
        site=SITE_B,
        score=0.72,
        past_wording=RELOCATE,
    )
    assert out["ok"] and out["linked"] is True
    p = await pair(db_session, on.id, MOVE, key)
    assert (p.verdict, p.by, p.confirmations, p.from_ai) == ("same", "you", 1, False)
    assert await linked_to(db_session, on.id, MOVE) == (key, "you")


@pytest.mark.parametrize("weak", [{"from_ai": True}, {"score": 0.31}])
async def test_a_weak_link_needs_a_second_use_it_on_another_site(
    client, on, db_session, weak
):
    key = await teach(db_session, on, RELOCATE, "Yes")
    body = dict(question=MOVE, field_key=key, verdict="same", by="you", **weak)
    first = await say(client, site=SITE_B, **body)
    assert first["ok"] and first["linked"] is False
    p = await pair(db_session, on.id, MOVE, key)
    assert (p.verdict, p.by, p.confirmations) == ("same", "you", 1)
    assert await linked_to(db_session, on.id, MOVE) is None
    # The same site again is not a second confirmation.
    again = await say(client, site=SITE_B, **body)
    assert again["linked"] is False
    assert await linked_to(db_session, on.id, MOVE) is None
    # Another site is.
    second = await say(client, site=SITE_A, **body)
    assert second["linked"] is True
    p = await pair(db_session, on.id, MOVE, key)
    assert p.confirmations == 3 and len(p.confirm_sites) == 2
    assert all(SITE_A not in s and SITE_B not in s for s in p.confirm_sites)
    assert await linked_to(db_session, on.id, MOVE) == (key, "you")


# ── T404: Not the same question ───────────────────────────────────────────
async def test_not_the_same_blocks_the_pair_and_frees_the_wording(
    client, on, db_session
):
    key = await teach(db_session, on, RELOCATE, "Yes")
    # An AI link first (a kept meaning fill): the wording points at the field.
    await say(client, question=MOVE, field_key=key, verdict="same", by="ai")
    assert await linked_to(db_session, on.id, MOVE) == (key, "ai")
    out = await say(
        client,
        question=MOVE,
        field_key=key,
        verdict="different",
        by="you",
        site=SITE_B,
        past_wording=RELOCATE,
    )
    assert out["ok"]
    p = await pair(db_session, on.id, MOVE, key)
    assert (p.verdict, p.by) == ("different", "you")
    assert await linked_to(db_session, on.id, MOVE) is None
    # Never offered for that question again.
    got = await rules(client, box("b1", MOVE))
    assert got["b1"]["decision"] == "none"
    # The answer the user types now is kept as a new custom answer.
    new_key = await teach(db_session, on, MOVE, "No")
    assert new_key != key
    assert await _profile_value(db_session, on.id, key) == "Yes"


# ── T404: an edit after a fill ────────────────────────────────────────────
async def test_an_edit_after_a_fill_makes_the_pair_card_only(client, on, db_session):
    key = await teach(db_session, on, RELOCATE, "Yes")
    await say(client, question=MOVE, field_key=key, verdict="same", by="you", score=0.9)
    assert await linked_to(db_session, on.id, MOVE) == (key, "you")
    r = await client.post(EDITED, json={"question": MOVE})
    assert r.status_code == 200 and r.json()["card_only"] == 1
    p = await pair(db_session, on.id, MOVE, key)
    assert p.card_only is True and (p.verdict, p.by) == ("same", "you")
    # It no longer fills through the link…
    assert await linked_to(db_session, on.id, MOVE) is None
    # …but it is still a card.
    got = await rules(client, box("b1", MOVE))
    assert got["b1"]["decision"] == "card" and "card_only" in got["b1"]["why"]
    assert got["b1"]["field_key"] == key


async def test_an_edit_with_no_pair_changes_nothing(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    r = await client.post(EDITED, json={"question": MOVE})
    assert r.json()["card_only"] == 0
    assert (
        await db_session.scalar(
            select(ProfileMeaningPair).where(ProfileMeaningPair.user_id == on.id)
        )
        is None
    )


# ── T404: the implicit soft link ──────────────────────────────────────────
REMOTE = "Which locations are you open to working from?"
REMOTE_NEW = "Where would you be able to work from?"
PLACES = "Anywhere in the Pacific Northwest"


async def typed(client, question, value, kind="text", options=()):
    r = await client.post(
        TYPED,
        json={
            "question": question,
            "kind": kind,
            "options": list(options),
            "value": value,
        },
    )
    assert r.status_code == 200, r.text
    return r.json()


async def test_typing_a_past_answer_into_a_missed_box_makes_a_soft_link(
    client, on, db_session
):
    key = await teach(db_session, on, REMOTE, PLACES, kind="text", options=None)
    got = await rules(client, box("b1", REMOTE_NEW, kind="text", options=()))
    assert got["b1"]["decision"] == "none"
    out = await typed(client, REMOTE_NEW, "  anywhere in the pacific northwest ")
    assert out == {"soft": True}
    p = await pair(db_session, on.id, REMOTE_NEW, key)
    assert p.soft is True and (p.verdict, p.by) == ("same", "ai")
    # Never linked: never a fill.
    assert await linked_to(db_session, on.id, REMOTE_NEW) is None
    got = await rules(client, box("b1", REMOTE_NEW, kind="text", options=()))
    assert got["b1"]["decision"] == "card" and "soft" in got["b1"]["why"]
    assert got["b1"]["value"] == PLACES


@pytest.mark.parametrize("value", ["Yes", "No", "abc", "Somewhere else entirely"])
async def test_no_soft_link_for_a_trivial_or_different_answer(
    client, on, db_session, value
):
    await teach(db_session, on, REMOTE, PLACES, kind="text", options=None)
    await teach(db_session, on, "Do you like hiking?", "Yes")
    assert (await typed(client, REMOTE_NEW, value)) == {"soft": False}
    assert (
        await db_session.scalar(
            select(ProfileMeaningPair).where(ProfileMeaningPair.user_id == on.id)
        )
        is None
    )


async def test_no_soft_link_for_a_private_question(client, on, db_session):
    await teach(db_session, on, REMOTE, PLACES, kind="text", options=None)
    out = await typed(client, "What is your social security number?", PLACES)
    assert out == {"soft": False}


# ── T405: read-back never overwrites the profile ─────────────────────────
async def _profile_value(db, user_id, key):
    a = await db.scalar(
        select(ProfileAnswer)
        .where(
            ProfileAnswer.user_id == user_id,
            ProfileAnswer.field_key == key,
            ProfileAnswer.forgotten_at.is_(None),
        )
        .execution_options(**FRESH)
    )
    return a.value_text if a else None


async def test_learning_never_overwrites_a_profile_value(client, on, db_session):
    await write.set_answer(
        db_session, on.id, "contact.phone", "503-555-0100", source="you"
    )
    await db_session.commit()
    await typed(client, "Phone number", "503-555-0199")
    await client.post(EDITED, json={"question": "Phone number"})
    await say(
        client,
        question="Phone number",
        field_key="contact.phone",
        verdict="different",
        by="ai",
    )
    assert await _profile_value(db_session, on.id, "contact.phone") == "503-555-0100"


async def test_only_the_users_tap_updates_an_answer(client, on, db_session):
    key = await teach(db_session, on, RELOCATE, "Yes")
    await say(client, question=MOVE, field_key=key, verdict="same", by="you")
    await client.post(EDITED, json={"question": MOVE})
    r = await client.post(
        UPDATE, json={"field_key": key, "question": MOVE, "value": "No", "site": SITE_B}
    )
    assert r.status_code == 200 and r.json()["ok"] is True
    assert await _profile_value(db_session, on.id, key) == "No"
    p = await pair(db_session, on.id, MOVE, key)
    assert p.card_only is False
    assert await linked_to(db_session, on.id, MOVE) == (key, "you")


async def test_update_answer_refuses_a_field_that_isnt_the_users(client, on):
    r = await client.post(
        UPDATE, json={"field_key": "custom.nothere", "question": MOVE, "value": "No"}
    )
    assert r.status_code == 200 and r.json()["ok"] is False


# ── T407: shared pairs ────────────────────────────────────────────────────
SHARED_Q = "Can you start work on short notice?"
SHARED_P = "Are you able to begin immediately?"


async def _people(db, n):
    out = []
    for i in range(n):
        u = await create_user(db, email=f"p{i}@test.dev", name=f"Person {i}")
        out.append(u)
    await db.commit()
    return out


async def test_a_shared_link_needs_three_people_and_only_raises_a_card(on, db_session):
    key = await teach(db_session, on, SHARED_P, "Yes")
    b = svc.Box(id="b1", question=SHARED_Q, kind="radio", options=("Yes", "No"))

    async def decision():
        svc._PAST_CACHE.clear()
        out = await svc.run_rules(db_session, on, [b], ai_on=False)
        return out.boxes[0]

    before = await decision()
    assert before.decision == "none"
    voters = await _people(db_session, 3)
    for u in voters[:2]:
        assert await shared_pairs.vote(db_session, u.id, SHARED_Q, SHARED_P, "same")
    await db_session.commit()
    assert (await decision()).decision == "none"  # two people: not yet
    await shared_pairs.vote(db_session, voters[2].id, SHARED_Q, SHARED_P, "same")
    await db_session.commit()
    got = await decision()
    assert got.decision == "card" and "shared" in got.why
    assert got.field_key == key
    # One "not the same" and it is never offered.
    naysayer = (await _people_more(db_session))[0]
    await shared_pairs.vote(db_session, naysayer.id, SHARED_Q, SHARED_P, "different")
    await db_session.commit()
    assert (await decision()).decision == "none"


async def _people_more(db):
    u = await create_user(db, email="nay@test.dev", name="Nay")
    await db.commit()
    return [u]


async def test_the_shared_row_holds_no_user_and_no_value(on, db_session):
    voters = await _people(db_session, 3)
    for u in voters:
        await shared_pairs.vote(db_session, u.id, SHARED_Q, SHARED_P, "same")
    await db_session.commit()
    row = await db_session.scalar(select(SharedMeaningPair))
    assert row.users == 3 and row.rejects == 0
    dumped = json.dumps(
        {c.name: str(getattr(row, c.name)) for c in SharedMeaningPair.__table__.columns}
    )
    for u in voters:
        assert str(u.id) not in dumped and u.id.hex not in dumped


@pytest.mark.parametrize(
    "wording",
    [
        "Is jane.doe@mail.example still your email?",
        "Can we reach you at 503 555 0100?",
        "Is Zanzibar Quill your full name?",
        "Did you work at Globex Robotics before?",
        "See https://alpha.example/apply for details: willing to relocate?",
        "What is your social security number?",
    ],
)
async def test_a_wording_holding_a_value_is_never_shared(on, db_session, wording):
    await teach(
        db_session,
        on,
        "What name do you go by?",
        "Zanzibar Quill",
        kind="text",
        options=None,
    )
    await _saved_job(db_session, on, "Globex Robotics")
    assert not await shared_pairs.vote(db_session, on.id, wording, SHARED_P, "same")
    assert not await shared_pairs.vote(db_session, on.id, SHARED_P, wording, "same")
    await db_session.commit()
    assert await db_session.scalar(select(SharedMeaningPair)) is None


async def test_use_it_on_a_card_votes_for_a_shared_link(client, on, db_session):
    key = await teach(db_session, on, SHARED_P, "Yes")
    await say(
        client,
        question=SHARED_Q,
        field_key=key,
        verdict="same",
        by="you",
        past_wording=SHARED_P,
        score=0.7,
    )
    v = await db_session.scalar(select(SharedMeaningVote))
    assert v is not None and v.user_id == on.id and v.verdict == "same"


async def test_a_deleted_accounts_votes_go_at_once(on, db_session):
    voters = await _people(db_session, 3)
    for u in voters:
        await shared_pairs.vote(db_session, u.id, SHARED_Q, SHARED_P, "same")
    await db_session.commit()
    await soft_delete_user(db_session, voters[0])
    row = await db_session.scalar(select(SharedMeaningPair))
    await db_session.refresh(row)
    assert row.users == 2
    assert (
        await db_session.scalar(
            select(SharedMeaningVote).where(SharedMeaningVote.user_id == voters[0].id)
        )
        is None
    )


async def test_a_wording_only_a_deleted_account_voted_on_goes_with_it(on, db_session):
    """FR-22: a pair nobody else voted on is that account's data: its
    wordings don't stay behind with no voter."""
    (alone,) = await _people(db_session, 1)
    assert await shared_pairs.vote(db_session, alone.id, SHARED_Q, SHARED_P, "same")
    await db_session.commit()
    await soft_delete_user(db_session, alone)
    assert await db_session.scalar(select(SharedMeaningPair)) is None


# ── T409: export and delete ───────────────────────────────────────────────
async def test_export_has_every_new_row(client, on, db_session):
    key = await teach(db_session, on, SHARED_P, "Yes")
    await say(
        client,
        question=SHARED_Q,
        field_key=key,
        verdict="same",
        by="you",
        from_ai=True,
        site=SITE_B,
        past_wording=SHARED_P,
    )
    r = await client.get("/v1/users/me/export")
    assert r.status_code == 200
    data = r.json()
    (p,) = data["profile_meaning_pairs"]
    assert p["confirmations"] == 1 and p["from_ai"] is True
    assert {"soft", "card_only", "confirm_sites"} <= set(p)
    (v,) = data["shared_meaning_votes"]
    assert v["verdict"] == "same" and v["question_a"] and v["question_b"]


async def test_every_new_row_goes_with_the_account(client, on, db_session):
    key = await teach(db_session, on, SHARED_P, "Yes")
    await say(
        client,
        question=SHARED_Q,
        field_key=key,
        verdict="same",
        by="you",
        past_wording=SHARED_P,
    )
    uid = on.id
    await db_session.execute(text("PRAGMA foreign_keys = ON"))
    try:
        await db_session.execute(delete(User).where(User.id == uid))
        await db_session.commit()
    finally:
        await db_session.execute(text("PRAGMA foreign_keys = OFF"))
    db_session.expire_all()
    for model in (ProfileMeaningPair, SharedMeaningVote):
        assert (
            await db_session.scalar(select(model).where(model.user_id == uid))
        ) is None


# ── T410: jobs and résumés untouched ─────────────────────────────────────
async def _fingerprint(db, model):
    rows = (await db.execute(select(model).execution_options(**FRESH))).scalars().all()
    cols = [c.name for c in model.__table__.columns]
    raw = sorted(
        json.dumps({c: str(getattr(r, c)) for c in cols}, sort_keys=True) for r in rows
    )
    return len(rows), hashlib.sha256("\n".join(raw).encode()).hexdigest()


async def test_a_teach_and_fill_run_leaves_jobs_and_resumes_alone(
    client, on, db_session
):
    await _saved_job(db_session, on, "Initech")
    db_session.add(
        Resume(
            user_id=on.id,
            filename="cv.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text="Engineer",
        )
    )
    await db_session.commit()
    before = [await _fingerprint(db_session, m) for m in (SavedJob, Resume)]

    key = await teach(db_session, on, RELOCATE, "Yes")
    await teach(db_session, on, REMOTE, PLACES, kind="text", options=None)
    await rules(client, box("b1", MOVE), box("b2", REMOTE_NEW, "text", ()))
    await say(client, question=MOVE, field_key=key, verdict="same", by="you")
    await typed(client, REMOTE_NEW, PLACES)
    await client.post(EDITED, json={"question": MOVE})
    await client.post(UPDATE, json={"field_key": key, "question": MOVE, "value": "No"})
    await say(client, question=MOVE, field_key=key, verdict="different", by="you")
    await rules(client, box("b1", MOVE), box("b2", REMOTE_NEW, "text", ()))

    after = [await _fingerprint(db_session, m) for m in (SavedJob, Resume)]
    assert after == before


# ── pair flags for the rules engine (PR 2's route (d)) ───────────────────
async def test_pair_flags_reads_every_flag(client, on, db_session):
    key = await teach(db_session, on, RELOCATE, "Yes")
    await say(
        client, question=MOVE, field_key=key, verdict="same", by="you", from_ai=True
    )
    flags = await learning.pair_flags(db_session, on.id)
    f = flags[(clean_question(MOVE), key)]
    assert f == {
        "verdict": "same",
        "by": "you",
        "confirmations": 1,
        "sites": 0,
        "soft": False,
        "card_only": False,
        "from_ai": True,
    }


# ── T408: the fill record keeps the new sources ──────────────────────────
@pytest.mark.parametrize("source", ["answer_anywhere", "pair", "ai_map"])
async def test_the_fill_record_keeps_the_new_sources(client, db_session, source):
    from app.models.fill_record import FillBoxOutcome
    from tests.api.test_fill_records_060 import URL as RECORDS
    from tests.api.test_fill_records_060 import _box, _record

    r = await client.post(RECORDS, json=_record(boxes=[_box(source=source)]))
    assert r.status_code == 201, r.text
    (b,) = (await db_session.scalars(select(FillBoxOutcome))).all()
    assert b.source == source


async def test_a_card_says_its_likeness(client, on, db_session):
    # A pair the rules card (087 PR 2's engine fills "working weekends" /
    # "working on weekends" by the catalog now).
    await teach(
        db_session, on, "Are you comfortable with a team-based work environment?", "Yes"
    )
    got = await rules(
        client, box("b1", "Are you comfortable in a team-based office environment?")
    )
    assert got["b1"]["decision"] == "card"
    assert 0.6 <= got["b1"]["score"] <= 1.0


# ── Rebase onto 087 PR 2: the rules engine's route (d) reads PR 4's links ──
TEAM = "Are you comfortable with a team-based work environment?"
TEAM_NEW = "Are you comfortable in a team-based office environment?"


async def test_the_engine_never_fills_a_weak_link_before_its_second_site(
    client, on, db_session
):
    key = await teach(db_session, on, TEAM, "Yes")
    assert (await rules(client, box("b1", TEAM_NEW)))["b1"]["decision"] == "card"
    body = dict(question=TEAM_NEW, field_key=key, verdict="same", by="you")
    first = await say(client, site=SITE_B, from_ai=True, **body)
    assert first["linked"] is False
    # One tap on an AI card: still a card, never a fill (FR-8).
    assert (await rules(client, box("b1", TEAM_NEW)))["b1"]["decision"] == "card"
    second = await say(client, site=SITE_A, from_ai=True, **body)
    assert second["linked"] is True
    assert (await rules(client, box("b1", TEAM_NEW)))["b1"]["decision"] == "fill"


async def test_the_engine_never_fills_a_link_the_user_edited(client, on, db_session):
    key = await teach(db_session, on, TEAM, "Yes")
    out = await say(
        client, question=TEAM_NEW, field_key=key, verdict="same", by="you", score=0.9
    )
    assert out["linked"] is True
    assert (await rules(client, box("b1", TEAM_NEW)))["b1"]["decision"] == "fill"
    r = await client.post(EDITED, json={"question": TEAM_NEW})
    assert r.json()["card_only"] == 1
    # Changed after a fill: card-only from now on (US3).
    got = (await rules(client, box("b1", TEAM_NEW)))["b1"]
    assert got["decision"] == "card" and got["field_key"] == key


@pytest.mark.parametrize("ctx", [{"hidden": True}, {"repeatable": True}])
async def test_a_learned_link_never_raises_a_box_the_engine_skips(
    client, on, db_session, ctx
):
    key = await teach(db_session, on, REMOTE, PLACES, kind="text", options=None)
    assert (await typed(client, REMOTE_NEW, PLACES))["soft"] is True
    assert (await pair(db_session, on.id, REMOTE_NEW, key)).soft is True
    b = box("b1", REMOTE_NEW, kind="text", options=()) | {"ctx": ctx}
    assert (await rules(client, b))["b1"]["decision"] == "none"


@pytest.mark.parametrize("ctx", [{"hidden": True}, {"repeatable": True}])
async def test_a_card_only_link_never_raises_a_box_the_engine_skips(
    client, on, db_session, ctx
):
    key = await teach(db_session, on, RELOCATE, "Yes")
    await say(client, question=MOVE, field_key=key, verdict="same", by="you", score=0.9)
    await client.post(EDITED, json={"question": MOVE})
    assert (await rules(client, box("b1", MOVE)))["b1"]["decision"] == "card"
    assert (await rules(client, box("b1", MOVE) | {"ctx": ctx}))["b1"][
        "decision"
    ] == "none"
