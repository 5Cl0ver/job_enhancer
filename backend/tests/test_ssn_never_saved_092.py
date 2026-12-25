"""Spec 092: a Social Security number is never kept, handed out, sent to the
AI or logged, whatever its box was called.

The incident: a site labelled a box "Identification Number"; the number
typed there (###-##-####) was learned as an ordinary saved answer and came
back in the master profile. Only made-up numbers here (123-45-6789,
900-12-4471).
"""

from __future__ import annotations

import gzip
import json
import logging
import uuid

import httpx
import pytest
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.page_recording import PageRecording
from app.models.ssn_events import ANSWER_COLUMNS
from app.models.taught_field import TaughtField
from app.profile import migrate, store, write
from app.profile.models import ProfileAnswer, ProfileAnswerHistory, ProfileCustomField
from app.services import ai_boost, master_profile, page_recordings, ssn_scrub
from app.services import autofill_bundle as bundle_svc
from app.utils import log_scrub

FAKE = "123-45-6789"
FAKE2 = "900-12-4471"
PHONE = "503-555-0199"
ZIP4 = "97201-1234"
CUSTOM = "/v1/users/me/custom-answers"


def _has(text, *numbers: str) -> bool:
    blob = text if isinstance(text, str) else json.dumps(text, default=str)
    return any(n in blob for n in numbers or (FAKE, FAKE2, "123456789"))


async def _stored(db) -> str:
    """Everything every answer table holds, as one text."""
    out = []
    for table in ANSWER_COLUMNS:
        for model in (
            ProfileAnswer,
            ProfileAnswerHistory,
            CustomAnswer,
            TaughtField,
            ProfileFact,
        ):
            if model.__tablename__ != table:
                continue
            t = model.__table__
            rows = (await db.execute(select(t))).mappings().all()
            out.extend(json.dumps(dict(r), default=str) for r in rows)
    fields = (await db.execute(select(ProfileCustomField.__table__))).mappings().all()
    out.extend(json.dumps(dict(r), default=str) for r in fields)
    return "\n".join(out)


def _ca(key: str, question: str, answer: str) -> dict:
    return {"question_key": key, "question_text": question, "answer": answer}


# ── The incident, end to end ──────────────────────────────────────────────
@pytest.mark.asyncio
@pytest.mark.parametrize("label", ["Identification Number", "Favourite number"])
@pytest.mark.parametrize("value", [FAKE, "900 12 4471", "900.12.4471"])
async def test_incident_form_answer_is_never_kept(
    client, db_session, test_user, label, value
):
    await migrate.run_user(db_session, test_user, "apply")
    await db_session.commit()
    r = await client.post(
        "/v1/profile/form-answers",
        json={
            "site": "careers.example.com",
            "items": [
                {"wording": label, "kind": "text", "value": value, "widget": "text"},
                {
                    "wording": "Desired salary",
                    "kind": "text",
                    "value": "75,000",
                    "widget": "text",
                },
            ],
        },
    )
    assert r.status_code == 200, r.text
    stored = await _stored(db_session)
    assert not _has(stored, FAKE, FAKE2, "900 12 4471", "900.12.4471")
    assert "75,000" in stored  # the rest of the batch is kept
    assert label not in stored  # no field was made for it
    text = await master_profile.profile_text(db_session, test_user)
    assert not _has(text, FAKE, FAKE2, "900 12 4471", "900.12.4471")
    b = await bundle_svc.build_bundle(db_session, test_user.id, test_user.email)
    assert not _has(b, FAKE, FAKE2, "900 12 4471", "900.12.4471")


@pytest.mark.asyncio
@pytest.mark.parametrize("store_on", [False, True])
async def test_incident_custom_answers_route(client, db_session, test_user, store_on):
    if store_on:
        await migrate.run_user(db_session, test_user, "apply")
        await db_session.commit()
    r = await client.put(
        CUSTOM,
        json={
            "answers": [
                _ca("identification number", "Identification Number", FAKE),
                _ca("lucky number", "Lucky number", FAKE2),
                _ca("emergency contact phone", "Emergency contact phone", PHONE),
            ]
        },
    )
    assert r.status_code == 200, r.text
    assert not _has(r.json())
    assert PHONE in json.dumps(r.json())
    assert not _has(await _stored(db_session))
    assert not _has((await client.get(CUSTOM)).json())
    assert not _has((await client.get("/v1/autofill/bundle")).json())
    assert not _has(await master_profile.profile_text(db_session, test_user))


@pytest.mark.asyncio
async def test_nine_digits_under_an_id_box_refused_phone_kept(client, db_session):
    r = await client.put(
        CUSTOM,
        json={
            "answers": [
                _ca("national id", "National ID", "123456789"),
                _ca("employee id", "Employee ID", "987654321"),
                _ca("zip", "ZIP code", ZIP4),
            ]
        },
    )
    assert r.status_code == 200, r.text
    stored = await _stored(db_session)
    assert "123456789" not in stored
    assert "987654321" in stored and ZIP4 in stored


# ── Each write path ───────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_teach_and_edit_taught(client, db_session):
    fp = {"label": "Identification Number", "id": "id_number"}
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fp, "answer": FAKE},
    )
    assert r.status_code == 201 and r.json() == {"id": None}
    ok = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": {"label": "Phone"}, "answer": PHONE},
    )
    tid = ok.json()["id"]
    assert tid
    r = await client.patch(f"/v1/autofill/taught/{tid}", json={"answer": FAKE2})
    assert r.status_code == 200
    stored = await _stored(db_session)
    assert not _has(stored) and PHONE in stored


@pytest.mark.asyncio
async def test_a_refused_teach_keeps_the_box_as_it_was(client, db_session):
    """A ZIP+4 under a Django-style name stays; so does the old answer when
    a later teach is refused."""
    fp = {
        "label": "zip code",
        "id": "id_zip",
        "section": "voluntary self-identification",
    }
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fp, "answer": ZIP4},
    )
    assert r.json()["id"]
    r = await client.post(
        "/v1/autofill/taught",
        json={"site": "x.example", "fingerprint": fp, "answer": FAKE},
    )
    assert r.json() == {"id": None}
    stored = await _stored(db_session)
    assert ZIP4 in stored and not _has(stored)
    taught = (await client.get("/v1/autofill/bundle")).json()["taught"]
    assert [t["answer"] for t in taught] == [ZIP4]


@pytest.mark.asyncio
async def test_store_refuses_whoever_calls(db_session, test_user):
    await migrate.run_user(db_session, test_user, "apply")
    with pytest.raises(store.Refused):
        await store.save_answer(
            db_session, test_user.id, "contact.phone", FAKE, source="you"
        )
    field = await write.create_custom_field(
        db_session,
        test_user.id,
        label="Identification Number",
        type="text",
        created_from="you",
    )
    with pytest.raises(store.Refused):  # nine digits, by the field's own label
        await store.save_answer(
            db_session, test_user.id, field.key, "123456789", source="form"
        )
    with pytest.raises(write.ProfileError):
        await write.set_answer(
            db_session, test_user.id, "contact.phone", FAKE2, source="you"
        )
    assert not _has(await _stored(db_session))


@pytest.mark.asyncio
async def test_the_net_under_every_writer(db_session, test_user):
    """A path nobody listed: an ORM write is dropped at the flush."""
    db_session.add(
        CustomAnswer(
            user_id=test_user.id,
            question_key="q1",
            question_text="Anything",
            answer=FAKE,
        )
    )
    db_session.add(
        CustomAnswer(
            user_id=test_user.id, question_key="q2", question_text="Phone", answer=PHONE
        )
    )
    await db_session.flush()
    stored = await _stored(db_session)
    assert not _has(stored) and PHONE in stored
    row = await db_session.get(CustomAnswer, (test_user.id, "q2"))
    row.answer = FAKE2  # a change that puts one in: the old value stays
    await db_session.flush()
    await db_session.refresh(row)
    assert row.answer == PHONE


# ── Each read path: a number an older version kept ────────────────────────
async def _raw(db, stmt):
    """Straight to the database, past the session's own net (as a row
    written by a version before the guard was)."""
    return await (await db.connection()).execute(stmt)


async def _old_rows(db, user) -> None:
    """Rows written before the guard (straight into the tables)."""
    await _raw(
        db,
        insert(CustomAnswer.__table__).values(
            user_id=user.id,
            question_key="identification number",
            question_text="Identification Number",
            answer=FAKE,
        ),
    )
    await _raw(
        db,
        insert(CustomAnswer.__table__).values(
            user_id=user.id,
            question_key="phone2",
            question_text="Other phone",
            answer=PHONE,
        ),
    )
    await _raw(
        db,
        insert(TaughtField.__table__).values(
            id=uuid.uuid4(),
            user_id=user.id,
            site="x.example",
            fingerprint={"label": "Identification Number"},
            answer=FAKE2,
        ),
    )
    await _raw(
        db,
        insert(TaughtField.__table__).values(
            id=uuid.uuid4(),
            user_id=user.id,
            site="y.example",
            fingerprint={"label": "zip code", "id": "id_zip"},
            answer=ZIP4,
        ),
    )
    await _raw(
        db,
        insert(ProfileFact.__table__).values(
            id=uuid.uuid4(),
            user_id=user.id,
            question="Identification Number",
            answer=FAKE,
        ),
    )
    await db.commit()


@pytest.mark.asyncio
async def test_old_rows_are_never_read_back(client, db_session, test_user):
    await _old_rows(db_session, test_user)
    assert _has(await _stored(db_session))  # really there
    assert not _has((await client.get(CUSTOM)).json())
    b = (await client.get("/v1/autofill/bundle")).json()
    assert not _has(b)
    assert PHONE in json.dumps(b) and ZIP4 in json.dumps(b)
    assert not _has((await client.get("/v1/autofill/taught")).json())
    assert not _has(await master_profile.profile_text(db_session, test_user))
    facts = await master_profile.facts(db_session, test_user.id, limit=None)
    assert not _has([f.answer for f in facts])
    export = await client.get("/v1/users/me/export")
    assert export.status_code == 200 and not _has(export.text)


@pytest.mark.asyncio
async def test_old_store_row_is_never_read_back(db_session, test_user):
    await migrate.run_user(db_session, test_user, "apply")
    field = await write.create_custom_field(
        db_session,
        test_user.id,
        label="Identification Number",
        type="text",
        created_from="you",
    )
    await _raw(
        db_session,
        insert(ProfileAnswer.__table__).values(
            id=uuid.uuid4(),
            user_id=test_user.id,
            field_key=field.key,
            scope="everywhere",
            value=FAKE,
            value_text=FAKE,
            source="form",
            use_count=0,
            seen_count=1,
            legacy_keys=["identification number"],
            created_at=store.now(),
            updated_at=store.now(),
        ),
    )
    await db_session.commit()
    assert await store.user_answers(db_session, test_user.id) == [] or not _has(
        [a.value_text for a in await store.user_answers(db_session, test_user.id)]
    )
    assert await store.get_answer(db_session, test_user.id, field.key) is None
    assert not _has(await master_profile.profile_text(db_session, test_user))
    b = await bundle_svc.build_bundle(db_session, test_user.id, test_user.email)
    assert not _has(b)


@pytest.mark.asyncio
async def test_scrub_at_start_removes_them_and_nothing_else(
    engine, db_session, test_user
):
    await _old_rows(db_session, test_user)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    assert await ssn_scrub.scrub(factory) == 3
    stored = await _stored(db_session)
    assert not _has(stored)
    assert PHONE in stored and ZIP4 in stored
    assert await ssn_scrub.scrub(factory) == 0  # a second run finds nothing


@pytest.mark.asyncio
async def test_long_text_that_mentions_one_keeps_the_rest(
    engine, client, db_session, test_user
):
    """An essay that only mentions a number is not deleted: it is read with
    the number replaced, and the scrub at start rewrites it."""
    essay = f"I managed a budget of {FAKE} across four teams in 2019."
    await _raw(
        db_session,
        insert(CustomAnswer.__table__).values(
            user_id=test_user.id,
            question_key="project",
            question_text="Tell us about a project",
            answer=essay,
        ),
    )
    await db_session.commit()
    got = (await client.get(CUSTOM)).json()
    assert not _has(got)
    assert essay.replace(FAKE, "[removed]") in json.dumps(got)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    assert await ssn_scrub.scrub(factory) == 1
    stored = await _stored(db_session)
    assert not _has(stored) and "across four teams" in stored
    assert await ssn_scrub.scrub(factory) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "answer", ["[removed]", "123/45/6789", "123_45_6789", "123:45:6789"]
)
async def test_what_a_scrub_leaves_is_never_kept_as_an_answer(
    client, db_session, answer
):
    """Job Catcher's last net sends "[removed]" in place of a number: the
    app never keeps that (or a number written with other marks) as an
    answer, and keeps the rest of the batch."""
    res = await client.put(
        CUSTOM,
        json={
            "answers": [
                _ca("how did you hear", "How did you hear about us?", answer),
                _ca("notice", "Notice period", "2 weeks"),
            ]
        },
    )
    assert res.status_code == 200
    stored = await _stored(db_session)
    assert answer not in stored and "2 weeks" in stored


# ── The AI, the connector, the logs, saved pages ──────────────────────────
@pytest.mark.asyncio
async def test_nothing_shaped_like_one_leaves_for_the_ai(monkeypatch):
    sent = []

    def reply(request: httpx.Request) -> httpx.Response:
        sent.append(request.content.decode())
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(reply))
    await ai_boost.post_chat(
        "any-model",
        [
            {"role": "system", "content": "Answer the question."},
            {
                "role": "user",
                "content": f"Identification Number: {FAKE}. SSN 900124471. Phone {PHONE}",
            },
        ],
        50,
    )
    assert len(sent) == 1
    assert not _has(sent[0], FAKE, "900124471")
    assert PHONE in sent[0]


def test_strip_pii_takes_every_shape():
    out = ai_boost.strip_pii(f"a {FAKE} b 900 12 4471 c 900.12.4471 d {PHONE}")
    assert not _has(out, FAKE, "900 12 4471", "900.12.4471")
    assert PHONE in out or "[phone]" in out


@pytest.mark.asyncio
async def test_connector_reply_is_checked_and_fails_closed():
    from fastmcp.exceptions import ToolError

    from app.mcp_server import _NoSsn

    class Block:
        def __init__(self, text):
            self.text = text

    class Result:
        def __init__(self):
            self.content = [Block(f"Identification Number: {FAKE}")]
            self.structured_content = {"result": f"x {FAKE2}"}

    class Ctx:
        class message:  # noqa: N801
            name = "get_master_profile"

    async def call_next(_):
        return Result()

    got = await _NoSsn().on_call_tool(Ctx(), call_next)
    assert not _has(got.content[0].text) and not _has(got.structured_content)

    class Broken:
        @property
        def content(self):
            raise RuntimeError("boom")

    async def broken(_):
        return Broken()

    with pytest.raises(ToolError):
        await _NoSsn().on_call_tool(Ctx(), broken)


def test_no_log_line_carries_one(caplog):
    log_scrub.install()
    with caplog.at_level(logging.INFO):
        logging.getLogger("anything").info("saved answer %s for %s", FAKE, "user")
        try:
            raise ValueError(f"bad value {FAKE2}")
        except ValueError:
            logging.getLogger("anything").exception("failed")
    text = (
        "\n".join(r.getMessage() + (r.exc_text or "") for r in caplog.records)
        + caplog.text
    )
    assert not _has(text)
    assert "[removed]" in text


def _page(html: str, box: str = FAKE, label: str = "ID") -> bytes:
    body = {
        "kind": "job_catcher_recording",
        "version": "0.98.0",
        "url": "https://boards.example.com/acme/jobs/123",
        "replaced": 0,
        "frames": [
            {"frameId": 0, "html": html, "boxes": [{"label": label, "value": box}]}
        ],
    }
    return gzip.compress(json.dumps(body).encode())


@pytest.mark.asyncio
async def test_saved_pages_never_hold_one(db_session, test_user):
    data = _page(f"<input name='idn' value='{FAKE}'><input value='{PHONE}'>")
    rec = await page_recordings.add(db_session, test_user.id, data)
    await db_session.commit()
    _, out = await page_recordings.file(db_session, rec.id)
    text = gzip.decompress(out).decode()
    assert not _has(text) and PHONE in text
    # One saved before the guard: scrubbed on its way out.
    old = uuid.uuid4()
    await _raw(
        db_session,
        insert(PageRecording.__table__).values(
            id=old, user_id=test_user.id, size=len(data), raw_size=1, data=data
        ),
    )
    await db_session.commit()
    _, out = await page_recordings.file(db_session, old)
    assert not _has(gzip.decompress(out).decode())
    clean = _page(f"<input value='{PHONE}'>", box=PHONE, label="Phone")
    assert page_recordings.scrubbed(clean) is clean


@pytest.mark.asyncio
async def test_facts_refuse_one(client, db_session, test_user):
    fid = uuid.uuid4()
    await _raw(
        db_session,
        insert(ProfileFact.__table__).values(
            id=fid, user_id=test_user.id, question="Start date", answer="Aug 1"
        ),
    )
    await db_session.commit()
    r = await client.patch(f"/v1/profile-facts/{fid}", json={"answer": FAKE})
    assert r.status_code == 422
    assert not _has(await _stored(db_session))


@pytest.mark.asyncio
async def test_no_profile_field_ever_holds_one(client, db_session):
    r = await client.put(
        "/v1/users/me/application-profile",
        json={"first_name": "Wren", "address_line2": FAKE, "phone": PHONE},
    )
    assert r.status_code == 200, r.text
    assert not _has(r.json())
    b = (await client.get("/v1/autofill/bundle")).json()
    assert not _has(b) and "[removed]" not in json.dumps(b["profile"])
    assert b["profile"]["first_name"] == "Wren" and b["profile"]["phone"] == PHONE
