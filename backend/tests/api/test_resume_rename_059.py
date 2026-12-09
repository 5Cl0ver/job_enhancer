"""Rename a résumé (spec 059): the name it's listed and uploaded under. The
file's own ending stays, the name is cleaned like an upload's, and only your
own résumés can be renamed. Invented people and files throughout.
"""

import uuid

from app.models.resume import Resume
from app.services.users import create_user
from app.utils import uploads


async def _resume(db, user, filename="resume.pdf", mime=uploads.PDF) -> Resume:
    r = Resume(
        user_id=user.id,
        filename=filename,
        mime_type=mime,
        file_size_bytes=10,
        file_data=b"%PDF-1.4 x",
        is_active=True,
    )
    db.add(r)
    await db.commit()
    return r


async def test_rename_keeps_the_files_ending(client, db_session, test_user):
    r = await _resume(db_session, test_user)
    res = await client.put(
        f"/v1/ai/resumes/{r.id}/name", json={"filename": "Avery Quill CV"}
    )
    assert res.status_code == 200, res.text
    assert res.json()["filename"] == "Avery Quill CV.pdf"
    listed = (await client.get("/v1/ai/resumes")).json()
    assert [x["filename"] for x in listed] == ["Avery Quill CV.pdf"]


async def test_a_typed_ending_is_not_doubled_or_changed(client, db_session, test_user):
    r = await _resume(db_session, test_user, "old.docx", uploads.DOCX)
    res = await client.put(f"/v1/ai/resumes/{r.id}/name", json={"filename": "new.pdf"})
    assert res.json()["filename"] == "new.docx"


async def test_the_name_is_cleaned(client, db_session, test_user):
    r = await _resume(db_session, test_user)
    res = await client.put(
        f"/v1/ai/resumes/{r.id}/name", json={"filename": "..\\folder/  Riverton: CV?  "}
    )
    assert res.json()["filename"] == "Riverton  CV.pdf"


async def test_a_blank_name_is_refused(client, db_session, test_user):
    r = await _resume(db_session, test_user)
    res = await client.put(f"/v1/ai/resumes/{r.id}/name", json={"filename": " ... "})
    assert res.status_code == 400
    assert res.json()["detail"] == "Give it a name."


async def test_only_your_own(client, db_session):
    other = await create_user(db_session, email="lee.other@example.com", name="Lee")
    theirs = await _resume(db_session, other, "theirs.pdf")
    res = await client.put(
        f"/v1/ai/resumes/{theirs.id}/name", json={"filename": "mine"}
    )
    assert res.status_code == 404
    missing = await client.put(
        f"/v1/ai/resumes/{uuid.uuid4()}/name", json={"filename": "x"}
    )
    assert missing.status_code == 404


async def test_job_catcher_fetches_a_renamed_resume_again(
    client, db_session, test_user
):
    from app.services import autofill_bundle

    r = await _resume(db_session, test_user)
    uid, email = test_user.id, test_user.email
    before = await autofill_bundle.bundle_version(db_session, uid, email)
    stamp = (await autofill_bundle.build_bundle(db_session, uid, email))["resume"][
        "updated_at"
    ]
    await client.put(f"/v1/ai/resumes/{r.id}/name", json={"filename": "Avery Quill CV"})
    db_session.expire_all()
    after = await autofill_bundle.bundle_version(db_session, uid, email)
    bundle = await autofill_bundle.build_bundle(db_session, uid, email)
    assert after != before
    assert bundle["resume"]["updated_at"] != stamp
    assert bundle["resume"]["filename"] == "Avery Quill CV.pdf"
