"""Cover letters without AI in Job Catcher (spec 041), the server's half.
Invented data.

- Job Catcher's Write tab saves a letter the user typed or pasted (or their
  own Claude wrote) as the job's letter, with its pass: it then attaches it
  like any other.
- The autofill bundle says whether the app's free AI writing is on, every
  time, so the Write tab never offers a button that can only fail.
- Another user's pass never writes on a job that isn't theirs.
- Saving the job's own letter again changes it, never one more version
  (unless another job uses that letter: then that one stays as it is).
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.generated_document import GeneratedDocument
from app.models.user import User
from app.services.users import create_user
from tests.api.test_pass_routes import _a_pass
from tests.test_files_and_tabs_040 import _job


@pytest.mark.asyncio
async def test_job_catcher_writes_the_jobs_letter_with_its_pass(
    anon_client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    auth = {"Authorization": f"Bearer {await _a_pass(db_session, test_user)}"}
    r = await anon_client.post(
        f"/v1/saved-jobs/{sj.id}/cover-letter/write",
        json={"text": "Hi Jordan,\n\nThe platform role fits what I do.\n\nSam Rivera"},
        headers=auth,
    )
    assert r.status_code == 201
    await db_session.refresh(sj)
    assert str(sj.cover_letter_id) == r.json()["id"]
    # Job Catcher reads it back to attach it.
    got = await anon_client.get(
        f"/v1/autofill/cover-letters/{r.json()['id']}", headers=auth
    )
    assert got.status_code == 200 and got.json()["text"].startswith("Hi Jordan,")


@pytest.mark.asyncio
async def test_a_pass_never_writes_on_someone_elses_job(
    anon_client: AsyncClient, db_session: AsyncSession, test_user: User
):
    other = await create_user(db_session, email="avery@test.dev", name="Avery Lin")
    theirs = await _job(db_session, other)
    auth = {"Authorization": f"Bearer {await _a_pass(db_session, test_user)}"}
    r = await anon_client.post(
        f"/v1/saved-jobs/{theirs.id}/cover-letter/write",
        json={"text": "Hi"},
        headers=auth,
    )
    assert r.status_code == 404
    await db_session.refresh(theirs)
    assert theirs.cover_letter_id is None


@pytest.mark.asyncio
async def test_the_bundle_says_whether_ai_writing_is_on(
    client: AsyncClient, monkeypatch
):
    monkeypatch.setattr(settings, "ai_writing_on", False)  # paused on the server
    first = (await client.get("/v1/autofill/bundle")).json()
    assert first["ai_writing"] is False
    monkeypatch.setattr(settings, "ai_writing_on", True)
    again = (await client.get(f"/v1/autofill/bundle?version={first['version']}")).json()
    # Unchanged data, and still it says (a switch never changes the version).
    again.pop("rules")  # the rule map's ETag (072 D1)
    again.pop("matcher")  # the rules matcher's mode (084 D41)
    again.pop("work")  # the work-experience switch (085 C)
    again.pop("carry_091")  # the 0.99.0 carry switch (091 FR-1005)
    assert again == {
        "changed": False,
        "version": first["version"],
        "ai_writing": True,
        "smart_boost": False,
    }


@pytest.mark.asyncio
async def test_saving_again_changes_the_jobs_own_letter(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    url = f"/v1/saved-jobs/{sj.id}/cover-letter/write"
    first = (await client.post(url, json={"text": "Hi Jordan, first try."})).json()[
        "id"
    ]
    again = (await client.post(url, json={"text": "Hi Jordan, better."})).json()["id"]
    assert again == first
    doc = await db_session.get(GeneratedDocument, uuid.UUID(first))
    await db_session.refresh(doc)
    assert doc.content == "Hi Jordan, better."
    got = (await client.get(f"/v1/autofill/cover-letters/{first}")).json()
    assert got["text"] == "Hi Jordan, better."


@pytest.mark.asyncio
async def test_a_letter_another_job_uses_is_never_changed_under_it(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    a = await _job(db_session, test_user)
    b = await _job(db_session, test_user)
    letter = (
        await client.post(
            f"/v1/saved-jobs/{a.id}/cover-letter/write",
            json={"text": "Hi Jordan, for A."},
        )
    ).json()["id"]
    # B uses A's letter too (picked in the app).
    await client.put(
        f"/v1/saved-jobs/{b.id}/cover-letter", json={"cover_letter_id": letter}
    )
    new = (
        await client.post(
            f"/v1/saved-jobs/{a.id}/cover-letter/write",
            json={"text": "Hi Jordan, A only."},
        )
    ).json()["id"]
    assert new != letter
    kept = await db_session.get(GeneratedDocument, uuid.UUID(letter))
    await db_session.refresh(kept)
    assert kept.content == "Hi Jordan, for A."
    await db_session.refresh(b)
    assert str(b.cover_letter_id) == letter


# --------------------------------------------------------------------------- #
# A résumé tailored in Write becomes the job's own
# --------------------------------------------------------------------------- #

RESUME_MD = "# Sam Rivera\nPortland, OR\n\n## SUMMARY\nPlatform engineer.\n\n## SKILLS\nPython, Linux"


async def _resume_doc(db: AsyncSession, user: User, sj, kind: str = "resume"):
    doc = GeneratedDocument(
        user_id=user.id,
        job_listing_id=sj.job_listing_id,
        document_type=kind,
        content=RESUME_MD,
        model_used="user",
    )
    db.add(doc)
    await db.commit()
    return doc


@pytest.mark.asyncio
async def test_a_tailored_resume_becomes_the_jobs_own(
    anon_client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    doc = await _resume_doc(db_session, test_user, sj)
    auth = {"Authorization": f"Bearer {await _a_pass(db_session, test_user)}"}
    url = f"/v1/saved-jobs/{sj.id}/resume/document"
    r = await anon_client.post(url, json={"document_id": str(doc.id)}, headers=auth)
    assert r.status_code == 200
    resume_id = r.json()["resume_id"]
    await db_session.refresh(sj)
    assert str(sj.resume_id) == resume_id and sj.resume_usual is False
    # Job Catcher uploads its PDF on this job's application.
    f = await anon_client.get(f"/v1/autofill/resumes/{resume_id}/file", headers=auth)
    assert f.status_code == 200 and f.content.startswith(b"%PDF")
    # Using it again reuses the same résumé.
    again = await anon_client.post(url, json={"document_id": str(doc.id)}, headers=auth)
    assert again.json()["resume_id"] == resume_id


@pytest.mark.asyncio
async def test_only_your_own_resume_written_for_that_job(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    a = await _job(db_session, test_user)
    b = await _job(db_session, test_user)
    for_a = await _resume_doc(db_session, test_user, a)
    letter = await _resume_doc(db_session, test_user, b, kind="cover_letter")
    other = await create_user(db_session, email="avery@test.dev", name="Avery Lin")
    theirs_job = await _job(db_session, other)
    theirs = await _resume_doc(db_session, other, theirs_job)
    url = f"/v1/saved-jobs/{b.id}/resume/document"
    # A's résumé never becomes B's; a letter is no résumé; another user's never.
    for doc in (for_a, letter, theirs):
        r = await client.post(url, json={"document_id": str(doc.id)})
        assert r.status_code == 404
    r = await client.post(
        f"/v1/saved-jobs/{theirs_job.id}/resume/document",
        json={"document_id": str(theirs.id)},
    )
    assert r.status_code == 404
    await db_session.refresh(b)
    assert b.resume_id is None


@pytest.mark.asyncio
async def test_a_resume_too_long_to_be_one_is_refused(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    doc = await _resume_doc(db_session, test_user, sj)
    doc.content = RESUME_MD + " " + "x" * 30_001
    await db_session.commit()
    r = await client.post(
        f"/v1/saved-jobs/{sj.id}/resume/document", json={"document_id": str(doc.id)}
    )
    assert r.status_code == 422
    await db_session.refresh(sj)
    assert sj.resume_id is None
    # Nor can one that long be saved from the user's own Claude.
    big = await client.post(
        "/v1/ai/documents/manual",
        json={"document_type": "resume", "content": "x" * 30_001},
    )
    assert big.status_code == 422
