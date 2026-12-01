"""Apply for me builds the job's files (spec 049 C, FR-007).

A job with no résumé of its own gets one built from the user's pieces when
the run starts (and a letter when they have stories), proposed with the
match before/after. Nothing is saved as the job's until the files OK; when
nothing can be built, today's order with a one-line note.
"""

import uuid

import pytest
from fastapi import HTTPException
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import apply as apply_api
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import actions, apply_tailor, resume_builder
from app.services import letter_builder as letters
from app.services.actions.base import Ctx
from tests.test_apply_driver_045 import _job
from tests.test_resume_builder_047b import _setup as _builder_job

BASE = "/v1/apply/runs"


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    apply_api._limiter.reset()
    yield
    apply_api._limiter.reset()


# --------------------------------------------------------------------------- #
# Pure rules
# --------------------------------------------------------------------------- #
def test_build_only_when_the_job_has_no_resume_of_its_own():
    assert apply_tailor.wants_build({"resume": {"id": "m", "from": "master"}})
    assert apply_tailor.wants_build({"resume": {"id": "t", "from": "type"}})
    assert apply_tailor.wants_build({"resume": None})
    assert not apply_tailor.wants_build({"resume": {"id": "j", "from": "job"}})
    # "Your usual résumé" chosen for the job: never built for.
    assert not apply_tailor.wants_build(
        {"resume": {"id": "m", "from": "master"}}, usual=True
    )


def test_the_view_keeps_the_match_not_the_text():
    built = {
        "resume": {"filename": "a.pdf", "markdown": "# A", "before": 40, "after": 70},
        "letter": {"filename": "l.pdf", "text": "Hello", "words": 1},
    }
    assert apply_tailor.for_view(built) == {
        "resume": {"filename": "a.pdf", "before": 40, "after": 70},
        "letter": {"filename": "l.pdf", "words": 1},
    }
    assert apply_tailor.for_view({"resume": built["resume"], "letter": None}) == {
        "resume": {"filename": "a.pdf", "before": 40, "after": 70},
        "letter": None,
    }
    assert apply_tailor.for_view(None) is None


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
async def _start(client: AsyncClient, sj: SavedJob) -> dict:
    r = await client.post(f"{BASE}/app", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 201, r.text
    return r.json()


async def _story(db: AsyncSession, user: User) -> None:
    await letters.add(
        db,
        user.id,
        kind="story",
        text="At Fernbrook Dental I moved 40 desks onto Active Directory in a weekend.",
    )
    await db.commit()


async def _builder_docs(db: AsyncSession, user: User, kind: str) -> int:
    return await db.scalar(
        select(func.count())
        .select_from(GeneratedDocument)
        .where(
            GeneratedDocument.user_id == user.id,
            GeneratedDocument.model_used == "builder",
            GeneratedDocument.document_type == kind,
        )
    )


async def _resumes(db: AsyncSession, user: User) -> int:
    return await db.scalar(
        select(func.count()).select_from(Resume).where(Resume.user_id == user.id)
    )


# --------------------------------------------------------------------------- #
# Built on start, saved only at the OK
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_built_on_start_and_not_saved_until_ok(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    before = await _resumes(db_session, test_user)

    run = await _start(client, sj)
    files = run["files"]
    built = files["built"]
    assert built["resume"]["filename"].endswith("IT Support Specialist Résumé.pdf")
    assert built["resume"]["after"] >= built["resume"]["before"]
    assert built["resume"]["markdown"].startswith("# Quinn Harlow")
    assert "Fernbrook Dental" in built["letter"]["text"]
    assert files["note"] is None
    # Today's pick stays underneath: the master, for "Use my master résumé".
    assert files["resume"]["from"] == "master" and files["letter"] is None

    # Nothing saved yet.
    await db_session.refresh(sj)
    assert sj.resume_id is None and sj.cover_letter_id is None
    assert await _resumes(db_session, test_user) == before
    assert await _builder_docs(db_session, test_user, "resume") == 0
    assert await _builder_docs(db_session, test_user, "cover_letter") == 0

    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={})
    assert r.status_code == 200, r.text
    after = r.json()
    assert after["status"] == "filling"
    assert after["files"]["resume"]["from"] == "built"
    assert after["files"]["letter"]["from"] == "built"
    # The record keeps the match, not the text.
    assert "markdown" not in after["files"]["built"]["resume"]
    assert "text" not in after["files"]["built"]["letter"]

    await db_session.refresh(sj)
    assert str(sj.resume_id) == after["files"]["resume"]["id"]
    assert str(sj.cover_letter_id) == after["files"]["letter"]["id"]
    assert after["resume_id"] == after["files"]["resume"]["id"]
    doc = await db_session.get(GeneratedDocument, sj.cover_letter_id)
    assert doc.model_used == "builder" and "Fernbrook" in doc.content
    resume = await db_session.get(Resume, sj.resume_id)
    assert resume.file_data.startswith(b"%PDF-")
    assert await _builder_docs(db_session, test_user, "resume") == 1


@pytest.mark.asyncio
async def test_use_my_master_resume_and_no_letter_save_nothing(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    run = await _start(client, sj)
    master_id = run["files"]["resume"]["id"]
    r = await client.post(
        f"{BASE}/{run['id']}/files-ok",
        json={"resume_id": master_id, "no_letter": True},
    )
    assert r.status_code == 200, r.text
    files = r.json()["files"]
    assert files["resume"]["id"] == master_id and files["no_letter"] is True
    await db_session.refresh(sj)
    assert sj.resume_id is None and sj.cover_letter_id is None
    assert await _builder_docs(db_session, test_user, "resume") == 0
    assert await _builder_docs(db_session, test_user, "cover_letter") == 0


@pytest.mark.asyncio
async def test_the_built_resume_with_a_letter_of_their_own(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    # No stories: no letter is built; the user must pick one or No letter.
    sj = await _builder_job(db_session, test_user)
    run = await _start(client, sj)
    assert run["files"]["built"]["letter"] is None
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={})
    assert r.status_code == 400
    await db_session.refresh(sj)
    assert sj.resume_id is None  # nothing saved by a refused OK
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={"no_letter": True})
    assert r.status_code == 200, r.text
    assert r.json()["files"]["resume"]["from"] == "built"


# --------------------------------------------------------------------------- #
# Fallbacks: today's order, one line
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_no_master_falls_back_with_a_note(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    listing = JobListing(
        id=uuid.uuid4(),
        external_id="x_049c",
        source="manual",
        title="Clerk",
        company="Wingtip Toys",
        location="Remote",
        description="Clerk. Excel and SQL.",
        apply_url="https://jobs.example.com/2",
        content_hash=uuid.uuid4().hex,
        title_normalized="clerk",
        company_normalized="wingtip toys",
    )
    db_session.add(listing)
    await db_session.flush()
    sj = SavedJob(user_id=test_user.id, job_listing_id=listing.id)
    db_session.add(sj)
    await db_session.commit()
    files = (await _start(client, sj))["files"]
    assert files["built"] is None and files["resume"] is None
    assert files["note"] == apply_tailor.NOTES["no_master"]


@pytest.mark.asyncio
async def test_a_master_with_no_pieces_falls_back(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    # 045's job: a master with no text to read.
    sj = await _job(db_session, test_user, letter=True)
    listing = await db_session.get(JobListing, sj.job_listing_id)
    listing.description = "Platform Engineer. Kubernetes and Terraform."
    await db_session.commit()
    files = (await _start(client, sj))["files"]
    assert files["built"] is None and files["resume"]["from"] == "master"
    assert files["note"] == apply_tailor.NOTES["no_pieces"]


@pytest.mark.asyncio
async def test_no_posting_text_falls_back(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user, description="")
    files = (await _start(client, sj))["files"]
    assert files["built"] is None and files["resume"]["from"] == "master"
    assert files["note"] == apply_tailor.NOTES["no_posting"]


@pytest.mark.asyncio
async def test_a_failed_check_falls_back_and_saves_nothing(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    def invented(*a, **k):
        raise resume_builder.Invented("a line not in the pieces")

    monkeypatch.setattr(resume_builder, "build", invented)
    sj = await _builder_job(db_session, test_user)
    run = await _start(client, sj)
    files = run["files"]
    assert files["built"] is None and files["resume"]["from"] == "master"
    assert files["note"] == apply_tailor.NOTES["failed"]
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={"no_letter": True})
    assert r.json()["files"]["resume"]["from"] == "master"
    assert await _builder_docs(db_session, test_user, "resume") == 0


@pytest.mark.asyncio
async def test_a_job_with_its_own_resume_is_not_built_for(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True, own_resume=True)
    files = (await _start(client, sj))["files"]
    assert files["resume"]["from"] == "job"
    assert files["built"] is None and files["note"] is None


# --------------------------------------------------------------------------- #
# Idempotent: a restarted run
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_restarted_run_builds_again_and_saves_once(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    first = await _start(client, sj)
    await client.post(f"{BASE}/{first['id']}/stop")
    second = await _start(client, sj)
    assert second["files"]["built"] == first["files"]["built"]
    assert await _builder_docs(db_session, test_user, "resume") == 0

    r = await client.post(f"{BASE}/{second['id']}/files-ok", json={})
    assert r.status_code == 200, r.text
    resume_id = r.json()["files"]["resume"]["id"]
    await client.post(f"{BASE}/{second['id']}/stop")

    # Started again after the OK: the job has its own résumé and letter now.
    third = await _start(client, sj)
    assert third["files"]["resume"] == {
        "id": resume_id,
        "filename": third["files"]["resume"]["filename"],
        "from": "job",
    }
    assert third["files"]["letter"]["from"] == "job"
    assert third["files"]["built"] is None
    assert await _builder_docs(db_session, test_user, "resume") == 1
    assert await _builder_docs(db_session, test_user, "cover_letter") == 1


@pytest.mark.asyncio
async def test_an_earlier_builder_resume_is_updated_not_copied(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    # Built in the builder sheet, then taken off the job.
    sj = await _builder_job(db_session, test_user)
    r = await client.post(f"/v1/saved-jobs/{sj.id}/resume/build/approve", json={})
    made = r.json()["resume_id"]
    sj.resume_id = None
    await db_session.commit()
    run = await _start(client, sj)
    assert run["files"]["built"]["resume"]
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={"no_letter": True})
    assert r.json()["files"]["resume"]["id"] == made
    assert await _builder_docs(db_session, test_user, "resume") == 1


@pytest.mark.asyncio
async def test_your_usual_resume_is_never_built_for(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    sj.resume_usual = True
    await db_session.commit()
    files = (await _start(client, sj))["files"]
    assert files["built"] is None and files["note"] is None
    assert files["resume"]["from"] == "master"


@pytest.mark.asyncio
async def test_an_unexpected_error_building_still_gives_the_run_its_files(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    def broken(*a, **k):
        raise RuntimeError("the page drawing broke")

    monkeypatch.setattr(resume_builder, "build", broken)
    sj = await _builder_job(db_session, test_user)
    run = await _start(client, sj)
    files = run["files"]
    assert files["built"] is None and files["resume"]["from"] == "master"
    assert files["note"] == apply_tailor.NOTES["failed"]
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={"no_letter": True})
    assert r.status_code == 200, r.text


@pytest.mark.asyncio
async def test_an_unexpected_error_building_the_letter_keeps_the_resume(
    client: AsyncClient, db_session: AsyncSession, test_user: User, monkeypatch
):
    def broken(*a, **k):
        raise RuntimeError("letter broke")

    monkeypatch.setattr(letters, "build", broken)
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    built = (await _start(client, sj))["files"]["built"]
    assert built["resume"] and built["letter"] is None


@pytest.mark.asyncio
async def test_files_saved_for_the_job_during_prepare_win(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    run = await _start(client, sj)
    assert run["files"]["built"]["resume"] and run["files"]["built"]["letter"]
    # While the files wait, the user gives the job its own résumé and letter.
    mine = Resume(
        user_id=test_user.id,
        filename="Quinn - mine.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
    )
    letter = GeneratedDocument(
        user_id=test_user.id,
        job_listing_id=sj.job_listing_id,
        document_type="cover_letter",
        content="Hello team, my own words.",
    )
    db_session.add_all([mine, letter])
    await db_session.flush()
    sj.resume_id, sj.cover_letter_id = mine.id, letter.id
    await db_session.commit()

    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={})
    assert r.status_code == 200, r.text
    files = r.json()["files"]
    assert files["resume"] == {
        "id": str(mine.id),
        "filename": "Quinn - mine.pdf",
        "from": "job",
    }
    assert files["letter"]["id"] == str(letter.id)
    assert await _builder_docs(db_session, test_user, "resume") == 0
    assert await _builder_docs(db_session, test_user, "cover_letter") == 0
    await db_session.refresh(sj)
    assert sj.resume_id == mine.id and sj.cover_letter_id == letter.id


# --------------------------------------------------------------------------- #
# The Ask bar / AI tool
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_the_ai_tool_gets_the_same_build(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _builder_job(db_session, test_user)
    await _story(db_session, test_user)
    ctx = Ctx(db=db_session, user=test_user, via="ai")
    run = await actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)})
    built = run["files"]["built"]
    assert built["resume"]["after"] >= built["resume"]["before"]
    # The AI sees the match, not the text.
    assert "markdown" not in built["resume"] and "text" not in built["letter"]
    await db_session.commit()
    await db_session.refresh(sj)
    assert sj.resume_id is None

    # Only the user OKs files built for the job: the AI never read them.
    with pytest.raises(HTTPException) as caught:
        await actions.call(ctx, "continue_apply", {})
    assert caught.value.status_code == 409
    assert "OK the files in Job Enhancer" in caught.value.detail
    await db_session.refresh(sj)
    assert sj.resume_id is None and sj.cover_letter_id is None

    # The user's own OK in the app saves them.
    r = await client.post(f"{BASE}/{run['run_id']}/files-ok", json={})
    assert r.status_code == 200, r.text
    await db_session.refresh(sj)
    assert sj.resume_id is not None and sj.cover_letter_id is not None


@pytest.mark.asyncio
async def test_the_ai_still_oks_files_when_nothing_was_built(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True, own_resume=True)
    ctx = Ctx(db=db_session, user=test_user, via="ai")
    await actions.call(ctx, "start_apply_for_me", {"job_id": str(sj.id)})
    await db_session.commit()
    run = await actions.call(ctx, "continue_apply", {})
    assert run["status"] == "filling"
