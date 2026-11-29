"""A file the user uploads for one job (spec 042): a PDF or a Word file, checked
by what it IS, not what it's called. The same 10 MB cap as a résumé upload."""

import io
import re
import zipfile

PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
ALLOWED = {PDF: ".pdf", DOCX: ".docx"}
MAX_BYTES = 10 * 1024 * 1024  # 10 MB, like a résumé upload
MAX_NAME = 120


def kind_of(content: bytes) -> str | None:
    """The file's real type from its bytes: a PDF, a Word file, else None."""
    if content[:1024].find(b"%PDF-") != -1:
        return PDF
    if content[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as z:
                # Only the names are read: nothing is unpacked.
                if "word/document.xml" in z.namelist():
                    return DOCX
        except zipfile.BadZipFile:
            return None
    return None


def clean_name(filename: str | None, mime: str, fallback: str) -> str:
    """A safe file name: no folders, no control characters, its real ending."""
    name = (filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]+", " ", name).strip(" .")
    stem = re.sub(r"\.(pdf|docx?)$", "", name, flags=re.I).strip() or fallback
    return stem[: MAX_NAME - 5].strip() + ALLOWED[mime]


def check_upload(
    content: bytes, filename: str | None, fallback: str
) -> tuple[str, str]:
    """The file's real type and a safe name. Raises ValueError, in plain
    words, for an empty, too big or unsupported file."""
    if not content:
        raise ValueError("That file is empty.")
    if len(content) > MAX_BYTES:
        raise ValueError("That file is over 10 MB.")
    mime = kind_of(content)
    if mime is None:
        raise ValueError("Upload a PDF or a Word (.docx) file.")
    return mime, clean_name(filename, mime, fallback)
