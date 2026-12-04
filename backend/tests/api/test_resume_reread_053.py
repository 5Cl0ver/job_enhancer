"""Spec 053 (owner reports): a résumé read before the page-break fixes kept
its "<Company> (continued)" job and its page footer, and Job Catcher kept
filling them. Such a reading is read again once; one the user edited never
is; a remembered answer that's a page-break line is never filled again.
Invented person, companies and résumé."""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient

from app.models.resume import Resume
from app.services.resume_history import READER_VERSION

pytestmark = pytest.mark.asyncio

TEXT = (
    "EXPERIENCE\n"
    "Marketing Analyst | Brightfield Media | Mar 2022 - Present\n"
    "- Built weekly reports for the paid search team\n"
    "Jordan Vale \xb7 page 1 of 2\n"
    "\n"
    "Brightfield Media(continued) Mar 2022 - Present\n"
    "- Ran the quarterly budget review\n"
    "Junior Analyst | Copperleaf Group | Jun 2019 - Feb 2022\n"
    "- Cleaned customer lists\n"
)
# What the reader stored before 053 (version 2): the page-2 header as a job.
OLD_WORK = [
    {
        "title": "Marketing Analyst",
        "company": "Brightfield Media",
        "description": "• Built weekly reports for the paid search team",
    },
    {
        "title": "Brightfield Media(continued)",
        "company": "",
        "description": "• Ran the quarterly budget review",
    },
    {"title": "Junior Analyst", "company": "Copperleaf Group", "description": ""},
]


async def _read_by(db, user, history: dict) -> Resume:
    r = Resume(
        id=uuid.uuid4(),
        user_id=user.id,
        filename="jordan.pdf",
        mime_type="application/pdf",
        file_size_bytes=4,
        file_data=b"%PDF",
        extracted_text=TEXT,
        is_active=True,
        parsed_history=history,
        parsed_history_at=datetime(2026, 11, 20, tzinfo=UTC),
    )
    db.add(r)
    await db.commit()
    return r


def _base(**more) -> dict:
    return {
        "work": OLD_WORK,
        "education": [],
        "skills": ["SQL"],
        "certifications": [],
        "websites": [],
        **more,
    }


async def test_a_reading_by_the_older_reader_is_read_again_once(
    client: AsyncClient, db_session, test_user
):
    r = await _read_by(db_session, test_user, _base(reader=2))
    d = (await client.get(f"/v1/autofill/resumes/{r.id}/details")).json()
    assert [(j["title"], j["company"]) for j in d["work"]] == [
        ("Marketing Analyst", "Brightfield Media"),
        ("Junior Analyst", "Copperleaf Group"),
    ]
    first = d["work"][0]["description"]
    assert "quarterly budget review" in first and "page 1 of 2" not in first
    await db_session.refresh(r)
    assert r.parsed_history["reader"] == READER_VERSION
    assert "edited" not in r.parsed_history
    # Once: the new reading is never read again.
    at = r.parsed_history_at
    await client.get(f"/v1/autofill/resumes/{r.id}/details")
    await db_session.refresh(r)
    assert r.parsed_history_at == at


async def test_the_bundle_reads_the_usual_resume_again(
    client: AsyncClient, db_session, test_user
):
    await _read_by(db_session, test_user, _base(reader=2))
    b = (await client.get("/v1/autofill/bundle")).json()
    titles = [j["title"] for j in b["history"]["work"]]
    assert not any("continued" in t.lower() for t in titles)


async def test_details_the_user_edited_are_never_read_again(
    client: AsyncClient, db_session, test_user
):
    r = await _read_by(db_session, test_user, _base(reader=2, edited=True))
    d = (await client.get(f"/v1/autofill/resumes/{r.id}/details")).json()
    assert len(d["work"]) == 3  # theirs, as they left it


async def test_a_remembered_page_break_line_is_never_filled_again(
    client: AsyncClient,
):
    await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "company",
                    "question_text": "Company",
                    "answer": "Brightfield Media(continued)",
                },
                {
                    "question_key": "years of sql",
                    "question_text": "Years of SQL?",
                    "answer": "2",
                },
                {
                    "question_key": "still studying",
                    "question_text": "Are you still studying?",
                    "answer": "Yes, continued",
                },
            ]
        },
    )
    b = (await client.get("/v1/autofill/bundle")).json()
    assert sorted(a["answer"] for a in b["answers"]) == ["2", "Yes, continued"]
