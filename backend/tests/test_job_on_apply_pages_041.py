"""Cover letters without AI in Job Catcher (spec 041), the server's half.
Invented data.

- Job Catcher's Write tab saves a letter the user typed or pasted (or their
  own Claude wrote) as the job's letter, with its pass: it then attaches it
  like any other.
- The autofill bundle says whether the app's free AI writing is on, every
  time, so the Write tab never offers a button that can only fail.
- Another user's pass never writes on a job that isn't theirs.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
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
    first = (await client.get("/v1/autofill/bundle")).json()
    assert first["ai_writing"] is False
    monkeypatch.setattr(settings, "ai_writing_on", True)
    again = (await client.get(f"/v1/autofill/bundle?version={first['version']}")).json()
    # Unchanged data, and still it says (a switch never changes the version).
    assert again == {"changed": False, "version": first["version"], "ai_writing": True}
