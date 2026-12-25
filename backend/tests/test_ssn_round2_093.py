"""Spec 093, second round: what three reviewers broke or found unproven.

Each test here fails without the fix it names. Only made-up numbers
(123-45-6789, 123456789), never a real one. SQLite in memory; the Postgres
tests live in tests/test_migration_no_ssn_093.py.
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest
from sqlalchemy import event, insert, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models import Base, ssn_events
from app.models.apply import ProfileFact
from app.models.collection import Collection
from app.models.custom_answer import CustomAnswer
from app.models.resume import Resume
from app.models.resume_block import ResumeBlock
from app.models.taught_field import TaughtField
from app.services import ai_boost, ssn_scrub
from app.services import resume_blocks as rb
from app.services.ssn_guard import REMOVED

FAKE = "123-45-6789"
NINE = "123456789"
CUSTOM = "/v1/users/me/custom-answers"
CASES = json.loads(
    (Path(__file__).parent / "data" / "ssn_cases.json").read_text(encoding="utf-8")
)


def _ca(question: str, answer, **more) -> dict:
    key = " ".join(question.lower().split())[:200] or "blank"
    return {"question_key": key, "question_text": question, "answer": answer, **more}


@contextmanager
def _no_read_net(model):
    """The net that blanks a stored answer as it is read, switched off for
    one model: so a test can show the NEXT line of defence holds by itself."""
    for name in ("load", "refresh"):
        event.remove(model, name, ssn_events._on_load)
    try:
        yield
    finally:
        for name in ("load", "refresh"):
            event.listen(model, name, ssn_events._on_load)


# ── Break-in 1: an ordinary word in passing never lets nine digits be ──────
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "label",
    [
        "Number (for payroll)",
        "Number required for this job",
        "Background check: number for this job",
        "Phone (or Social)",
        "Enter the 9 digit number for this application",
        "Federal number (for payroll and benefits)",
    ],
)
async def test_a_label_that_only_mentions_a_word_never_keeps_nine_digits(
    client, db_session, label
):
    r = await client.put(CUSTOM, json={"answers": [_ca(label, NINE)]})
    assert r.status_code == 200 and r.json() == []
    assert (await db_session.scalars(select(CustomAnswer))).all() == []
    assert (await client.get(CUSTOM)).json() == []
    assert (await client.get("/v1/autofill/bundle")).json()["answers"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize("fingerprint,answer", CASES["taught_refused"])
async def test_a_taught_box_is_refused_by_every_word_sent(
    client, db_session, fingerprint, answer
):
    """Break-in 1 and 3: the box's HTML name, its type and its section can
    only refuse; its aria-label, test id and section are read at all."""
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fingerprint, "answer": answer},
    )
    assert r.status_code == 201 and r.json() == {"id": None}
    assert (await db_session.scalars(select(TaughtField))).all() == []
    assert (await client.get("/v1/autofill/bundle")).json()["taught"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize("fingerprint,answer", CASES["taught_saved"])
async def test_an_ordinary_taught_box_still_saves(client, fingerprint, answer):
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fingerprint, "answer": answer},
    )
    assert r.status_code == 201 and r.json()["id"]
    taught = (await client.get("/v1/autofill/bundle")).json()["taught"]
    assert [t["answer"] for t in taught] == [answer]


@pytest.mark.asyncio
async def test_an_old_taught_row_is_judged_by_every_word_too(
    client, db_session, test_user
):
    conn = await db_session.connection()
    for fp, answer in CASES["taught_refused"]:
        await conn.execute(
            insert(TaughtField.__table__).values(
                id=uuid.uuid4(),
                user_id=test_user.id,
                site="x.example",
                fingerprint=fp,
                answer=answer,
            )
        )
    await db_session.commit()
    assert (await client.get("/v1/autofill/bundle")).json()["taught"] == []
    assert (await client.get("/v1/autofill/taught")).json() == []


def test_a_saved_page_keeps_no_number_under_a_name_that_says_nothing():
    from app.services.ssn_guard import scrub_html

    for page in (
        '<label>Number</label><input name="job_application[answers_attributes]'
        f'[0][text_value]" value="{NINE}">',
        f'<label>Number</label><input type="tel" value="{NINE}">',
        f'<label>Number</label><input data-testid="application-field" value="{NINE}">',
    ):
        assert NINE not in scrub_html(page), page
    phone = '<label>Phone</label><input name="phone" value="612345678">'
    assert scrub_html(phone) == phone


# ── No-harm 3 / whole-PR 3: phones in other languages still save ───────────
@pytest.mark.asyncio
async def test_nine_digit_phones_in_other_languages_still_save(client):
    labels = [
        "Telefonnummer",
        "Telefonnr.",
        "Rufnummer",
        "Mobilnummer",
        "Mobiltelefon",
        "Telefone",
        "Telemóvel",
        "Número de telemóvel",
        "Número de telefone",
        "Telefoonnummer",
        "Numer telefonu",
        "Cellulare",
        "Numéro de portable",
        "Tél.",
    ]
    answers = [_ca(q, "612345678") for q in labels]
    answers += [_ca("Telefone fixo", "912 345 678"), _ca("Festnetz Tel", "030 123456")]
    r = await client.put(CUSTOM, json={"answers": answers})
    assert r.status_code == 200
    assert {a["question_text"] for a in r.json()} == {
        a["question_text"] for a in answers
    }
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert len(bundle["answers"]) == len(answers)


# ── Whole-PR 2: "green card holder" is not a card ──────────────────────────
GREEN = "Are you a US citizen or green card holder?"


@pytest.mark.asyncio
async def test_the_green_card_question_saves_and_is_handed_back(
    client, db_session, test_user
):
    questions = [
        GREEN,
        "Do you have experience writing Swift code?",
        "Have you ever worked for CNH Industrial?",
        "Have you previously worked at CSC?",
    ]
    r = await client.put(CUSTOM, json={"answers": [_ca(q, "Yes") for q in questions]})
    assert r.status_code == 200
    assert sorted(a["question_text"] for a in r.json()) == sorted(questions)
    # A row kept by the version live today is still handed back.
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="us citizen or green card holder",
            question_text=GREEN,
            answer="Yes",
        )
    )
    await db_session.commit()
    listed = [a["question_text"] for a in (await client.get(CUSTOM)).json()]
    assert listed.count(GREEN) == 2
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert [a["question_text"] for a in bundle["answers"]].count(GREEN) == 2


@pytest.mark.asyncio
async def test_the_profile_store_keeps_the_green_card_answer(db_session, test_user):
    from app.profile import store

    await store.save_answer(
        db_session,
        test_user.id,
        "auth.citizen_or_resident",
        "Yes",
        source="form",
        legacy_key="are you a us citizen or green card holder",
    )
    await db_session.commit()
    got = await store.user_answers(db_session, test_user.id)
    kept = [a for a in got if not store.holds_ssn(a)]
    assert [(a.field_key, a.value) for a in kept] == [
        ("auth.citizen_or_resident", "Yes")
    ]


def test_a_card_word_still_needs_a_card():
    from app.services.secret_answers import is_secret_question

    for words in ("Cardholder name", "Name on card", "CSC", "CNH", "SWIFT code"):
        assert is_secret_question(words), words


# ── No-harm 2: the statement net keeps ON CONFLICT ─────────────────────────
def _piece(user_id, text_: str, text_hash: str, position: int) -> dict:
    return {
        "id": uuid.uuid4(),
        "user_id": user_id,
        "kind": "bullet",
        "text": text_,
        "tags": [],
        "position": position,
        "text_hash": text_hash,
    }


@pytest.mark.asyncio
async def test_a_double_is_still_skipped_when_another_row_is_cleaned(
    db_session, test_user
):
    """A multi-row INSERT ... ON CONFLICT DO NOTHING with one line twice and
    a number in another line: the net cleans the row and the statement keeps
    its ON CONFLICT (it used to be rebuilt as a plain INSERT and failed)."""
    rows = [
        _piece(test_user.id, "Managed Intune for 500 users", "h1", 0),
        _piece(test_user.id, "Managed Intune for 500 users", "h1", 1),
        _piece(test_user.id, f"Clearance file {FAKE} on record", "h2", 2),
    ]
    res = await db_session.execute(rb._insert_skipping_doubles(db_session, rows))
    await db_session.commit()
    assert res.rowcount == 2
    texts = sorted((await db_session.scalars(select(ResumeBlock.text))).all())
    assert texts == [
        f"Clearance file {REMOVED} on record",
        "Managed Intune for 500 users",
    ]
    # ...and the same rows again add nothing and raise nothing.
    again = [dict(r, id=uuid.uuid4()) for r in rows]
    await db_session.execute(rb._insert_skipping_doubles(db_session, again))
    await db_session.commit()
    assert len((await db_session.scalars(select(ResumeBlock))).all()) == 2


def test_a_cleaned_statement_is_the_callers_own():
    from sqlalchemy.dialects import postgresql

    rows = [
        {"user_id": uuid.uuid4(), "name": "a", "description": f"it is {FAKE}"},
        {"user_id": uuid.uuid4(), "name": "b", "description": "nothing"},
    ]
    stmt = (
        postgresql.insert(Collection.__table__)
        .values(rows)
        .on_conflict_do_nothing(index_elements=["id"])
        .returning(Collection.__table__.c.id)
    )
    fixed = [
        ssn_events._clean_row("collections", r) for g in stmt._multi_values for r in g
    ]
    assert fixed[1] is rows[1] or fixed[1] == rows[1]
    new = ssn_events._with_rows(stmt, fixed)
    sql = str(new.compile(dialect=postgresql.dialect()))
    assert type(new) is type(stmt)
    assert "ON CONFLICT" in sql and "RETURNING" in sql
    assert FAKE not in str(
        new.compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )


# ── No-harm 1: the clean-up never holds the server up ──────────────────────
async def _log_rows(db, user_id, n: int, size: int) -> None:
    """Ordinary log rows: job titles, dates, a US phone. No number."""
    t = Base.metadata.tables["scout_run_events"]
    line = (
        "2026-12-24 10:15:00 read 14 postings for IT Engineer in Portland, OR; "
        "call 503-555-0199 between 9:00 and 17:30; posted 12/20/2026. "
    )
    body = line * (size // len(line) + 1)
    conn = await db.connection()
    await conn.execute(
        insert(t),
        [
            {
                "id": uuid.uuid4(),
                "user_id": user_id,
                "run_id": uuid.uuid4(),
                "tool": "check_jobs",
                "summary": f"row {i}",
                "response": {"text": body, "at": "2026-12-24T10:15:00.123456+00:00"},
            }
            for i in range(n)
        ],
    )
    await db.commit()


@pytest.mark.asyncio
async def test_the_server_keeps_answering_while_the_scrub_reads(db_session, test_user):
    """A few MB of ordinary rows beside a heartbeat: the heartbeat keeps
    beating while the scrub runs (the rule runs in a worker thread, a page
    of rows at a time). Before, nothing else ran until the scrub was done."""
    await _log_rows(db_session, test_user.id, n=160, size=20_000)  # about 3 MB
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    beats: list[float] = []
    running = True

    async def heartbeat() -> None:
        while running:
            beats.append(time.monotonic())
            await asyncio.sleep(0.005)

    task = asyncio.create_task(heartbeat())
    await asyncio.sleep(0.02)
    start = time.monotonic()
    changed = await ssn_scrub.scrub(factory)
    took = time.monotonic() - start
    running = False
    await task
    during = [b for b in beats if start <= b <= start + took]
    gaps = [b - a for a, b in zip(during, during[1:], strict=False)]
    assert changed == 0
    # It beat all the way through: never one long silence the size of the job.
    assert len(during) >= 10, (len(during), took)
    assert max(gaps) < max(0.5, took / 3), (max(gaps), took)


@pytest.mark.asyncio
async def test_the_scrub_reads_a_table_a_page_at_a_time(
    db_session, test_user, monkeypatch
):
    """More rows than one page, some with a number: every one is cleaned,
    and no page is larger than PAGE."""
    t = Base.metadata.tables["scout_run_events"]
    conn = await db_session.connection()
    n = ssn_scrub.PAGE * 2 + 7
    await conn.execute(
        insert(t),
        [
            {
                "id": uuid.uuid4(),
                "user_id": test_user.id,
                "run_id": uuid.uuid4(),
                "tool": "check_jobs",
                "summary": f"typed {FAKE} here" if i % 3 == 0 else "nothing here",
            }
            for i in range(n)
        ],
    )
    await db_session.commit()
    sizes: list[int] = []
    real = ssn_scrub._clean_rows

    def seen(table, cols, rows):
        sizes.append(len(rows))
        return real(table, cols, rows)

    monkeypatch.setattr(ssn_scrub, "_clean_rows", seen)
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    assert await ssn_scrub.scrub(factory) == len(range(0, n, 3))
    assert max(sizes) <= ssn_scrub.PAGE and sum(sizes) >= n
    left = (
        (await db_session.execute(text("SELECT summary FROM scout_run_events")))
        .scalars()
        .all()
    )
    assert len(left) == n and not any(FAKE in s for s in left)
    assert await ssn_scrub.scrub(factory) == 0  # a second run finds nothing


@pytest.mark.asyncio
async def test_saved_jobs_and_resumes_are_never_rewritten_at_rest(
    db_session, test_user
):
    """A résumé's text and a note are the owner's own: the clean-up counts a
    look-alike there and leaves every character as it was."""
    body = "Wren Example\nTeam of 120 12 2021 people\nSuite 120 45 2024\n"
    conn = await db_session.connection()
    rid = uuid.uuid4()
    await conn.execute(
        insert(Resume.__table__).values(
            id=rid,
            user_id=test_user.id,
            filename="cv 123-45-6789.pdf",
            mime_type="application/pdf",
            file_size_bytes=1,
            extracted_text=body,
        )
    )
    await conn.execute(
        insert(ResumeBlock.__table__).values(
            **_piece(test_user.id, "Team of 120 12 2021 people", "h9", 0)
        )
    )
    await db_session.commit()
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    assert await ssn_scrub.scrub(factory) == 0
    row = (
        await db_session.execute(text("SELECT filename, extracted_text FROM resumes"))
    ).one()
    assert tuple(row) == ("cv 123-45-6789.pdf", body)
    piece = (await db_session.execute(text("SELECT text FROM resume_blocks"))).scalar()
    assert piece == "Team of 120 12 2021 people"
    assert {"saved_jobs", "resumes", "resume_blocks"} <= ssn_scrub.KEPT_AS_IS


# ── Whole-PR 4: one proof per claim that had none ──────────────────────────
def test_a_database_error_loses_the_row_postgres_printed():
    """(1) The listener on the engine: Postgres's "Failing row contains" is
    cut from the error itself, whoever logs it."""
    from app.database import engine, strip_row_detail

    class Orig(Exception):
        detail = f"Failing row contains (u1, number, Number, {NINE})."

    class Wrapped(Exception):
        pass

    msg = (
        'new row for relation "custom_answers" violates check constraint "ck_x"\n'
        f"DETAIL:  Failing row contains (u1, number, Number, {NINE}, 2026)."
    )
    orig, wrapped = Orig(msg), Wrapped(f"(IntegrityError) {msg}")

    class Ctx:
        sqlalchemy_exception = wrapped
        original_exception = orig

    strip_row_detail(Ctx)
    for exc in (orig, wrapped):
        assert NINE not in str(exc) and "ck_x" in str(exc)
    assert orig.detail is None
    assert event.contains(engine.sync_engine, "handle_error", strip_row_detail)


@pytest.mark.asyncio
async def test_the_scrub_runs_at_start_and_every_day(monkeypatch):
    """(2) The scheduler holds both jobs."""
    from app import main

    made = []

    class Recorder:
        def __init__(self, *a, **k):
            self.jobs: dict[str, dict] = {}
            made.append(self)

        def add_job(self, fn, **kw):
            self.jobs[kw["id"]] = {"fn": fn, **kw}

        def start(self):
            pass

        def shutdown(self, *a, **k):
            pass

    monkeypatch.setattr(main, "AsyncIOScheduler", Recorder)
    async with main._scheduler_lifespan(main.app):
        pass
    jobs = made[0].jobs
    assert jobs["ssn_scrub"]["fn"] is ssn_scrub.scrub
    daily = jobs["ssn_scrub_daily"]
    assert daily["fn"] is ssn_scrub.scrub
    assert (daily["trigger"], daily["hours"]) == ("interval", 24)


async def _resume_with_a_number(db, user) -> uuid.UUID:
    rid = uuid.uuid4()
    conn = await db.connection()
    await conn.execute(
        insert(Resume.__table__).values(
            id=rid,
            user_id=user.id,
            filename="r.pdf",
            mime_type="application/pdf",
            file_size_bytes=1,
            is_active=True,
            extracted_text=f"Wren Example\nSSN: {FAKE}\nIT Engineer at Acme, 2019 - 2023",
        )
    )
    await db.commit()
    return rid


@pytest.mark.asyncio
async def test_a_resumes_number_never_leaves_in_a_prompt_or_its_details(
    client, db_session, test_user
):
    """(3) POST /v1/ai/prompt and (4) GET /v1/autofill/resumes/{id}/details:
    a number an older upload kept in the résumé's text is replaced on the
    way out; the rest of the text is kept."""
    rid = await _resume_with_a_number(db_session, test_user)
    stored = (
        await db_session.execute(text("SELECT extracted_text FROM resumes"))
    ).scalar()
    assert FAKE in stored  # at rest it is the owner's own text
    r = await client.post(
        "/v1/ai/prompt", json={"resume_id": str(rid), "document_type": "resume"}
    )
    assert r.status_code == 200, r.text
    assert FAKE not in r.text and "IT Engineer at Acme" in r.json()["prompt"]
    r = await client.get(f"/v1/autofill/resumes/{rid}/details")
    assert r.status_code == 200, r.text
    assert FAKE not in r.text and "IT Engineer at Acme" in r.json()["text"]


def test_an_apply_page_never_takes_a_secret_answer():
    """(5) What a page reports to an Apply run (POST /v1/apply/requests/{id}
    /result): a box that asks for a secret, or nine digits under "Number"."""
    from app.services import apply_runs

    got = apply_runs._answers(
        [
            {"q": "Number", "a": NINE},
            {"q": "Driver's license number", "a": "D1234567"},
            {"q": "Favourite number", "a": FAKE},
            {"q": "City", "a": "Bend"},
            {"q": "Phone", "a": "612345678"},
        ]
    )
    assert [(row["q"], row["a"]) for row in got] == [
        ("City", "Bend"),
        ("Phone", "612345678"),
    ]


@pytest.mark.asyncio
async def test_the_connector_reads_a_reply_with_its_labels(monkeypatch):
    """(6) A JSON reply is judged pair by pair; nine digits standing alone
    go from text and from the structured reply too."""
    from app.mcp_server import _NoSsn, _reply_text

    out = _reply_text(
        json.dumps(
            {"boxes": [{"q": "Number", "a": NINE}, {"q": "Phone", "a": "612345678"}]}
        )
    )
    assert NINE not in out and "612345678" in out
    assert NINE not in _reply_text(f"They typed {NINE} in the box")
    assert _reply_text("Call 503-555-0199") == "Call 503-555-0199"

    class Block:
        text = f"They typed {NINE} in the box"

    class Result:
        content = [Block()]
        structured_content = {"note": f"use {NINE} for it", "phone": "612345678"}

    class Ctx:
        class message:  # noqa: N801
            name = "get_apply_brief"

    result = Result()

    async def call_next(_):
        return result

    got = await _NoSsn().on_call_tool(Ctx(), call_next)
    assert NINE not in got.content[0].text
    assert NINE not in json.dumps(got.structured_content)
    assert got.structured_content["phone"] == "612345678"


@pytest.mark.asyncio
async def test_the_export_loses_nine_digits_standing_alone(
    client, db_session, test_user
):
    """(7) The export is something that goes OUT: a long answer that says
    "use the number 123456789" leaves without the number, and the rest of
    the answer is kept."""
    long = f"Please use the number {NINE} when you run my background check, thanks."
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="anything else",
            question_text="Anything else we should know?",
            answer=long,
        )
    )
    await db_session.commit()
    r = await client.get("/v1/users/me/export")
    assert r.status_code == 200
    assert "run my background check" in r.text and NINE not in r.text


@pytest.mark.asyncio
async def test_an_apply_run_never_keeps_a_secret_told_to_claude(db_session, test_user):
    """(8) record_answers: the question stays as it was."""
    from app.models.apply import ApplyRun
    from app.services import apply_runs

    run = ApplyRun(
        id=uuid.uuid4(),
        user_id=test_user.id,
        saved_job_id=uuid.uuid4(),
        playbook_version="test",
        questions=[
            {"id": "q1", "question": "Number", "answer": None},
            {"id": "q2", "question": "Passport number", "answer": None},
            {"id": "q3", "question": "City", "answer": None},
        ],
    )
    db_session.add(run)
    await db_session.flush()
    await apply_runs.record_answers(
        db_session,
        run,
        [
            {"id": "q1", "answer": NINE},
            {"id": "q2", "answer": "X1234567"},
            {"id": "q3", "answer": "Bend"},
        ],
        done=False,
        source="app",
    )
    by_id = {q["id"]: q.get("answer") for q in run.questions}
    assert by_id == {"q1": None, "q2": None, "q3": "Bend"}


def test_apply_never_learns_nine_digits_from_an_unknown_box():
    """(9) What Apply with Claude learns from a page."""
    from app.services import apply_learn

    assert apply_learn._never("Number", NINE, "")
    assert apply_learn._never("Number (for payroll)", NINE, "")
    assert not apply_learn._never("Favourite colour", "Green", "")


@pytest.mark.asyncio
async def test_nine_digits_standing_alone_never_leave_for_the_ai(monkeypatch):
    """(10) post_chat and the document writer: the last line before the
    wire also takes nine digits standing alone (no dashes, no name)."""
    sent: list[str] = []

    def reply(request: httpx.Request) -> httpx.Response:
        sent.append(request.content.decode())
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(reply))
    await ai_boost.post_chat(
        "any-model",
        [
            {
                "role": "user",
                "content": f"They typed {NINE} in a box. Phone 503-555-0199",
            }
        ],
        50,
    )
    assert len(sent) == 1 and NINE not in sent[0] and "503-555-0199" in sent[0]

    from app.services import ai_service

    seen: list[str] = []

    class Client:
        async def ainvoke(self, messages):
            seen.extend(str(m.content) for m in messages)

            class Reply:
                content = "A document."

            return Reply()

    async def models():
        return ["any-model"]

    monkeypatch.setattr(ai_boost, "models_in_order", models)
    monkeypatch.setattr(ai_service, "_get_client", lambda model: Client())
    await ai_service._invoke_with_model(
        f"System. They typed {NINE} once.", f"Resume text with {NINE} in it."
    )
    assert len(seen) == 2 and not any(NINE in s for s in seen)


def test_a_fact_is_refused_by_the_action_before_anything_waits():
    """(11) add_fact / edit_fact through the assistant's actions."""
    from fastapi import HTTPException

    from app.services.actions import profile as actions

    for answer, question in ((NINE, "Number"), ("X1234567", "Passport number")):
        with pytest.raises(HTTPException) as err:
            actions._never_an_ssn(answer, question)
        assert err.value.status_code == 422 and answer not in str(err.value.detail)
    actions._never_an_ssn("Bend", "City")  # an ordinary fact passes


@pytest.mark.asyncio
async def test_the_master_profile_leaves_a_secret_fact_out_by_itself(
    db_session, test_user
):
    """(12) master_profile.facts checks again, even with the read net off."""
    from app.services import master_profile

    conn = await db_session.connection()
    for question, answer in (
        ("Number", NINE),
        ("Passport number", "X1234567"),
        ("City", "Bend"),
    ):
        await conn.execute(
            insert(ProfileFact.__table__).values(
                id=uuid.uuid4(), user_id=test_user.id, question=question, answer=answer
            )
        )
    await db_session.commit()
    with _no_read_net(ProfileFact):
        got = await master_profile.facts(db_session, test_user.id)
    assert [(f.question, f.answer) for f in got] == [("City", "Bend")]


@pytest.mark.asyncio
async def test_the_profile_store_refuses_words_that_hold_a_number(
    db_session, test_user
):
    """(13) set_answer: a field whose own label holds one (kept by an older
    version) never takes an answer."""
    from app.profile import write

    t = Base.metadata.tables["profile_custom_fields"]
    conn = await db_session.connection()
    await conn.execute(
        insert(t).values(
            id=uuid.uuid4(),
            user_id=test_user.id,
            key="custom.oldfield",
            label=f"Is {FAKE} still the right one?",
            type="text",
            reuse="everywhere",
            created_from="form",
        )
    )
    await db_session.commit()
    with pytest.raises(write.SecretAnswer):
        await write.set_answer(
            db_session, test_user.id, "custom.oldfield", "Bend", source="form"
        )


@pytest.mark.asyncio
async def test_the_health_line_goes_down_when_one_is_stored(db_session, test_user):
    """(14) The admin's line is not a fixed sentence."""
    ssn_scrub._counted = None
    ok = await ssn_scrub.health_line(db_session)
    assert (ok["name"], ok["status"]) == (
        "Social Security numbers stored: 0",
        "healthy",
    )
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="number",
            question_text="Number",
            answer=NINE,
        )
    )
    await db_session.commit()
    ssn_scrub._counted = None
    bad = await ssn_scrub.health_line(db_session)
    assert (bad["name"], bad["status"]) == ("Social Security numbers stored: 1", "down")
    assert NINE not in json.dumps(bad)
    ssn_scrub._counted = None


@pytest.mark.asyncio
async def test_the_taught_list_leaves_a_secret_box_out_by_itself(
    client, db_session, test_user
):
    """(15) GET /v1/autofill/taught checks again, even with the read net off."""
    conn = await db_session.connection()
    for fp, answer in (
        ({"label": "Password"}, "hunter2-fake"),
        ({"label": "number", "section": "payment card"}, "4111111111111111"),
        ({"label": "City"}, "Bend"),
    ):
        await conn.execute(
            insert(TaughtField.__table__).values(
                id=uuid.uuid4(),
                user_id=test_user.id,
                site="x.example",
                fingerprint=fp,
                answer=answer,
            )
        )
    await db_session.commit()
    with _no_read_net(TaughtField):
        listed = (await client.get("/v1/autofill/taught")).json()
        bundle = (await client.get("/v1/autofill/bundle")).json()
    assert [t["label"] for t in listed] == ["City"]
    assert [t["answer"] for t in bundle["taught"]] == ["Bend"]
