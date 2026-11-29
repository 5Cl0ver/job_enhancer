"""Resume parsing service — extract plain text from PDF and DOCX files."""

import logging

from starlette.concurrency import run_in_threadpool

logger = logging.getLogger(__name__)


def parse_resume_pdf_sync(content: bytes) -> str:
    """Extract text from a PDF resume using pdfplumber."""
    import io

    import pdfplumber

    text_parts: list[str] = []
    with pdfplumber.open(io.BytesIO(content)) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text_parts.append(page_text)

    return "\n\n".join(text_parts).strip()


def parse_resume_docx_sync(content: bytes) -> str:
    """Extract text from a DOCX resume using python-docx."""
    import io

    from docx import Document

    doc = Document(io.BytesIO(content))
    paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
    return "\n".join(paragraphs).strip()


def parse_resume_sync(content: bytes, mime_type: str) -> str:
    """Dispatch to the correct parser based on MIME type."""
    if mime_type == "application/pdf":
        return parse_resume_pdf_sync(content)
    if mime_type in (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/msword",
    ):
        return parse_resume_docx_sync(content)
    raise ValueError(f"Unsupported MIME type: {mime_type}")


async def parse_resume_pdf(content: bytes) -> str:
    return await run_in_threadpool(parse_resume_pdf_sync, content)


async def parse_resume_docx(content: bytes) -> str:
    return await run_in_threadpool(parse_resume_docx_sync, content)


async def parse_resume(content: bytes, mime_type: str) -> str:
    """Read the file's text off the server's main loop (spec 042): a big PDF
    or Word file must never stall every other request while it's read."""
    return await run_in_threadpool(parse_resume_sync, content, mime_type)
