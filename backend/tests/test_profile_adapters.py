"""Every reader and writer behind the switch (spec 083, T016 to T027): with
the store on, the old endpoints and services read and write the store."""

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models.apply import ApplyRun, ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.resume import Resume
from app.models.taught_field import TaughtField
from app.profile import read, store, switch, write
from app.services import (
    ai_boost,
    apply_learn,
    apply_resume,
    cover_letters,
    effective_settings,
    master_profile,
)
from app.services import apply_runs as runs_svc
from app.services.actions import profile as fact_actions
from app.services.actions.base import Ctx

PASS = {"Authorization": "Bearer jcx_test-pass"}


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


async def _value(db, user, key):
    a = await store.get_answer(db, user.id, key)
    return a.value if a is not None and a.forgotten_at is None else None


# T016: application profile and looking-for (W1, W2, W3, R1, R4)
async def test_application_profile_reads_and_writes_the_store(client, db_session, on):
    r = await client.put(
        "/v1/users/me/application-profile",
        json={"city": "Fernwick", "desired_salary": 85000},
    )
    assert r.status_code == 200 and r.json()["city"] == "Fernwick"
    assert await _value(db_session, on, "address.city") == "Fernwick"
    assert await _value(db_session, on, "pay.expected") == {
        "amount": 85000,
        "currency": "USD",
        "period": "year",
    }
    # Job Catcher's pass saves as typed on a page.
    await client.put(
        "/v1/users/me/application-profile", json={"city": "Portland"}, headers=PASS
    )
    a = await store.get_answer(db_session, on.id, "address.city")
    assert a.source == "form" and a.confirmed_at is not None
    # A cleared field is forgotten; the old table is never written.
    await client.put("/v1/users/me/application-profile", json={"city": None})
    assert (await client.get("/v1/users/me/application-profile")).json()["city"] is None
    assert await db_session.scalar(select(CustomAnswer)) is None


async def test_looking_for_is_one_pay_figure(client, db_session, on):
    r = await client.put(
        "/v1/users/me/looking-for",
        json={
            "min_pay": {"amount": 90000, "currency": "USD", "period": "year"},
            "search_radius": 25,
            "search_radius_unit": "km",
            "avoid_words": ["senior"],
        },
    )
    assert r.status_code == 200
    body = (await client.get("/v1/users/me/looking-for")).json()
    assert body["min_pay"]["amount"] == 90000 and body["search_radius_unit"] == "km"
    profile = (await client.get("/v1/users/me/application-profile")).json()
    assert profile["desired_salary"] == 90000
    eff = await effective_settings.effective_settings(db_session, on.id)
    assert eff.min_pay["amount"] == 90000 and eff.min_pay_from == "profile"


# T017: custom answers (W4, W5, W6, R2)
async def test_custom_answers_round_trip_through_the_store(client, db_session, on):
    item = {
        "question_key": "do you have a car",
        "question_text": "Do you have a car?",
        "answer": "Yes",
        "options": ["Yes", "No"],
    }
    r = await client.put(
        "/v1/users/me/custom-answers", json={"answers": [item]}, headers=PASS
    )
    assert r.status_code == 200
    rows = {x["question_key"]: x for x in r.json()}
    assert rows["do you have a car"]["answer"] == "Yes"
    r = await client.post(
        "/v1/users/me/custom-answers/used",
        json={"question_keys": ["do you have a car"]},
        headers=PASS,
    )
    assert r.status_code == 204
    got = {
        x["question_key"]: x
        for x in (await client.get("/v1/users/me/custom-answers")).json()
    }
    assert got["do you have a car"]["use_count"] == 1
    r = await client.delete(
        "/v1/users/me/custom-answers/do you have a car", headers=PASS
    )
    assert r.status_code == 204
    assert (await client.get("/v1/users/me/custom-answers")).json() == []
    assert await db_session.scalar(select(CustomAnswer)) is None


async def test_a_known_key_joins_its_field(client, db_session, on):
    await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "@how_heard",
                    "question_text": "How did you hear?",
                    "answer": "LinkedIn",
                }
            ]
        },
    )
    assert await _value(db_session, on, "app.how_heard") == "LinkedIn"


# T018: Claude's learning and the chat's answers (W7, W8, W9)
async def test_claude_never_overwrites_and_never_relearns(db_session, on):
    await write.set_answer(
        db_session, on.id, "avail.notice_period", "2 weeks", source="you"
    )
    from app.profile import legacy

    n = await legacy.learn_from_claude(
        db_session,
        on.id,
        [
            ("What is your notice period?", "1 month"),
            ("Favourite office plant?", "Fern"),
        ],
    )
    assert n == 1
    assert await _value(db_session, on, "avail.notice_period") == "2 weeks"
    await apply_learn.forget(db_session, on.id, "favourite office plant")
    n = await legacy.learn_from_claude(
        db_session, on.id, [("Favourite office plant?", "Cactus")]
    )
    assert n == 0


async def test_chat_answers_become_store_facts(db_session, on):
    from tests.test_profile_write import _saved_job

    job = await _saved_job(db_session, on)
    run = ApplyRun(
        user_id=on.id,
        saved_job_id=job.id,
        status="waiting",
        playbook_version="x",
        questions=[{"id": "q1", "question": "Earliest start date?"}],
    )
    db_session.add(run)
    await db_session.flush()
    await runs_svc.record_answers(
        db_session, run, [{"id": "q1", "answer": "June 1"}], done=False, source="app"
    )
    fid = run.questions[0]["fact_id"]
    a = await store.answer_by_id(db_session, on.id, __import__("uuid").UUID(fid))
    assert a.value == "June 1" and a.confirmed_at is not None
    assert (await db_session.scalars(select(ProfileFact))).all() == []
    # Taken back: no longer a fact. It joined a catalog field (start date),
    # so the field's answer stays for the user to change.
    await runs_svc.record_answers(
        db_session, run, [{"id": "q1", "skipped": True}], done=False, source="app"
    )
    from app.profile import legacy

    assert await legacy.fact_rows(db_session, on.id) == []
    assert a.forgotten_at is None


# T019: facts (W10, W11, W12, R3, R7)
async def test_facts_through_the_store(client, db_session, on):
    ctx = Ctx(db=db_session, user=on)
    made = await fact_actions.add_fact(
        ctx, fact_actions.AddFactIn(question="Earliest start date?", answer="June 1")
    )
    fid = made["fact_id"]
    facts = (await client.get("/v1/profile-facts")).json()
    assert [(f["question"], f["answer"]) for f in facts] == [
        ("Earliest start date?", "June 1")
    ]
    await fact_actions.edit_fact(
        ctx, fact_actions.EditFactIn(fact_id=str(fid), answer="July 1")
    )
    r = await client.patch(f"/v1/profile-facts/{fid}", json={"answer": "Aug 1"})
    assert r.status_code == 200 and r.json()["answer"] == "Aug 1"
    assert (await client.delete(f"/v1/profile-facts/{fid}")).status_code == 204
    assert (await client.get("/v1/profile-facts")).json() == []


async def test_old_fact_ids_still_resolve(client, db_session, test_user):
    from app.profile import migrate

    db_session.add(
        ProfileFact(user_id=test_user.id, question="Best project?", answer="Billing")
    )
    await db_session.flush()
    old = (await db_session.scalars(select(ProfileFact))).one().id
    await migrate.run_user(db_session, test_user, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    facts = (await client.get("/v1/profile-facts")).json()
    assert facts[0]["id"] == str(old)
    r = await client.patch(f"/v1/profile-facts/{old}", json={"answer": "Search"})
    assert r.status_code == 200 and r.json()["answer"] == "Search"


# T020: taught boxes (W13; W14 and W15 unchanged)
async def test_taught_boxes_know_their_field(client, db_session, on):
    r = await client.post(
        "/v1/autofill/taught",
        headers=PASS,
        json={
            "site": "jobs.acme.com",
            "fingerprint": {"label": "E-mail"},
            "profile_key": "email",
        },
    )
    assert r.status_code == 201
    r = await client.post(
        "/v1/autofill/taught",
        headers=PASS,
        json={
            "site": "jobs.acme.com",
            "fingerprint": {"label": "Favourite shape"},
            "answer": "Circle",
        },
    )
    rows = {
        t.profile_key or t.answer: t
        for t in (await db_session.scalars(select(TaughtField))).all()
    }
    assert rows["email"].field_key == "contact.email"
    key = rows["Circle"].field_key
    assert key.startswith("custom.") and await _value(db_session, on, key) == "Circle"
    assert (await client.post("/v1/autofill/promoted", headers=PASS)).status_code in (
        200,
        204,
    )


# T021: the bundle (R5)
async def test_bundle_rules(client, db_session, on):
    uid = on.id
    await write.set_answer(
        db_session, uid, "contact.email", "robin@work.dev", source="you"
    )
    await write.set_answer(
        db_session,
        uid,
        "pay.expected",
        {"amount": 90000},
        source="you",
        legacy_key="careers.acme.com|desired salary",
    )
    await write.set_answer(db_session, uid, "auth.citizen", True, source="claude")
    cf = await write.create_custom_field(
        db_session, uid, "Earliest start?", type="text", created_from="claude"
    )
    await write.set_answer(
        db_session, uid, cf.key, "June 1", source="you", wording="Earliest start?"
    )
    await db_session.commit()
    b = (await client.get("/v1/autofill/bundle", headers=PASS)).json()
    assert b["email"] == "robin@work.dev"
    assert b["profile"]["desired_salary"] == 90000
    keys = {a["question_key"]: a["answer"] for a in b["answers"]}
    assert "careers.acme.com|desired salary" not in keys
    assert keys["earliest start"] == "June 1"
    # A sensitive guess from Claude never fills (D14).
    assert b["profile"]["citizen"] is None and "auth.citizen" not in b["fields"]
    assert b["catalog_version"] == 1 and b["fields"]["pay.expected"]["value"]["amount"]


async def test_bundle_cap(db_session, on, monkeypatch):
    monkeypatch.setattr(read, "BUNDLE_CAP", 3)
    for i in range(5):
        cf = await write.create_custom_field(
            db_session, on.id, f"Question {i}?", type="text", created_from="form"
        )
        await write.set_answer(
            db_session, on.id, cf.key, f"A{i}", source="you", wording=f"Question {i}?"
        )
    b = await read.autofill_bundle(db_session, on)
    assert len(b["answers"]) == 3


# T022: Claude's text and the brief (R6, R21)
async def test_no_sensitive_value_reaches_claude(db_session, on):
    uid = on.id
    for key, value in (
        ("auth.visa_type", "H-1B"),
        ("legal.criminal_record", False),
        ("selfid.veteran", {"on": True, "choices": ["Vet-choice"]}),
        ("age.birth_date", "1990-02-03"),
        ("auth.clearance", "TS"),
    ):
        await write.set_answer(db_session, uid, key, value, source="you")
    await write.set_answer(db_session, uid, "app.how_heard", "LinkedIn", source="you")
    text = await master_profile.profile_text(db_session, on)
    for secret in ("H-1B", "Vet-choice", "1990", "TS", "Criminal"):
        assert secret not in text
    safe = await read.ai_safe_answers(db_session, uid)
    assert {a.field_key for a in safe} == {"app.how_heard"}


# T023: search settings (R8)
async def test_search_floor_from_the_profile_pay(db_session, on):
    await write.set_answer(
        db_session,
        on.id,
        "pay.expected",
        {"amount": 40, "period": "hour"},
        source="you",
    )
    eff = await read.search_settings(db_session, on)
    assert eff.min_pay == {"amount": 40, "currency": "USD", "period": "hour"}
    assert eff.min_pay_from == "profile"
    bot = SimpleNamespace(
        min_pay={"amount": 99, "currency": "USD", "period": "hour"},
        place=None,
        radius=None,
        remote=None,
        rules=None,
    )
    assert (await read.search_settings(db_session, on, bot=bot)).min_pay_from == "bot"


# T024: names and contact (R9 to R12)
async def test_names_and_letter_header(db_session, on):
    uid = on.id
    await write.set_answer(db_session, uid, "contact.first_name", "Robin", source="you")
    await write.set_answer(db_session, uid, "contact.last_name", "Vale", source="you")
    await write.set_answer(
        db_session, uid, "contact.preferred_name", "Rob", source="you"
    )
    await write.set_answer(
        db_session, uid, "contact.email", "robin@work.dev", source="you"
    )
    assert await cover_letters.signer_name(db_session, uid) == "Rob Vale"
    assert await apply_resume.person_name(db_session, on) == "Rob Vale"
    assert await read.contact_email(db_session, on) == "robin@work.dev"


# T025: AI helpers (R13 to R16)
async def test_personal_details_for_ai(db_session, on):
    await write.set_answer(
        db_session, on.id, "contact.email", "robin@work.dev", source="you"
    )
    await write.set_answer(
        db_session, on.id, "contact.phone", "+1 555 0100", source="you"
    )
    names, private = await ai_boost._personal(db_session, on)
    assert "Test User" in names
    assert {"robin@work.dev", "user@test.dev", "+1 555 0100"} <= set(private)


# T026: the export (R17)
async def test_export_has_the_profile_block(client, db_session, on):
    await write.set_answer(db_session, on.id, "address.city", "Fernwick", source="you")
    await db_session.commit()
    r = await client.get("/v1/users/me/export")
    body = (
        r.json()
        if r.headers.get("content-type", "").startswith("application/json")
        else __import__("json").loads(r.content)
    )
    assert body["profile"]["answers"][0]["field_key"] == "address.city"
    assert body["application_profile"]["city"] == "Fernwick"


# T027: readers that need no change give the same with the store on
async def test_unchanged_readers(client, db_session, on):
    db_session.add(
        Resume(
            user_id=on.id,
            filename="m.pdf",
            mime_type="application/pdf",
            file_size_bytes=1,
            extracted_text="Python Go",
            is_master=True,
            is_active=True,
        )
    )
    await db_session.commit()
    assert (await client.get("/v1/skill-inventory")).status_code == 200
    assert (await client.get("/v1/onboarding")).status_code in (200, 404)
    assert (await master_profile.master_resume(db_session, on.id)).filename == "m.pdf"


# ── review fixes (PR #240) ───────────────────────────────────────────────
async def test_junk_and_secret_answers_never_fail_a_batch(client, db_session, on):
    r = await client.put(
        "/v1/users/me/custom-answers",
        headers=PASS,
        json={
            "answers": [
                {
                    "question_key": "current employer",
                    "question_text": "Current employer",
                    "answer": "Northwind Labs (continued)",
                },
                {
                    "question_key": "do you own a bike",
                    "question_text": "Do you own a bike?",
                    "answer": "Yes",
                },
            ]
        },
    )
    assert r.status_code == 200
    keys = {x["question_key"] for x in r.json()}
    assert keys == {"do you own a bike"}


async def test_an_essay_saved_twice_is_one_field(client, db_session, on):
    from app.profile.models import ProfileCustomField

    item = {
        "question_key": "essay|tell us about a project",
        "question_text": "Tell us about a project",
        "answer": "One",
    }
    await client.put("/v1/users/me/custom-answers", json={"answers": [item]})
    await client.put(
        "/v1/users/me/custom-answers", json={"answers": [{**item, "answer": "Two"}]}
    )
    fields = (await db_session.scalars(select(ProfileCustomField))).all()
    assert len(fields) == 1
    rows = (await client.get("/v1/users/me/custom-answers")).json()
    assert [(x["question_key"], x["answer"]) for x in rows] == [
        ("essay|tell us about a project", "Two")
    ]


async def test_deleting_a_learned_key_keeps_the_profile_answer(client, db_session, on):
    await client.put("/v1/users/me/application-profile", json={"phone": "+1 555 0100"})
    await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "@phone",
                    "question_text": "Mobile number",
                    "answer": "+1 555 0100",
                }
            ]
        },
    )
    assert (
        await client.delete("/v1/users/me/custom-answers/@phone")
    ).status_code == 204
    assert (await client.get("/v1/users/me/application-profile")).json()[
        "phone"
    ] == "+1 555 0100"


async def test_a_taught_box_never_overwrites_an_everywhere_answer(
    client, db_session, on
):
    await write.set_answer(
        db_session, on.id, "contact.first_name", "Robin", source="you"
    )
    await db_session.commit()
    await client.post(
        "/v1/autofill/taught",
        headers=PASS,
        json={
            "site": "a.com",
            "fingerprint": {"label": "First name"},
            "answer": "R. (Agency)",
        },
    )
    await client.post(
        "/v1/autofill/taught",
        headers=PASS,
        json={"site": "a.com", "fingerprint": {"label": ""}, "answer": "Blue"},
    )
    assert await _value(db_session, on, "contact.first_name") == "Robin"
    rows = {t.answer: t for t in (await db_session.scalars(select(TaughtField))).all()}
    assert rows["R. (Agency)"].field_key == "contact.first_name"
    assert rows["Blue"].field_key is None


async def test_taking_back_a_chat_answer_keeps_the_profile_field(db_session, on):
    from app.profile import legacy

    await write.set_answer(
        db_session, on.id, "contact.phone", "+1 555 0100", source="you"
    )
    a = await legacy.remember_fact(db_session, on.id, "Phone", "+1 555 0199")
    assert a.field_key == "contact.phone"
    await legacy.take_back_fact(db_session, on.id, a.id)
    assert a.forgotten_at is None


async def test_shadow_failure_never_breaks_the_bundle(
    client, db_session, test_user, monkeypatch
):
    await switch.set_mode(db_session, "shadow")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()

    async def boom(*a, **k):
        raise RuntimeError("store path failed")

    monkeypatch.setattr(read, "autofill_bundle", boom)
    r = await client.get("/v1/autofill/bundle", headers=PASS)
    assert r.status_code == 200 and r.json()["changed"] is True
