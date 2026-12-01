"""Résumés that stick (spec 050 B): a new upload carries the main résumé with
it, the same file is never stored twice, any résumé can be made the one sent,
and the sent or main one can be deleted (the next one takes over).
Invented people and files throughout.
"""

import uuid
from datetime import datetime
from unittest.mock import AsyncMock, patch

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.resume import Resume
from app.models.user import User
from app.services import master_profile, resume_choice
from app.services import resume_blocks as rb
from app.services.users import create_user
from tests.test_resume_pieces_047 import NEW_LAYOUT, OLD_LAYOUT


def _pdf(body: bytes, name: str = "resume.pdf"):
    return {"file": (name, b"%PDF-1.4 " + body, "application/pdf")}


async def _upload(client: AsyncClient, body: bytes, name="resume.pdf", **params):
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value=f"Text of {name}"),
    ):
        res = await client.post("/v1/ai/resumes", params=params, files=_pdf(body, name))
    assert res.status_code == 201, res.text
    return res.json()


async def _rows(db: AsyncSession, user: User) -> dict[str, Resume]:
    rows = await db.scalars(
        select(Resume)
        .where(Resume.user_id == user.id)
        .execution_options(populate_existing=True)
    )
    return {r.filename: r for r in rows}


async def _main(db: AsyncSession, user: User) -> str:
    await _rows(db, user)  # fresh from the database
    return (await master_profile.master_resume(db, user.id)).filename


# --------------------------------------------------------------------------- #
# A new upload and the main résumé
# --------------------------------------------------------------------------- #
async def test_new_upload_becomes_sent_and_main(client, db_session, test_user):
    await _upload(client, b"old", "old.pdf")
    new = await _upload(client, b"new", "new.pdf")
    assert new["is_active"] is True and new["ask_master"] is False
    assert await _main(db_session, test_user) == "new.pdf"


async def test_picked_main_that_was_the_sent_one_follows(client, db_session, test_user):
    old = await _upload(client, b"old", "old.pdf")
    await client.put(f"/v1/ai/resumes/{old['id']}/master")
    new = await _upload(client, b"new", "new.pdf")
    assert new["ask_master"] is False and new["is_master"] is True
    rows = await _rows(db_session, test_user)
    assert rows["old.pdf"].is_master is False
    assert await _main(db_session, test_user) == "new.pdf"


async def test_main_picked_apart_is_kept_and_the_app_asks(
    client, db_session, test_user
):
    await _upload(client, b"sent", "sent.pdf")
    full = await _upload(client, b"full", "full.pdf", make_active="false")
    await client.put(f"/v1/ai/resumes/{full['id']}/master")
    new = await _upload(client, b"new", "new.pdf")
    assert new["is_active"] is True and new["ask_master"] is True
    assert await _main(db_session, test_user) == "full.pdf"


# --------------------------------------------------------------------------- #
# The same file twice
# --------------------------------------------------------------------------- #
async def test_same_file_twice_is_one_row(client, db_session, test_user):
    first = await _upload(client, b"same", "a.pdf")
    again = await _upload(client, b"same", "a.pdf")
    assert again["id"] == first["id"] and again["already_had"] is True
    assert first["already_had"] is False
    assert len(await _rows(db_session, test_user)) == 1


async def test_same_file_again_as_the_sent_one_is_made_sent(
    client, db_session, test_user
):
    await _upload(client, b"one", "one.pdf")
    await _upload(client, b"two", "two.pdf")
    again = await _upload(client, b"one", "one.pdf")
    assert again["already_had"] is True and again["is_active"] is True
    rows = await _rows(db_session, test_user)
    assert len(rows) == 2 and rows["two.pdf"].is_active is False


async def test_same_file_of_another_user_is_not_shared(client, db_session):
    other = await create_user(db_session, email="lee.other@example.com", name="Lee")
    db_session.add(
        Resume(
            user_id=other.id,
            filename="theirs.pdf",
            mime_type="application/pdf",
            file_size_bytes=len(b"%PDF-1.4 same"),
            file_data=b"%PDF-1.4 same",
            is_active=True,
        )
    )
    await db_session.commit()
    mine = await _upload(client, b"same", "mine.pdf")
    assert mine["already_had"] is False and mine["filename"] == "mine.pdf"


# --------------------------------------------------------------------------- #
# Make this the one sent
# --------------------------------------------------------------------------- #
async def test_make_usual_moves_sent_and_main(client, db_session, test_user):
    old = await _upload(client, b"old", "old.pdf")
    await _upload(client, b"new", "new.pdf")
    res = await client.put(f"/v1/ai/resumes/{old['id']}/usual")
    assert res.status_code == 200 and res.json()["is_active"] is True
    rows = await _rows(db_session, test_user)
    assert rows["new.pdf"].is_active is False
    assert await _main(db_session, test_user) == "old.pdf"


async def test_make_usual_only_own_rows(client, db_session):
    other = await create_user(db_session, email="lee.other@example.com", name="Lee")
    theirs = Resume(
        user_id=other.id,
        filename="theirs.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
        is_active=False,
    )
    db_session.add(theirs)
    await db_session.commit()
    res = await client.put(f"/v1/ai/resumes/{theirs.id}/usual")
    assert res.status_code == 404
    res = await client.put(f"/v1/ai/resumes/{uuid.uuid4()}/usual")
    assert res.status_code == 404


async def test_make_usual_needs_sign_in(anon_client):
    res = await anon_client.put(f"/v1/ai/resumes/{uuid.uuid4()}/usual")
    assert res.status_code == 401


# --------------------------------------------------------------------------- #
# Delete the sent or main one
# --------------------------------------------------------------------------- #
async def test_delete_the_sent_one_hands_over(client, db_session, test_user):
    await _upload(client, b"older", "older.pdf")
    await _upload(client, b"old", "old.pdf")
    new = await _upload(client, b"new", "new.pdf")
    await client.put(f"/v1/ai/resumes/{new['id']}/master")
    rows = await _rows(db_session, test_user)  # SQLite times are to the second
    rows["older.pdf"].created_at = datetime(2026, 1, 1, 9, 0)
    rows["old.pdf"].created_at = datetime(2026, 1, 1, 10, 0)
    await db_session.commit()
    res = await client.delete(f"/v1/ai/resumes/{new['id']}")
    assert res.status_code == 204
    rows = await _rows(db_session, test_user)
    assert "new.pdf" not in rows
    # The newest other one takes over both places.
    assert rows["old.pdf"].is_active and rows["old.pdf"].is_master
    assert not rows["older.pdf"].is_active


async def test_delete_a_main_picked_apart_falls_back_to_sent(
    client, db_session, test_user
):
    await _upload(client, b"sent", "sent.pdf")
    full = await _upload(client, b"full", "full.pdf", make_active="false")
    await client.put(f"/v1/ai/resumes/{full['id']}/master")
    assert (await client.delete(f"/v1/ai/resumes/{full['id']}")).status_code == 204
    assert await _main(db_session, test_user) == "sent.pdf"


async def test_the_only_resume_cant_be_deleted(client, db_session, test_user):
    only = await _upload(client, b"only", "only.pdf")
    res = await client.delete(f"/v1/ai/resumes/{only['id']}")
    assert res.status_code == 400
    assert "only résumé" in res.json()["detail"]
    assert len(await _rows(db_session, test_user)) == 1


def test_successor_prefers_a_settings_upload():
    def r(name, minute, *, job=False, made=False):
        return Resume(
            id=uuid.uuid4(),
            filename=name,
            uploaded_for_job=job,
            document_id=uuid.uuid4() if made else None,
            created_at=datetime(2026, 1, 1, 0, minute),
        )

    leaving = r("leaving", 9)
    rows = [leaving, r("job", 8, job=True), r("made", 7, made=True), r("own", 1)]
    assert resume_choice.successor(rows, leaving).filename == "own"
    assert resume_choice.successor([leaving, rows[1]], leaving).filename == "job"
    assert resume_choice.successor([leaving, rows[2]], leaving) is None


# --------------------------------------------------------------------------- #
# Pieces follow the main résumé
# --------------------------------------------------------------------------- #
async def _master(db: AsyncSession, user: User, text: str, name: str) -> Resume:
    r = Resume(
        user_id=user.id,
        filename=name,
        mime_type="application/pdf",
        file_size_bytes=len(text),
        extracted_text=text,
        is_active=True,
    )
    db.add(r)
    await db.commit()
    return r


async def test_pieces_follow_a_new_main_resume(engine, db_session, test_user):
    old = await _master(db_session, test_user, NEW_LAYOUT, "old.pdf")
    await rb.import_master(db_session, test_user.id, old)
    await db_session.commit()
    new = await _master(db_session, test_user, OLD_LAYOUT, "new.pdf")
    resume_choice.make_usual(
        await resume_choice.own_rows(db_session, test_user.id), new
    )
    await db_session.commit()

    uid, new_id = test_user.id, new.id
    sessions = async_sessionmaker(bind=engine, expire_on_commit=False)
    await resume_choice.follow_master(uid, sessions=sessions)
    db_session.expire_all()
    pieces = rb.ordered(await rb.list_blocks(db_session, uid))
    assert pieces[0].text.startswith("# Casey Morrow")
    assert all(p.source_resume_id == new_id for p in pieces if p.in_master)


async def test_pieces_follow_never_fails_the_save(test_user):
    def broken():
        raise RuntimeError("database down")

    await resume_choice.follow_master(test_user.id, sessions=broken)


async def test_upload_reads_the_new_main_into_pieces(client, db_session, test_user):
    """The pieces follow after the upload's own reading, never before it: the
    background order is read first, then the pieces. Opening the pieces while
    that reading hasn't run leaves them to it (old ones, marked stale)."""
    old = await _master(db_session, test_user, NEW_LAYOUT, "old.pdf")
    await rb.import_master(db_session, test_user.id, old)
    await db_session.commit()
    order: list[str] = []

    async def read(_rid):
        order.append("read")

    async def follow(_uid, **_kw):
        order.append("pieces")

    with (
        patch(
            "app.api.v1.ai.resume_parser.parse_resume",
            new=AsyncMock(return_value=OLD_LAYOUT),
        ),
        patch("app.api.v1.ai.resume_history.read_in_background", new=read),
        patch("app.api.v1.ai.resume_choice.follow_master", new=follow),
    ):
        res = await client.post("/v1/ai/resumes", files=_pdf(b"new", "new.pdf"))
    assert res.status_code == 201
    assert order == ["read", "pieces"]

    body = (await client.get("/v1/resume-pieces")).json()
    assert body["master"]["filename"] == "new.pdf" and body["stale"] is True
    assert body["pieces"][0]["text"].startswith("# Jordan Vale")

    # The reading done: the next look reads the new main résumé in.
    new = (await _rows(db_session, test_user))["new.pdf"]
    new.parsed_history = {"work": [], "education": []}
    new.parsed_history_at = datetime(2026, 12, 1)
    await db_session.commit()
    body = (await client.get("/v1/resume-pieces")).json()
    assert body["stale"] is False
    assert body["pieces"][0]["text"].startswith("# Casey Morrow")


async def test_a_failed_reading_shows_the_old_pieces(client, db_session, test_user):
    old = await _master(db_session, test_user, NEW_LAYOUT, "old.pdf")
    await rb.import_master(db_session, test_user.id, old)
    old.is_active = False
    await db_session.commit()
    new = await _master(db_session, test_user, OLD_LAYOUT, "new.pdf")
    new.parsed_history_at = datetime(2026, 12, 1)
    await db_session.commit()
    with patch(
        "app.api.v1.resume_pieces.svc.import_master",
        new=AsyncMock(side_effect=RuntimeError("database hiccup")),
    ):
        res = await client.get("/v1/resume-pieces")
    assert res.status_code == 200
    body = res.json()
    assert body["stale"] is True
    assert body["pieces"][0]["text"].startswith("# Jordan Vale")


# --------------------------------------------------------------------------- #
# Review fixes: job-page résumés, applications going
# --------------------------------------------------------------------------- #
def _job_page_resume(user: User, body: bytes, **extra) -> Resume:
    return Resume(
        user_id=user.id,
        filename="for-acme.pdf",
        mime_type="application/pdf",
        file_size_bytes=len(body),
        file_data=body,
        uploaded_for_job=True,
        is_active=False,
        **extra,
    )


async def test_a_job_page_resume_is_never_the_duplicate(client, db_session, test_user):
    await _upload(client, b"sent", "sent.pdf")
    db_session.add(_job_page_resume(test_user, b"%PDF-1.4 same"))
    await db_session.commit()
    mine = await _upload(client, b"same", "settings.pdf")
    assert mine["already_had"] is False and mine["filename"] == "settings.pdf"
    assert len(await _rows(db_session, test_user)) == 3


async def test_a_job_page_resume_taking_over_is_everyones(
    client, db_session, test_user
):
    sent = await _upload(client, b"sent", "sent.pdf")
    job = _job_page_resume(test_user, b"%PDF-1.4 job")
    db_session.add(job)
    await db_session.commit()
    # Taking over on delete.
    assert (await client.delete(f"/v1/ai/resumes/{sent['id']}")).status_code == 204
    rows = await _rows(db_session, test_user)
    assert rows["for-acme.pdf"].is_active is True
    assert rows["for-acme.pdf"].uploaded_for_job is False

    # Made the sent one, or the main one.
    for path in ("usual", "master"):
        other = _job_page_resume(test_user, b"%PDF-1.4 " + path.encode())
        other.filename = f"{path}.pdf"
        db_session.add(other)
        await db_session.commit()
        assert (await client.put(f"/v1/ai/resumes/{other.id}/{path}")).status_code
        assert (await _rows(db_session, test_user))[
            f"{path}.pdf"
        ].uploaded_for_job is False


async def _open_run(client, db_session, test_user, resume_id):
    from app.models.apply import ApplyRun
    from app.services.apply_playbook import APPLY_PLAYBOOK_VERSION

    job = await client.post(
        "/v1/saved-jobs/manual",
        json={
            "url": "https://jobs.example.com/acme/1",
            "title": "IT Engineer",
            "company": "Acme",
            "description": "Okta and Intune. " * 40,
        },
    )
    assert job.status_code in (200, 201), job.text
    run = ApplyRun(
        user_id=test_user.id,
        saved_job_id=uuid.UUID(job.json()["id"]),
        status="waiting",
        playbook_version=APPLY_PLAYBOOK_VERSION,
        resume_id=resume_id,
    )
    db_session.add(run)
    await db_session.commit()
    return run


async def test_no_delete_while_an_application_uses_it(client, db_session, test_user):
    await _upload(client, b"older", "older.pdf")
    used = await _upload(client, b"used", "used.pdf", make_active="false")
    run = await _open_run(client, db_session, test_user, uuid.UUID(used["id"]))
    res = await client.delete(f"/v1/ai/resumes/{used['id']}")
    assert res.status_code == 409
    assert res.json()["detail"] == (
        "An application is using this résumé. Finish or stop it first."
    )
    run.status = "stopped"
    await db_session.commit()
    assert (await client.delete(f"/v1/ai/resumes/{used['id']}")).status_code == 204


async def test_a_run_with_no_resume_uses_the_sent_one(client, db_session, test_user):
    sent = await _upload(client, b"sent", "sent.pdf")
    other = await _upload(client, b"other", "other.pdf", make_active="false")
    await _open_run(client, db_session, test_user, None)
    res = await client.delete(f"/v1/ai/resumes/{sent['id']}")
    assert res.status_code == 409
    # Another résumé is free to go.
    assert (await client.delete(f"/v1/ai/resumes/{other['id']}")).status_code == 204
