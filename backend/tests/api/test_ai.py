"""Integration tests for AI endpoints: resume upload validation + mocked generation."""

from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_upload_rejects_unsupported_type(client: AsyncClient):
    response = await client.post(
        "/v1/ai/resumes",
        files={"file": ("resume.txt", b"plain text", "text/plain")},
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Upload a PDF or a Word (.docx) file."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "declared", ["application/octet-stream", "application/x-pdf", ""]
)
async def test_upload_reads_what_the_file_is_not_its_declared_type(
    client: AsyncClient, declared: str
):
    """Spec 054: a PDF the browser sent under another type (or none) is still
    a PDF: the bytes decide, never the label."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Pat Example — support"),
    ):
        response = await client.post(
            "/v1/ai/resumes",
            files={"file": ("Pat_Example.pdf", b"%PDF-1.4 two pages", declared)},
        )
    assert response.status_code == 201
    assert response.json()["mime_type"] == "application/pdf"


@pytest.mark.asyncio
async def test_upload_of_a_file_that_wont_open_says_so(client: AsyncClient):
    """Spec 054: a broken PDF is a plain 400, never a server error."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(side_effect=ValueError("broken")),
    ):
        response = await client.post(
            "/v1/ai/resumes",
            files={"file": ("broken.pdf", b"%PDF-1.4 broken", "application/pdf")},
        )
    assert response.status_code == 400
    assert response.json()["detail"] == "Couldn't open that file. Try another copy."


@pytest.mark.asyncio
async def test_upload_rejects_oversized_file(client: AsyncClient):
    big = b"x" * (10 * 1024 * 1024 + 1)
    response = await client.post(
        "/v1/ai/resumes",
        files={"file": ("resume.pdf", big, "application/pdf")},
    )
    assert response.status_code == 400
    assert "10 MB" in response.json()["detail"]


@pytest.mark.asyncio
async def test_upload_parse_and_list(client: AsyncClient):
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="John Doe — Python, FastAPI, SQL"),
    ):
        response = await client.post(
            "/v1/ai/resumes",
            files={"file": ("resume.pdf", b"%PDF-1.4 fake", "application/pdf")},
        )
    assert response.status_code == 201
    resume = response.json()
    assert resume["filename"] == "resume.pdf"
    assert resume["is_active"] is True

    response = await client.get("/v1/ai/resumes")
    assert response.status_code == 200
    assert len(response.json()) == 1


@pytest.mark.asyncio
async def test_upload_for_a_resume_type_keeps_the_main_resume(client: AsyncClient):
    """make_active=false (an upload from Resume types) leaves the main resume —
    the one match scores and autofill use — as it was. The first upload is
    always the main one."""
    pdf = ("r.pdf", b"%PDF-1.4 fake", "application/pdf")
    other = ("s.pdf", b"%PDF-1.4 other", "application/pdf")
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Python, SQL"),
    ):
        first = await client.post(
            "/v1/ai/resumes", params={"make_active": "false"}, files={"file": pdf}
        )
        second = await client.post(
            "/v1/ai/resumes", params={"make_active": "false"}, files={"file": other}
        )
    assert first.json()["is_active"] is True
    assert second.json()["is_active"] is False
    listed = (await client.get("/v1/ai/resumes")).json()
    assert [r["id"] for r in listed if r["is_active"]] == [first.json()["id"]]


@pytest.mark.asyncio
async def test_generate_document_mocked(ai_on, boost_on, client: AsyncClient):
    """Generation returns content + transparency metadata (mocked NVIDIA)."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Base resume text"),
    ):
        resume = (
            await client.post(
                "/v1/ai/resumes",
                files={"file": ("resume.pdf", b"%PDF-1.4 fake", "application/pdf")},
            )
        ).json()

    with patch(
        "app.api.v1.ai.ai_service.generate_cover_letter",
        new=AsyncMock(
            return_value=("Dear Hiring Manager...", "meta/llama-3.3-70b-instruct", 1234)
        ),
    ):
        response = await client.post(
            "/v1/ai/generate",
            json={"resume_id": resume["id"], "document_type": "cover_letter"},
        )

    assert response.status_code == 201
    doc = response.json()
    assert doc["content"].startswith("Dear Hiring Manager")
    assert doc["model_used"] == "meta/llama-3.3-70b-instruct"
    assert doc["generation_ms"] == 1234

    # Fetch + edit the document
    fetched = await client.get(f"/v1/ai/documents/{doc['id']}")
    assert fetched.status_code == 200

    edited = await client.patch(
        f"/v1/ai/documents/{doc['id']}", json={"edited_content": "My edit"}
    )
    assert edited.status_code == 200
    assert edited.json()["edited_content"] == "My edit"


@pytest.mark.asyncio
async def test_generate_needs_smart_boost_on(ai_on, client: AsyncClient):
    """With Smart boost off nothing is written or spent: a clear 403."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Base resume text"),
    ):
        resume = (
            await client.post(
                "/v1/ai/resumes",
                files={"file": ("resume.pdf", b"%PDF-1.4 fake", "application/pdf")},
            )
        ).json()
    model = AsyncMock(return_value=("Dear Hiring Manager...", "m", 1))
    with patch("app.api.v1.ai.ai_service.generate_cover_letter", new=model):
        response = await client.post(
            "/v1/ai/generate",
            json={"resume_id": resume["id"], "document_type": "cover_letter"},
        )
    assert response.status_code == 403
    assert response.json()["detail"] == "Turn on Smart boost first"
    model.assert_not_called()


@pytest.mark.asyncio
async def test_generate_requires_existing_resume(client: AsyncClient):
    import uuid

    response = await client.post(
        "/v1/ai/generate",
        json={"resume_id": str(uuid.uuid4()), "document_type": "resume"},
    )
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_autofill_map(ai_on, client: AsyncClient):
    """The AI field mapper returns {id: value}; the LLM is mocked."""
    with patch(
        "app.api.v1.ai.ai_service.map_fields_scored",
        new=AsyncMock(return_value=({"f0": "Bachelor's degree"}, {"f0": 0.9})),
    ):
        r = await client.post(
            "/v1/ai/autofill-map",
            json={
                "fields": [
                    {
                        "id": "f0",
                        "label": "Highest level of education",
                        "type": "select",
                        "options": ["High school", "Bachelor's degree", "Master's"],
                    }
                ]
            },
        )
    assert r.status_code == 200
    assert r.json()["mappings"]["f0"] == "Bachelor's degree"
    assert r.json()["confidence"] == {"f0": 0.9}


@pytest.mark.asyncio
async def test_autofill_map_empty_is_noop(client: AsyncClient):
    r = await client.post("/v1/ai/autofill-map", json={"fields": []})
    assert r.status_code == 200
    assert r.json()["mappings"] == {}


@pytest.mark.asyncio
async def test_map_fields_drops_low_confidence():
    """Phase 4: low-confidence AI guesses are dropped (left for the user); high/
    medium are kept, and a bare value stays valid for back-compat."""
    import json

    from app.services import ai_service

    reply = json.dumps(
        {
            "f0": {"value": "Bachelor's", "confidence": "high"},
            "f1": {"value": "Yes", "confidence": "medium"},
            "f2": {"value": "No", "confidence": "low"},  # a guess → dropped
            "f3": "3 years",  # bare value → kept (back-compat)
        }
    )
    with patch(
        "app.services.ai_service._invoke",
        new=AsyncMock(return_value=(reply, None)),
    ):
        out = await ai_service.map_fields(
            "USER DATA",
            [{"id": "f0"}, {"id": "f1"}, {"id": "f2"}, {"id": "f3"}],
        )
    assert out == {"f0": "Bachelor's", "f1": "Yes", "f3": "3 years"}


@pytest.mark.asyncio
async def test_map_fields_scores_confidence_and_checks_choices():
    """Spec 015: high → 0.9 (the extension fills it), medium or a bare value →
    0.6 (only a suggestion); a value that isn't one of the choices is dropped."""
    import json

    from app.services import ai_service

    reply = json.dumps(
        {
            "f0": {"value": "Bachelor's degree", "confidence": "high"},
            "f1": {"value": "Yes", "confidence": "medium"},
            "f2": {"value": "Maybe", "confidence": "high"},  # not a choice
            "f3": "3 years",
        }
    )
    fields = [
        {"id": "f0", "options": ["High school", "Bachelor's degree"]},
        {"id": "f1", "options": ["Yes", "No"]},
        {"id": "f2", "options": ["Yes", "No"]},
        {"id": "f3", "options": []},
    ]
    with patch(
        "app.services.ai_service._invoke",
        new=AsyncMock(return_value=(reply, None)),
    ):
        out, scores = await ai_service.map_fields_scored("USER DATA", fields)
    assert out == {"f0": "Bachelor's degree", "f1": "Yes", "f3": "3 years"}
    assert scores == {"f0": 0.9, "f1": 0.6, "f3": 0.6}


@pytest.mark.asyncio
async def test_build_prompt_bridge(client: AsyncClient):
    """/prompt returns a self-contained prompt (no LLM call) for the user's own
    Claude — it must include the resume text and the doc-type instructions."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Jane Dev — React, TypeScript, Node"),
    ):
        resume = (
            await client.post(
                "/v1/ai/resumes",
                files={"file": ("resume.pdf", b"%PDF-1.4 fake", "application/pdf")},
            )
        ).json()

    # Resume prompt: structured Markdown so our PDF renderer reproduces the
    # user's template (## sections, job header with a trailing date range).
    response = await client.post(
        "/v1/ai/prompt",
        json={"resume_id": resume["id"], "document_type": "resume"},
    )
    assert response.status_code == 200
    prompt = response.json()["prompt"]
    assert "Jane Dev — React, TypeScript, Node" in prompt
    assert "artifact" in prompt.lower()  # forbidden — artifacts are slow
    assert "markdown" in prompt.lower()
    assert "work experience" in prompt.lower()  # the structured section layout
    assert "[x]" in prompt.lower()  # placeholders explicitly forbidden

    # Cover letter: same guardrails, but prose (no forced section structure).
    cover = await client.post(
        "/v1/ai/prompt",
        json={"resume_id": resume["id"], "document_type": "cover_letter"},
    )
    assert cover.status_code == 200
    assert "cover letter" in cover.json()["prompt"].lower()


@pytest.mark.asyncio
async def test_save_manual_document_bridge(client: AsyncClient):
    """Content produced in the user's own Claude saves as a document and flows
    into the same PDF pipeline (so Copy/PDF work identically)."""
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="base text"),
    ):
        resume = (
            await client.post(
                "/v1/ai/resumes",
                files={"file": ("resume.pdf", b"%PDF-1.4 fake", "application/pdf")},
            )
        ).json()

    saved = await client.post(
        "/v1/ai/documents/manual",
        json={
            "resume_id": resume["id"],
            "document_type": "cover_letter",
            "content": "Dear Hiring Manager, I wrote this in my own Claude.",
        },
    )
    assert saved.status_code == 201
    doc = saved.json()
    assert doc["content"].startswith("Dear Hiring Manager")
    assert doc["model_used"] == "claude (my subscription)"

    # It renders as a PDF like any AI-generated document.
    pdf = await client.get(f"/v1/ai/documents/{doc['id']}/pdf")
    assert pdf.status_code == 200
    assert pdf.content[:4] == b"%PDF"


@pytest.mark.asyncio
async def test_resume_file_roundtrip(client: AsyncClient):
    """Upload stores the ORIGINAL bytes; /resumes/active/file returns them
    (the extension attaches this real file to ATS upload fields)."""
    from unittest.mock import AsyncMock, patch

    pdf_bytes = b"%PDF-1.4 fake resume bytes"
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="parsed text"),
    ):
        up = await client.post(
            "/v1/ai/resumes",
            files={"file": ("resume.pdf", pdf_bytes, "application/pdf")},
        )
    assert up.status_code == 201

    r = await client.get("/v1/ai/resumes/active/file")
    assert r.status_code == 200
    assert r.content == pdf_bytes
    assert r.headers["content-type"].startswith("application/pdf")
    assert "resume.pdf" in r.headers["content-disposition"]


@pytest.mark.asyncio
async def test_resume_file_404_when_none(client: AsyncClient):
    r = await client.get("/v1/ai/resumes/active/file")
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_document_pdf_download(client: AsyncClient, db_session, test_user):
    """The /pdf endpoint returns a real PDF (fpdf2, no native libs needed)."""
    import uuid as _uuid

    from app.models.generated_document import GeneratedDocument

    doc = GeneratedDocument(
        id=_uuid.uuid4(),
        user_id=test_user.id,
        document_type="cover_letter",
        content="Dear Hiring Manager,\n\nI'm excited — with smart quotes “like this”.",
    )
    db_session.add(doc)
    await db_session.commit()

    r = await client.get(f"/v1/ai/documents/{doc.id}/pdf")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/pdf"
    assert r.content[:4] == b"%PDF"  # a real PDF, and no 500 on the smart quotes


@pytest.mark.asyncio
async def test_document_pdf_renders_markdown(
    client: AsyncClient, db_session, test_user
):
    """A pasted-back Claude doc is Markdown — the PDF must render it (headings,
    bullets, bold) without 500-ing, not dump literal # and * symbols."""
    import uuid as _uuid

    from app.models.generated_document import GeneratedDocument

    doc = GeneratedDocument(
        id=_uuid.uuid4(),
        user_id=test_user.id,
        document_type="resume",
        content="# Jane Dev\n\n## EXPERIENCE\n\n- Built **scalable** APIs\n- Shipped `features`",
    )
    db_session.add(doc)
    await db_session.commit()

    r = await client.get(f"/v1/ai/documents/{doc.id}/pdf")
    assert r.status_code == 200
    assert r.content[:4] == b"%PDF"


def _render_pdf(markdown: str) -> bytes:
    """Render Markdown the way the /pdf endpoint does."""
    from fpdf import FPDF

    from app.api.v1.ai import _render_markdown

    pdf = FPDF(format="letter")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    pdf.set_margins(16, 14, 16)
    _render_markdown(pdf, markdown)
    return bytes(pdf.output())


def _pdf_page_lines(markdown: str) -> list[list[str]]:
    """Render Markdown the way the /pdf endpoint does; return each page's lines."""
    import io

    import pdfplumber

    with pdfplumber.open(io.BytesIO(_render_pdf(markdown))) as doc:
        return [
            [ln for ln in (p.extract_text() or "").splitlines() if ln.strip()]
            for p in doc.pages
        ]


def test_resume_pdf_never_strands_a_job_header():
    """A job header ("**Company** | *Title* | dates") must never sit alone at the
    bottom of a page or be split from its date — it moves to the next page with
    its first bullet. The summary grows a line at a time so a header lands on
    every spot near the bottom of the page."""
    roles = [
        ("Acme", "2022 – Present"),
        ("Globex", "2019 – 2021"),
        ("Initech", "2017 – 2019"),
        ("Umbrella", "2015 – 2017"),
    ]
    bullet = "- Built and shipped a service that handled **millions** of requests a day"
    for pad in range(30):
        md = ["# Jane Dev", "jane@example.com", "", "## SUMMARY"]
        md += ["Backend engineer."] * (1 + pad) + ["", "## EXPERIENCE"]
        for company, dates in roles:
            md += [f"**{company}** | *Engineer* | {dates}", bullet, bullet, bullet, ""]

        for n, lines in enumerate(_pdf_page_lines("\n".join(md)), 1):
            for company, dates in roles:
                header = [ln for ln in lines if ln.startswith(company)]
                assert not header or dates in header[0], (
                    f"pad={pad}: {company} split from its date on page {n}"
                )
                assert not lines[-1].startswith(company), (
                    f"pad={pad}: page {n} ends on the {company} header"
                )


def test_resume_pdf_never_strands_a_section_heading():
    """A "## SECTION" heading followed by "### Sub-heading" entries must move to
    the next page with its first entry, not sit alone at the bottom of a page."""
    for pad in range(30, 50):
        md = ["# Jane Dev", "jane@example.com", "", "## SUMMARY"]
        md += ["Backend engineer."] * pad + ["", "## PROJECTS"]
        for n in range(4):
            md += [f"### Project {n}", "- Built it", "- Shipped it", ""]

        for n, lines in enumerate(_pdf_page_lines("\n".join(md)), 1):
            assert lines[-1] != "PROJECTS", f"pad={pad}: page {n} ends on PROJECTS"


def test_resume_pdf_bullets_hang_and_are_left_aligned():
    """A wrapped bullet's second line lines up with its text, not under the dot,
    and bullets are left-aligned: justifying the short first line here (cut
    short by the long word) would stretch its word gaps far past a space."""
    import io
    from itertools import pairwise

    import pdfplumber

    md = (
        "# Jane Dev\n\n## EXPERIENCE\n"
        "- Built and shipped the onboarding automation for every new hire using "
        "Microsoft-Graph-Entra-ID-Exchange-Online-provisioning-pipelines daily"
    )
    with pdfplumber.open(io.BytesIO(_render_pdf(md))) as doc:
        words = doc.pages[0].extract_words()
    bullet = next(w for w in words if w["text"] == "•")
    first = [w for w in words if abs(w["top"] - bullet["top"]) < 1 and w is not bullet]
    second = [w for w in words if w["top"] > bullet["top"] + 5]

    assert abs(second[0]["x0"] - first[0]["x0"]) < 0.5  # hanging indent
    gaps = [b["x0"] - a["x1"] for a, b in pairwise(first)]
    assert max(gaps) < 4  # a Carlito 10.5pt space is ~2.4pt; justified is wider


@pytest.mark.asyncio
async def test_work_history_no_resume_is_empty(client: AsyncClient):
    """No active résumé → nothing to parse, empty list (never errors)."""
    r = await client.post("/v1/ai/work-history", json={})
    assert r.status_code == 200
    assert r.json()["entries"] == []


@pytest.mark.asyncio
async def test_work_history_parses_active_resume(
    client: AsyncClient, db_session, test_user
):
    """With an active résumé, the endpoint returns its jobs (built-in reader)."""
    import uuid as _uuid

    from app.models.resume import Resume

    db_session.add(
        Resume(
            id=_uuid.uuid4(),
            user_id=test_user.id,
            filename="r.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text=(
                "EXPERIENCE\n"
                "IT Support Technician | Northwind Labs | Oct 2022 - Sep 2024\n"
            ),
            is_active=True,
        )
    )
    await db_session.commit()

    entries = [
        {
            "title": "IT Support Technician",
            "company": "Northwind Labs",
            "location": "Beaverton, OR",
            "start_month": 10,
            "start_year": 2022,
            "end_month": 9,
            "end_year": 2024,
            "current": False,
            "description": "",
        }
    ]
    # No AI in spec 020: the built-in reader reads it; the AI is never asked.
    ai = AsyncMock(return_value=entries)
    with patch("app.services.ai_service.parse_work_history", new=ai):
        r = await client.post("/v1/ai/work-history", json={})
    ai.assert_not_awaited()
    assert r.status_code == 200
    data = r.json()["entries"]
    assert len(data) == 1
    assert data[0]["title"] == "IT Support Technician"
    assert data[0]["start_year"] == 2022
    assert data[0]["current"] is False


@pytest.mark.asyncio
async def test_list_documents_by_job(client: AsyncClient, db_session, test_user):
    """A draft Claude saved through the MCP connector must be findable by job —
    otherwise `save_draft` writes into a void the UI can never read."""
    import uuid as _uuid

    from app.models.generated_document import GeneratedDocument
    from app.models.job_listing import JobListing
    from app.services.dedup import job_content_hash, normalize

    tn, cn, ln = normalize("Data Engineer"), normalize("Globex"), normalize("Remote")
    listing = JobListing(
        id=_uuid.uuid4(),
        external_id="manual:doc-list-test",
        source="manual",
        title="Data Engineer",
        company="Globex",
        location="Remote",
        is_remote=True,
        apply_url="https://example.com/job",
        content_hash=job_content_hash(tn, cn, ln),
        title_normalized=tn,
        company_normalized=cn,
    )
    db_session.add(listing)
    await db_session.flush()

    mine = GeneratedDocument(
        id=_uuid.uuid4(),
        user_id=test_user.id,
        job_listing_id=listing.id,
        document_type="resume",
        content="Tailored for Globex.",
        model_used="claude-connector",
    )
    # A document for a different job must not leak into this job's list.
    other = GeneratedDocument(
        id=_uuid.uuid4(),
        user_id=test_user.id,
        document_type="cover_letter",
        content="Unrelated.",
    )
    db_session.add_all([mine, other])
    await db_session.commit()

    r = await client.get(f"/v1/ai/documents?job_listing_id={listing.id}")
    assert r.status_code == 200
    body = r.json()
    assert [d["id"] for d in body] == [str(mine.id)]
    assert body[0]["model_used"] == "claude-connector"
    assert body[0]["content"] == "Tailored for Globex."

    # No filter → the user's documents, both of them.
    r_all = await client.get("/v1/ai/documents")
    assert r_all.status_code == 200
    assert {d["id"] for d in r_all.json()} >= {str(mine.id), str(other.id)}


@pytest.mark.asyncio
async def test_autofill_map_never_grounds_on_another_companys_answers(
    ai_on, client: AsyncClient
):
    """Spec 018: one company's saved answers ('site|question') and saved essays
    ('essay|question') never reach the AI for another application."""
    await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "which shift do you prefer",
                    "question_text": "Which shift do you prefer?",
                    "answer": "Mornings",
                },
                {
                    "question_key": "opus.example|have you worked for our company before",
                    "question_text": "Have you worked for our company before?",
                    "answer": "Yes",
                },
                {
                    "question_key": "essay|why do you want to work here",
                    "question_text": "Why do you want to work here?",
                    "answer": "Opus's mission",
                },
            ]
        },
    )
    mapper = AsyncMock(return_value=({}, {}))
    with patch("app.api.v1.ai.ai_service.map_fields_scored", new=mapper):
        await client.post(
            "/v1/ai/autofill-map",
            json={
                "fields": [
                    {
                        "id": "f0",
                        "label": "Have you worked for our company before?",
                        "type": "text",
                        "options": [],
                    }
                ]
            },
        )
    grounding = str(mapper.call_args)
    assert "Mornings" in grounding
    assert (
        "Opus's mission" not in grounding
        and 'worked for our company before?" -> Yes' not in grounding
    )
