"""Spec 093: every way the attackers got a number saved, on the real routes.

Run against main at b462d20, 58 of these tests fail (the number was stored
and handed back); the other six are what must keep working (ordinary answers
still save, an ordinary box is still taught).
Only made-up numbers (123-45-6789, 900-12-4471, 123456789).
"""

from __future__ import annotations

import gzip
import json
import logging
import uuid

import pytest
from sqlalchemy import JSON, String, Text, insert, select, text, update

from app.models import Base, ssn_events
from app.models.apply import ProfileFact
from app.models.collection import Collection
from app.models.custom_answer import CustomAnswer
from app.models.saved_search import SavedSearch
from app.models.taught_field import TaughtField
from app.models.user import User
from app.services import ai_boost, master_profile, page_recordings
from app.services import autofill_bundle as bundle_svc
from app.services.ssn_guard import REMOVED
from app.utils import log_scrub

FAKE = "123-45-6789"
NINE = "123456789"
PHONE = "503-555-0199"
CUSTOM = "/v1/users/me/custom-answers"


def _has(blob, *numbers: str) -> bool:
    t = blob if isinstance(blob, str) else json.dumps(blob, default=str)
    return any(n in t for n in numbers or (FAKE, NINE, "900-12-4471"))


async def _all_text(db) -> str:
    """Every guarded column of every table, as one text (never a row's own
    id or a date: a random id can hold any four digits)."""
    out = []
    for name in sorted({*ssn_events.ANSWER_COLUMNS, *ssn_events.ECHO_COLUMNS}):
        answers, words = ssn_events.ANSWER_COLUMNS.get(name, ((), ()))
        cols = {*answers, *words, *ssn_events.ECHO_COLUMNS.get(name, ())}
        t = Base.metadata.tables[name]
        rows = await db.execute(select(*[t.c[c] for c in sorted(cols)]))
        out.extend(json.dumps(list(r), default=str) for r in rows.all())
    return "\n".join(out)


def _ca(question: str, answer, **more) -> dict:
    key = more.pop("key", None) or " ".join(question.lower().split())[:200] or "blank"
    return {
        "question_key": key,
        "question_text": question or "?",
        "answer": answer,
        **more,
    }


# ── By number: custom answers ──────────────────────────────────────────────
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "label",
    [
        "Number",
        "NSS",
        "N\u00famero de la Seguridad Social",
        "Num\u00e9ro de s\u00e9curit\u00e9 sociale",
        "SS",
        "US Social",
        "social-security-number",
        "Driver's license number",
        "Background check information",
        "Security number",
        "What is your ID?",
    ],
)
async def test_nine_digits_are_never_kept_whatever_the_label(client, db_session, label):
    r = await client.put(CUSTOM, json={"answers": [_ca(label, NINE)]})
    assert r.status_code == 200
    assert not _has(r.json())
    assert not _has(await _all_text(db_session))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "answer",
    [
        "my number is 123456789",
        "my social is 123456789",
        "SSN 123 456 789",
        "SSN\n123456789",
        "ssn123456789",
        "12\u200e3-45-6789",
        "(123) 45-6789",
        "\uff11\uff12\uff13\u30fc\uff14\uff15\u30fc\uff16\uff17\uff18\uff19",
        "DOB 01/02/1990 123 45 6789",
        "123-45-6789-1",
        "\u2022\u2022\u2022\u2022\u20226789",
        "XXX-XX 6789",
    ],
)
async def test_an_answer_that_mentions_one_is_never_kept(client, db_session, answer):
    r = await client.put(
        CUSTOM, json={"answers": [_ca("Additional information", answer)]}
    )
    assert r.status_code == 200
    stored = await _all_text(db_session)
    assert not _has(stored, "6789")


@pytest.mark.asyncio
async def test_ordinary_answers_still_save(client, db_session):
    answers = [
        _ca("Phone", "612345678"),
        _ca("Mobile number", "5035550199"),
        _ca("Foreign phone", "+31 612 34 5678"),
        _ca("ZIP code", "97201"),
        _ca("ZIP+4", "97201-1234"),
        _ca("Start date", "2026-12-24"),
        _ca("Desired salary", "$120,000"),
        _ca("Years of experience", "7"),
        _ca("Graduation year", "2019"),
        _ca("Employee ID", "123456789"),
        _ca("Requisition number", "987654321"),
    ]
    r = await client.put(CUSTOM, json={"answers": answers})
    assert r.status_code == 200
    got = {a["question_text"]: a["answer"] for a in r.json()}
    assert got == {a["question_text"]: a["answer"] for a in answers}
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert len(bundle["answers"]) == len(answers)


@pytest.mark.asyncio
async def test_the_words_beside_an_answer_never_hold_one(client, db_session):
    r = await client.put(
        CUSTOM,
        json={
            "answers": [
                _ca(f"Is {FAKE} your correct number?", "Yes", key="q1"),
                _ca("Pick one", "First", key="q2", options=["First", FAKE, "Second"]),
                _ca("Site", "Yes", key="q3", host=f"{FAKE}.example.com"),
            ]
        },
    )
    assert r.status_code == 200
    assert not _has(r.json())
    assert not _has(await _all_text(db_session))
    r = await client.post(
        "/v1/profile/custom-fields", json={"label": f"My number {FAKE}"}
    )
    assert not _has(await _all_text(db_session))


# ── By name: the taught-box route ──────────────────────────────────────────
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fingerprint,answer",
    [
        ({"label": "Social Security Number"}, "6789"),
        ({"label": "Last 4 of SSN"}, "6789"),
        ({"label": "Social Security Number"}, "no. 123456789"),
        ({"label": "Social Security Number"}, "12345-6789"),
        ({"label": "Social Security Number"}, "123456789 thanks"),
        ({"label": "SSN"}, "\u2022\u2022\u2022\u2022\u20226789"),
        ({"label": "SSN"}, "123"),
        ({"label": "", "name": "ssn", "id": "ssn"}, NINE),
        ({"name": "social_security_number", "id": "applicant_ssn"}, NINE),
        ({"label": "Number", "placeholder": "###-##-####"}, "6789"),
        ({"label": "Number"}, NINE),
        ({"label": "Password"}, "hunter2-fake"),
        ({"label": "PIN"}, "4471"),
        ({"label": "Card number"}, "4111111111111111"),
        ({"label": "CVV"}, "737"),
        ({"label": "Verification code"}, "481516"),
        ({"label": "Mother's maiden name"}, "Calloway"),
        ({"label": "Routing number"}, "000123456"),
        ({"label": "Identification Number"}, "12345-6789"),
    ],
)
async def test_a_secret_box_is_never_taught(client, db_session, fingerprint, answer):
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fingerprint, "answer": answer},
    )
    assert r.status_code == 201 and r.json() == {"id": None}
    assert (await db_session.scalars(select(TaughtField))).all() == []
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["taught"] == []


@pytest.mark.asyncio
async def test_an_ordinary_box_is_still_taught_and_an_edit_is_checked(
    client, db_session
):
    r = await client.post(
        "/v1/autofill/taught",
        json={
            "site": "x.example",
            "fingerprint": {"label": "Mobile", "name": "phone", "type": "tel"},
            "answer": "612345678",
        },
    )
    tid = r.json()["id"]
    assert r.status_code == 201 and tid
    for bad in (FAKE, "XXX-XX-6789", "123/45/6789"):
        r = await client.patch(f"/v1/autofill/taught/{tid}", json={"answer": bad})
        assert r.status_code == 200
    row = await db_session.scalar(select(TaughtField))
    await db_session.refresh(row)
    assert row.answer == "612345678"  # a phone box keeps its nine digits


@pytest.mark.asyncio
async def test_old_taught_rows_under_a_secret_label_are_never_handed_back(
    client, db_session, test_user
):
    conn = await db_session.connection()
    for fp, answer in (
        ({"label": "Last 4 of SSN"}, "6789"),
        ({"label": "Password"}, "hunter2-fake"),
        ({"label": "", "name": "ssn"}, NINE),
        ({"label": "Number"}, NINE),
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
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["taught"] == []
    assert (await client.get("/v1/autofill/taught")).json() == []


# ── Facts and the profile ─────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_a_fact_asked_number_never_takes_nine_digits(
    client, db_session, test_user
):
    fid = uuid.uuid4()
    conn = await db_session.connection()
    await conn.execute(
        insert(ProfileFact.__table__).values(
            id=fid, user_id=test_user.id, question="Number", answer="42"
        )
    )
    await db_session.commit()
    r = await client.patch(f"/v1/profile-facts/{fid}", json={"answer": NINE})
    assert r.status_code == 422
    assert "Social Security" in r.json()["detail"]
    assert not _has(await _all_text(db_session))


@pytest.mark.asyncio
async def test_no_profile_field_takes_nine_digits_but_a_phone_does(client, db_session):
    r = await client.put(
        "/v1/users/me/application-profile",
        json={"first_name": "Wren", "address_line2": NINE, "phone": "612345678"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["phone"] == "612345678"
    assert not _has(body, NINE)
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["profile"]["phone"] == "612345678"
    assert not _has(bundle, NINE)


@pytest.mark.asyncio
async def test_the_master_profile_never_tells_the_ai(client, db_session, test_user):
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="number",
            question_text="Number",
            answer=NINE,
        )
    )
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="info",
            question_text="Additional information",
            answer="my number is 123456789 and I can start in May, thank you very much",
        )
    )
    await db_session.commit()
    told = await master_profile.profile_text(db_session, test_user)
    assert not _has(told, NINE)


# ── Every other store ─────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_a_note_keeps_everything_but_the_number(db_session, test_user):
    c = Collection(
        user_id=test_user.id,
        name="Leads",
        description=f"For the background check my SSN is {FAKE}. Call {PHONE}.",
    )
    s = SavedSearch(user_id=test_user.id, name="x", q=f"analyst {FAKE}")
    db_session.add_all([c, s])
    await db_session.commit()
    await db_session.refresh(c)
    assert (
        c.description == f"For the background check my SSN is {REMOVED}. Call {PHONE}."
    )
    assert not _has(await _all_text(db_session), FAKE)


@pytest.mark.asyncio
async def test_a_write_that_skips_the_mapped_object_is_scrubbed_too(
    db_session, test_user
):
    """``update(Model).values(...)`` never passes the flush net: the same
    scrub runs on the statement itself."""
    told = [{"q": "Identification Number", "a": FAKE}, {"q": "City", "a": "Bend"}]
    await db_session.execute(
        update(User).where(User.id == test_user.id).values(forgotten_answers=told)
    )
    await db_session.execute(
        insert(Collection).values(
            id=uuid.uuid4(), user_id=test_user.id, name="n", description=f"it is {FAKE}"
        )
    )
    await db_session.execute(
        insert(Collection),
        [
            {
                "id": uuid.uuid4(),
                "user_id": test_user.id,
                "name": "m",
                "description": f"x {FAKE}",
            }
        ],
    )
    await db_session.commit()
    stored = await _all_text(db_session)
    assert not _has(stored, FAKE) and "Bend" in stored


@pytest.mark.asyncio
async def test_a_saved_page_is_scrubbed_as_it_reads(db_session, test_user):
    html = (
        "<label for=f17>Identification Number</label>"
        '<input id=f17 name=field_17 value="123456789">'
        '<input value="XXX/XX/6789"><p>12\u200e3-45-6789</p>'
        "<span>123</span>-<span>45</span>-<span>6789</span>"
        f"<p>Call {PHONE}</p>"
    )
    body = {
        "kind": page_recordings.KIND,
        "url": "https://x.example/apply",
        "frames": [
            {"frameId": 0, "html": html, "boxes": [{"label": "Number", "value": NINE}]}
        ],
    }
    rec = await page_recordings.add(
        db_session, test_user.id, gzip.compress(json.dumps(body).encode())
    )
    await db_session.commit()
    _, out = await page_recordings.file(db_session, rec.id)
    page = gzip.decompress(out).decode()
    assert not _has(page, NINE, "6789") and PHONE in page


# ── Every way out ─────────────────────────────────────────────────────────
def test_what_the_ai_is_told(monkeypatch):
    for told in (
        "Identification Number: 123456789",
        "my social is 123456789",
        "ssn 123 456 789",
        "(123) 45-6789",
        "12\u200e3-45-6789",
        "\u25cf\u25cf\u25cf\u25cf\u25cf6789",
        "last 4 of SSN: 6789",
    ):
        assert not _has(ai_boost.strip_pii(told), "6789"), told


def test_a_log_line_never_carries_one(caplog):
    log_scrub.install()
    log = logging.getLogger("test.ssn093")
    with caplog.at_level(logging.INFO):
        log.info("saved %s", "my social is 123456789")
        log.info("saved", extra={"answer": FAKE, "nested": {"q": "SSN", "a": NINE}})
        log.info("GET /v1/jobs/search?q=123%2D45%2D6789&x=123%2045%206789")
        log.info("row %s", {"answer": "(123) 45-6789"})
        try:
            raise ValueError("Failing row contains (Number, 123456789)")
        except ValueError:
            log.exception("write failed")
    for rec in caplog.records:
        line = logging.Formatter("%(message)s").format(rec)
        blob = line + json.dumps(
            {k: v for k, v in rec.__dict__.items() if k in ("answer", "nested")},
            default=str,
        )
        assert not _has(blob, FAKE, NINE, "6789", "123%2D45"), blob


def test_a_warning_is_a_log_line_too():
    log_scrub.install()
    assert log_scrub.warnings_captured()


@pytest.mark.asyncio
async def test_a_refused_request_never_repeats_what_was_sent(client):
    r = await client.put(
        CUSTOM,
        json={
            "answers": [
                {"question_key": "n", "question_text": "Number", "answer": 123456789}
            ]
        },
    )
    assert r.status_code == 422
    assert not _has(r.text, NINE)
    assert "answer" in r.text  # still says where the problem is


@pytest.mark.asyncio
async def test_a_database_error_never_reaches_a_log_with_the_row(db_session, caplog):
    from app.database import no_row_detail

    class Orig(Exception):
        pass

    err = Orig(
        'new row for relation "custom_answers" violates check constraint "ck_x"\n'
        "DETAIL:  Failing row contains (u1, number, Number, 123456789, 2026)."
    )
    assert "123456789" not in no_row_detail(str(err))
    assert "ck_x" in no_row_detail(str(err))


# ── The standing proof ────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_the_admin_line_counts_zero_and_counts_what_is_there(
    admin_client, db_session, admin_user
):
    r = await admin_client.get("/v1/admin/ssn-check")
    assert r.status_code == 200
    assert r.json() == {"stored": 0, "line": "Social Security numbers stored: 0"}
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=admin_user.id,
            question_key="number",
            question_text="Number",
            answer=NINE,
        )
    )
    await conn.execute(
        insert(ProfileFact.__table__).values(
            id=uuid.uuid4(), user_id=admin_user.id, question="Anything", answer=FAKE
        )
    )
    await db_session.commit()
    r = await admin_client.get("/v1/admin/ssn-check")
    assert r.json()["stored"] == 2
    assert not _has(r.text, NINE, FAKE)  # a count only, never a value
    health = (await admin_client.get("/v1/admin/health")).json()
    assert any(s["name"].startswith("Social Security numbers stored") for s in health)


@pytest.mark.asyncio
async def test_the_count_is_for_admins_only(client):
    assert (await client.get("/v1/admin/ssn-check")).status_code in (401, 403)


def test_every_text_column_is_guarded_or_listed_with_a_reason():
    """A new text column is scrubbed on every write without anyone asking.
    One that must be left alone is added to ``EXEMPT`` with its reason, and
    to the list below: this test fails until someone looks."""
    left_alone = set()
    for table in Base.metadata.tables.values():
        for c in ssn_events.text_columns(table):
            guarded = (
                c.name in ssn_events.ECHO_COLUMNS.get(table.name, ())
                or c.name in (ssn_events.ANSWER_COLUMNS.get(table.name, ((), ()))[0])
            )
            reason = ssn_events.exempt_reason(table.name, c)
            assert guarded != bool(reason), f"{table.name}.{c.name}"
            if reason:
                left_alone.add(f"{table.name}.{c.name}")
    # Anything named like an answer is never left alone.
    answerish = {n for n in left_alone if n.split(".")[1] in ANSWERISH}
    assert answerish == set()
    listed = set(
        (
            pytest.importorskip("pathlib").Path(__file__).parent
            / "data"
            / "ssn_columns_left_alone.txt"
        )
        .read_text(encoding="utf-8")
        .split()
    )
    assert left_alone == listed, sorted(left_alone ^ listed)
    assert set(ssn_events.EXEMPT) <= left_alone


ANSWERISH = {
    "answer", "answers", "value", "value_text", "old_value", "new_value", "notes", "note",
    "text", "content", "description", "question", "question_text", "label", "title",
    "body", "result", "payload", "data_text", "extracted_text", "message", "messages",
}  # fmt: skip


def test_every_answer_column_is_text_the_net_reads():
    for table, (cols, words) in ssn_events.ANSWER_COLUMNS.items():
        t = Base.metadata.tables[table]
        for c in (*cols, *words):
            assert isinstance(t.c[c].type, String | Text | JSON), f"{table}.{c}"


def test_no_code_can_switch_the_net_off():
    """The option that marks a statement as already checked is the net's
    own: nothing else in the app may set it."""
    from pathlib import Path

    app = Path(__file__).parent.parent / "app"
    users = [
        str(p.relative_to(app))
        for p in app.rglob("*.py")
        if "_ssn_checked" in p.read_text(encoding="utf-8") and p.name != "ssn_events.py"
    ]
    assert users == []


@pytest.mark.asyncio
async def test_the_scrub_removes_masked_and_named_ones_too(db_session, test_user):
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.services import ssn_scrub

    conn = await db_session.connection()
    for key, question, answer in (
        ("a", "Favourite", "XXX-XX-6789"),
        ("b", "Favourite two", "XXXXX6789"),
        ("c", "Identification Number", "my SSN is 123456789"),
        ("d", "Number", NINE),
        ("e", "Phone", "612345678"),
    ):
        await conn.execute(
            insert(CustomAnswer.__table__).values(
                user_id=test_user.id,
                question_key=key,
                question_text=question,
                answer=answer,
            )
        )
    await db_session.commit()
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    assert await ssn_scrub.scrub(factory) >= 4
    left = (
        (await db_session.execute(text("SELECT question_key FROM custom_answers")))
        .scalars()
        .all()
    )
    assert left == ["e"]
    assert await ssn_scrub.count(factory) == 0


@pytest.mark.asyncio
async def test_bundle_never_hands_back_what_an_older_version_kept(
    client, db_session, test_user
):
    conn = await db_session.connection()
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="s s",
            question_text="S.S. #",
            answer=NINE,
        )
    )
    await conn.execute(
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="last 4",
            question_text="Last 4",
            answer="6789",
        )
    )
    await db_session.commit()
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["answers"] == []
    assert (await client.get(CUSTOM)).json() == []
    assert bundle_svc is not None
