"""A cover letter from the first day (spec 061, US9). Invented data.

- Me › Cover letters takes your own letter as a PDF, Word or .txt file, for
  no job yet; a PDF or Word file is kept as it is, a .txt becomes a written
  letter. Empty, too big or not-a-letter files are refused in plain words.
- "Write a draft" needs no stories: with Smart boost on, the AI writes it
  from the job and the Main résumé (personal details taken out first);
  without it, or when the AI can't, a plain template to fill in.
- A typed letter is saved only once no [blank] is left.
"""

import base64
import io
import uuid

import pytest
from docx import Document
from httpx import AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import cover_letters as letters_api
from app.config import settings
from app.models.application_profile import ApplicationProfile
from app.models.generated_document import GeneratedDocument
from app.models.resume import Resume
from app.models.user import User
from app.services import ai_service, allowance, cover_letters
from app.services.resume_pdf import render_pdf
from app.services.users import create_user
from app.utils import uploads
from tests.test_files_and_tabs_040 import _job


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    """Each test starts with the endpoints' per-minute limits unspent."""
    letters_api._limiter.reset()
    yield
    letters_api._limiter.reset()


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
LETTER = (
    "Hi Jordan,\n\nI'd like to help Northwind Labs keep its field teams running. "
    "Last spring I rebuilt a help desk queue for 40 people.\n\nSam Rivera"
)


def _docx(text: str = LETTER) -> bytes:
    d = Document()
    for line in text.split("\n"):
        d.add_paragraph(line)
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


async def _upload(
    client: AsyncClient, name: str, data: bytes, mime: str = "application/octet-stream"
):
    return await client.post(
        "/v1/cover-letters/upload", files={"file": (name, data, mime)}
    )


# --------------------------------------------------------------------------- #
# Upload
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_a_word_letter_is_kept_as_it_is_for_no_job(client: AsyncClient):
    data = _docx()
    r = await _upload(client, "../My letter.docx", data)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["file_name"] == "My letter.docx"
    listed = (await client.get("/v1/ai/cover-letters")).json()
    assert listed[0]["id"] == body["id"]
    assert (
        listed[0]["job_listing_id"] is None
        and listed[0]["file_name"] == "My letter.docx"
    )
    # Job Catcher gets the file itself and its text.
    got = (await client.get(f"/v1/autofill/cover-letters/{body['id']}")).json()
    assert got["mime"] == DOCX and got["text"].startswith("Hi Jordan,")
    assert base64.b64decode(got["pdf_base64"]) == data


@pytest.mark.asyncio
async def test_a_pdf_letter_is_kept(client: AsyncClient):
    r = await _upload(client, "letter.pdf", render_pdf(LETTER), "application/pdf")
    assert r.status_code == 201, r.text
    assert r.json()["file_name"] == "letter.pdf"


@pytest.mark.asyncio
async def test_a_txt_letter_becomes_a_written_letter(
    client: AsyncClient, db_session: AsyncSession
):
    r = await _upload(client, "letter.txt", ("﻿" + LETTER).encode("utf-8"), "text/plain")
    assert r.status_code == 201, r.text
    assert r.json()["file_name"] is None
    doc = await db_session.get(GeneratedDocument, uuid.UUID(r.json()["id"]))
    assert (
        doc.content == LETTER and doc.file_mime is None and doc.job_listing_id is None
    )
    # Its PDF is drawn like any written letter.
    pdf = await client.get(f"/v1/ai/documents/{doc.id}/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


@pytest.mark.asyncio
async def test_a_letter_from_me_can_go_with_a_job(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    up = await _upload(client, "letter.txt", LETTER.encode(), "text/plain")
    r = await client.put(
        f"/v1/saved-jobs/{sj.id}/cover-letter",
        json={"cover_letter_id": up.json()["id"]},
    )
    assert r.status_code == 204
    await db_session.refresh(sj)
    assert str(sj.cover_letter_id) == up.json()["id"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("name", "data", "said"),
    [
        ("empty.pdf", b"", "That file is empty."),
        (
            "photo.png",
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR",
            "Upload a PDF, a Word (.docx) or a plain-text (.txt) file.",
        ),
        (
            "odd.txt",
            b"Hello\x07there",
            "Upload a PDF, a Word (.docx) or a plain-text (.txt) file.",
        ),
        ("huge.txt", b"a" * (uploads.MAX_BYTES + 1), "That file is over 10 MB."),
        (
            "long.txt",
            b"word " * 2_500,
            "That cover letter is too long (over 10,000 characters).",
        ),
    ],
    ids=["empty", "image", "control", "huge", "long"],
)
async def test_what_isnt_a_letter_is_refused_in_plain_words(
    client: AsyncClient, db_session: AsyncSession, name: str, data: bytes, said: str
):
    r = await _upload(client, name, data)
    assert r.status_code == 400
    assert r.json()["detail"] == said
    assert (await client.get("/v1/ai/cover-letters")).json() == []


@pytest.mark.asyncio
async def test_a_letter_is_only_its_owners(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    other = await create_user(db_session, "other@example.com")
    await db_session.commit()
    up = await _upload(client, "letter.txt", LETTER.encode(), "text/plain")
    doc = await db_session.get(GeneratedDocument, uuid.UUID(up.json()["id"]))
    assert doc.user_id == test_user.id != other.id


# --------------------------------------------------------------------------- #
# Write a draft (no stories needed)
# --------------------------------------------------------------------------- #


async def _profile(db: AsyncSession, user: User) -> None:
    db.add(ApplicationProfile(user_id=user.id, first_name="Sam", last_name="Rivera"))
    await db.commit()


@pytest.mark.asyncio
async def test_without_smart_boost_the_draft_is_a_template_to_fill_in(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    await _profile(db_session, test_user)
    sj = await _job(db_session, test_user)

    async def never(*a, **k):  # pragma: no cover - must not be called
        raise AssertionError("no AI without Smart boost")

    monkeypatch.setattr(ai_service, "generate_cover_letter", never)
    r = await client.post("/v1/cover-letters/draft", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["how"] == "template"
    assert "Smart boost is off" in body["note"]
    assert body["text"].startswith("Hello Northwind Labs team,")
    assert "Platform Engineer" in body["text"] and body["text"].endswith("Sam Rivera")
    assert "[" in body["text"]  # the parts to fill in


@pytest.mark.asyncio
async def test_with_smart_boost_it_drafts_from_the_job_and_main_resume(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "ai_writing_on", True)
    test_user.smart_boost = True
    db_session.add(
        Resume(
            user_id=test_user.id,
            filename="main.pdf",
            mime_type="application/pdf",
            file_size_bytes=3,
            extracted_text="Sam Rivera\nsam@example.com\nHelp desk lead, 4 years.",
            is_active=True,
            is_master=True,
        )
    )
    await _profile(db_session, test_user)
    sj = await _job(db_session, test_user)
    seen: dict = {}

    async def fake(resume_text, posting, title, company):
        seen.update(resume=resume_text, title=title, company=company)
        return (
            "Hi Northwind Labs team,\n\nI led a help desk for 4 years.\n\nSam",
            "m",
            5,
        )

    monkeypatch.setattr(ai_service, "generate_cover_letter", fake)
    r = await client.post("/v1/cover-letters/draft", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["how"] == "smart_boost" and "add a story" in body["note"]
    assert body["text"].startswith("Hi Northwind Labs team,")
    assert seen["title"] == "Platform Engineer" and seen["company"] == "Northwind Labs"
    # Smart boost's promise: no name or email goes out.
    assert (
        "Sam Rivera" not in seen["resume"] and "sam@example.com" not in seen["resume"]
    )
    assert "Help desk lead" in seen["resume"]
    # A draft isn't saved until you save it.
    assert (await client.get("/v1/ai/cover-letters")).json() == []


@pytest.mark.asyncio
async def test_when_the_ai_cant_write_it_gives_the_template(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "ai_writing_on", True)
    test_user.smart_boost = True
    db_session.add(
        Resume(
            user_id=test_user.id,
            filename="m.pdf",
            mime_type="application/pdf",
            file_size_bytes=3,
            extracted_text="Help desk lead.",
            is_active=True,
        )
    )
    sj = await _job(db_session, test_user)

    async def down(*a, **k):
        raise RuntimeError("model busy")

    monkeypatch.setattr(ai_service, "generate_cover_letter", down)
    body = (
        await client.post("/v1/cover-letters/draft", json={"saved_job_id": str(sj.id)})
    ).json()
    assert body["how"] == "template" and "couldn't write one" in body["note"]


@pytest.mark.asyncio
async def test_a_draft_with_no_job_is_a_template(client: AsyncClient):
    body = (await client.post("/v1/cover-letters/draft", json={})).json()
    assert body["how"] == "template"
    assert body["text"].startswith("Hello [Company] team,")


@pytest.mark.asyncio
async def test_someone_elses_job_is_not_found(
    client: AsyncClient, db_session: AsyncSession
):
    other = await create_user(db_session, "o2@example.com")
    await db_session.commit()
    sj = await _job(db_session, other)
    r = await client.post("/v1/cover-letters/draft", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 404


# --------------------------------------------------------------------------- #
# Save a typed letter
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_a_typed_letter_saves_once_no_blank_is_left(client: AsyncClient):
    blank = await client.post(
        "/v1/cover-letters", json={"text": "Hello [Company] team,\n\nSam"}
    )
    assert blank.status_code == 400
    assert blank.json()["detail"] == "Fill in the parts in [brackets] first."
    ok = await client.post("/v1/cover-letters", json={"text": LETTER})
    assert ok.status_code == 201, ok.text
    listed = (await client.get("/v1/ai/cover-letters")).json()
    assert [x["id"] for x in listed] == [ok.json()["id"]]


# --------------------------------------------------------------------------- #
# Review fixes (PR #183): blanks of any length; every Smart boost gate; the
# AI's "[Your Name]" sign-off
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_an_untouched_template_cant_be_saved(client: AsyncClient):
    plain = (await client.post("/v1/cover-letters/draft", json={})).json()["text"]
    assert cover_letters.has_blanks(plain)
    r = await client.post("/v1/cover-letters", json={"text": plain})
    assert r.status_code == 400
    long_blank = "Hello team,\n\n[" + "a" * 120 + "]\n\nSam"
    assert cover_letters.has_blanks(long_blank)


async def _ready(
    db: AsyncSession, user: User, monkeypatch, text: str = "Help desk lead, 4 years."
):
    """Every gate open: the server's AI on, Smart boost on, a Main résumé and a job."""
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "ai_writing_on", True)
    user.smart_boost = True
    db.add(
        Resume(
            user_id=user.id,
            filename="m.pdf",
            mime_type="application/pdf",
            file_size_bytes=3,
            extracted_text=text,
            is_active=True,
            is_master=True,
        )
    )
    await _profile(db, user)
    return await _job(db, user)


def _count_calls(
    monkeypatch, reply: str = "Hi Northwind Labs team,\n\nI led a help desk.\n\nSam"
) -> list:
    calls: list = []

    async def fake(*a, **k):
        calls.append(a)
        return reply, "m", 5

    monkeypatch.setattr(ai_service, "generate_cover_letter", fake)
    return calls


async def _draft(client: AsyncClient, sj) -> dict:
    r = await client.post("/v1/cover-letters/draft", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.asyncio
async def test_draft_gates_all_open_calls_the_ai_once_and_spends_a_letter(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    sj = await _ready(db_session, test_user, monkeypatch)
    calls = _count_calls(monkeypatch)
    assert (await _draft(client, sj))["how"] == "smart_boost"
    assert len(calls) == 1
    left = (await client.get("/v1/me/smart-boost")).json()["caps_left"]
    assert left["letter"] == allowance.DEFAULTS["boost_letter"] - 1


@pytest.mark.asyncio
async def test_draft_switch_saved_off_gives_the_template(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    sj = await _ready(db_session, test_user, monkeypatch)
    calls = _count_calls(monkeypatch)
    # Turned off in another tab: the saved switch wins over this copy.
    await db_session.execute(
        update(User).where(User.id == test_user.id).values(smart_boost=False)
    )
    await db_session.commit()
    test_user.smart_boost = True
    body = await _draft(client, sj)
    assert body["how"] == "template" and calls == []


@pytest.mark.asyncio
async def test_draft_over_todays_cap_gives_the_template(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    sj = await _ready(db_session, test_user, monkeypatch)
    calls = _count_calls(monkeypatch)
    monkeypatch.setitem(allowance.DEFAULTS, "boost_letter", 0)
    body = await _draft(client, sj)
    assert body["how"] == "template" and "today" in body["note"] and calls == []


@pytest.mark.asyncio
async def test_draft_with_ai_paused_on_the_server_gives_the_template(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    sj = await _ready(db_session, test_user, monkeypatch)
    calls = _count_calls(monkeypatch)
    monkeypatch.setattr(settings, "ai_writing_on", False)
    body = await _draft(client, sj)
    assert body["how"] == "template" and "paused" in body["note"] and calls == []


@pytest.mark.asyncio
async def test_a_failed_draft_gives_the_letter_back(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    sj = await _ready(db_session, test_user, monkeypatch)

    async def down(*a, **k):
        raise RuntimeError("model busy")

    monkeypatch.setattr(ai_service, "generate_cover_letter", down)
    assert (await _draft(client, sj))["how"] == "template"
    left = (await client.get("/v1/me/smart-boost")).json()["caps_left"]
    assert left["letter"] == allowance.DEFAULTS["boost_letter"]


@pytest.mark.asyncio
@pytest.mark.parametrize("sign", ["[Name]", "[Your Name]", "[your name]"])
async def test_the_ais_name_blank_is_signed_with_your_name(
    client: AsyncClient,
    db_session: AsyncSession,
    test_user: User,
    monkeypatch,
    sign: str,
):
    sj = await _ready(db_session, test_user, monkeypatch)
    _count_calls(
        monkeypatch, f"Hi Northwind Labs team,\n\nI led a help desk.\n\nBest,\n{sign}"
    )
    body = await _draft(client, sj)
    assert body["text"].endswith("Best,\nSam Rivera")
    assert not cover_letters.has_blanks(body["text"])
