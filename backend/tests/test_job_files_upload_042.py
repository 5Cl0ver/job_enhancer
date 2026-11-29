"""Your own files on each job (spec 042). Invented data.

- A résumé file uploaded on a job becomes THAT job's résumé: never the usual
  one, and no other job changes.
- A cover letter file uploaded on a job becomes the job's letter, kept and
  served as it is (PDF or Word), its text read for cover-letter text boxes.
- Files are checked by what they are, not what they're called; too big,
  empty or anything else is refused in plain words.
- Another user's job is never touched.
"""

import io

import pytest
from docx import Document
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.resume import Resume
from app.models.user import User
from app.services.resume_pdf import render_pdf
from app.services.users import create_user
from app.utils import uploads
from tests.test_files_and_tabs_040 import _job

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _pdf(text: str = "Sam Rivera\nField technician at Northwind Labs") -> bytes:
    return render_pdf(text)


def _docx(
    text: str = "Hi Jordan,\nI'd like to join Northwind Labs.\nSam Rivera",
) -> bytes:
    d = Document()
    for line in text.split("\n"):
        d.add_paragraph(line)
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


@pytest.mark.asyncio
async def test_a_resume_file_becomes_only_that_jobs(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    usual = Resume(
        user_id=test_user.id,
        filename="usual.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
        file_data=_pdf(),
        is_active=True,
    )
    db_session.add(usual)
    a = await _job(db_session, test_user)
    b = await _job(db_session, test_user)
    r = await client.post(
        f"/v1/saved-jobs/{a.id}/resume/upload",
        files={"file": ("../../etc/Sam résumé.PDF", _pdf(), "application/pdf")},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["filename"] == "Sam résumé.pdf"  # no folders, its real ending
    await db_session.refresh(a)
    await db_session.refresh(b)
    await db_session.refresh(usual)
    assert str(a.resume_id) == body["resume_id"] and a.resume_usual is False
    assert b.resume_id is None
    assert usual.is_active is True
    made = await db_session.get(Resume, a.resume_id)
    assert made.is_active is False and made.is_master is False
    assert "Northwind" in (made.extracted_text or "")
    # Job Catcher downloads the very file.
    got = await client.get(f"/v1/autofill/resumes/{made.id}/file")
    assert got.status_code == 200 and got.content == made.file_data


@pytest.mark.asyncio
async def test_a_cover_letter_file_is_kept_as_it_is(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    data = _docx()
    r = await client.post(
        f"/v1/saved-jobs/{sj.id}/cover-letter/upload",
        files={"file": ("my letter.docx", data, "application/octet-stream")},
    )
    assert r.status_code == 201, r.text
    await db_session.refresh(sj)
    assert str(sj.cover_letter_id) == r.json()["id"]
    # Job Catcher gets the Word file itself, and its text for text boxes.
    got = (await client.get(f"/v1/autofill/cover-letters/{r.json()['id']}")).json()
    assert got["mime"] == DOCX and got["filename"] == "my letter.docx"
    assert got["text"].startswith("Hi Jordan,")
    import base64

    assert base64.b64decode(got["pdf_base64"]) == data
    # The app's download is the same file, with its type.
    dl = await client.get(f"/v1/ai/documents/{r.json()['id']}/pdf")
    assert dl.status_code == 200 and dl.content == data
    assert dl.headers["content-type"].startswith(DOCX)
    # Listed under its own name; its text can't be "edited" (the file goes out).
    listed = (await client.get("/v1/ai/cover-letters")).json()
    assert listed[0]["file_name"] == "my letter.docx"
    edit = await client.patch(
        f"/v1/ai/documents/{r.json()['id']}", json={"edited_content": "Other text"}
    )
    assert edit.status_code == 422


@pytest.mark.asyncio
async def test_uploading_again_replaces_the_jobs_own_file(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    url = f"/v1/saved-jobs/{sj.id}/cover-letter/upload"
    first = await client.post(
        url, files={"file": ("a.pdf", _pdf("Letter one"), "application/pdf")}
    )
    again = await client.post(
        url, files={"file": ("b.pdf", _pdf("Letter two"), "application/pdf")}
    )
    assert first.json()["id"] == again.json()["id"]
    assert again.json()["filename"] == "b.pdf"


@pytest.mark.asyncio
async def test_files_are_checked_by_what_they_are(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    for name, data, mime in [
        ("letter.pdf", b"<script>alert(1)</script>", "application/pdf"),
        ("letter.pdf", b"", "application/pdf"),
        ("notes.zip", b"PK\x03\x04 not a word file", "application/zip"),
        ("big.pdf", b"%PDF-1.4\n" + b"0" * (uploads.MAX_BYTES + 1), "application/pdf"),
    ]:
        for kind in ("resume", "cover-letter"):
            r = await client.post(
                f"/v1/saved-jobs/{sj.id}/{kind}/upload",
                files={"file": (name, data, mime)},
            )
            assert r.status_code == 400, (name, kind, r.text)
    await db_session.refresh(sj)
    assert sj.resume_id is None and sj.cover_letter_id is None


@pytest.mark.asyncio
async def test_never_on_someone_elses_job(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    other = await create_user(db_session, email="avery@test.dev", name="Avery Lin")
    theirs = await _job(db_session, other)
    for kind in ("resume", "cover-letter"):
        r = await client.post(
            f"/v1/saved-jobs/{theirs.id}/{kind}/upload",
            files={"file": ("x.pdf", _pdf(), "application/pdf")},
        )
        assert r.status_code == 404
    await db_session.refresh(theirs)
    assert theirs.resume_id is None and theirs.cover_letter_id is None
    left = await db_session.scalars(
        select(Resume).where(Resume.user_id == test_user.id)
    )
    assert list(left) == []
    # (Job Catcher's pass can't reach these: tests/api/test_pass_routes.py
    # walks every route, and these are app-session only.)


def test_clean_name_keeps_only_a_safe_name():
    assert (
        uploads.clean_name("C:\\Users\\x\\CV.docx", uploads.DOCX, "Résumé") == "CV.docx"
    )
    assert uploads.clean_name("", uploads.PDF, "Cover letter") == "Cover letter.pdf"
    assert uploads.clean_name('a<b>"c".pdf', uploads.PDF, "x") == "a b c.pdf"
    # The ending follows what the file IS.
    assert uploads.clean_name("letter.pdf", uploads.DOCX, "x") == "letter.docx"


def _bomb() -> bytes:
    """A small Word-looking file whose document says it unpacks to 25 MB."""
    import zipfile

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", b"0" * (25 * 1024 * 1024))
    return out.getvalue()


@pytest.mark.asyncio
async def test_a_word_file_that_unpacks_huge_is_refused_before_its_read(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    bomb = _bomb()
    assert len(bomb) < 1024 * 1024  # small to send
    sj = await _job(db_session, test_user)
    for path in (
        f"/v1/saved-jobs/{sj.id}/resume/upload",
        f"/v1/saved-jobs/{sj.id}/cover-letter/upload",
        "/v1/ai/resumes",
    ):
        r = await client.post(path, files={"file": ("cv.docx", bomb, DOCX)})
        assert r.status_code == 400, (path, r.text)
        assert "too big" in r.json()["detail"]
    broken = b"PK\x03\x04" + b"\x00" * 200
    r = await client.post(
        f"/v1/saved-jobs/{sj.id}/resume/upload",
        files={"file": ("cv.docx", broken, DOCX)},
    )
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_replacing_the_jobs_own_resume_changes_it_in_place(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    url = f"/v1/saved-jobs/{sj.id}/resume/upload"
    first = await client.post(
        url, files={"file": ("a.pdf", _pdf("One"), "application/pdf")}
    )
    again = await client.post(
        url, files={"file": ("b.pdf", _pdf("Two"), "application/pdf")}
    )
    assert first.json()["resume_id"] == again.json()["resume_id"]
    assert again.json()["filename"] == "b.pdf"
    # A résumé from Settings picked for the job is never changed that way.
    mine = Resume(
        user_id=test_user.id,
        filename="from settings.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
        file_data=_pdf(),
        is_active=False,
    )
    db_session.add(mine)
    await db_session.flush()
    sj.resume_id = mine.id
    await db_session.commit()
    third = await client.post(
        url, files={"file": ("c.pdf", _pdf("Three"), "application/pdf")}
    )
    assert third.json()["resume_id"] != str(mine.id)
    await db_session.refresh(mine)
    assert mine.filename == "from settings.pdf"
