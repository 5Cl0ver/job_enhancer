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


# A Word file is a zip: what it says it unpacks to is capped, so a small file
# can't blow up to hundreds of MB when it's read (zipfile never unpacks past
# the size an entry declares).
MAX_UNPACKED = 50 * 1024 * 1024
MAX_DOCUMENT_XML = 20 * 1024 * 1024


class TooBig(ValueError):
    """A Word file that would unpack to far more than any résumé or letter."""


def kind_of(content: bytes) -> str | None:
    """The file's real type from its bytes: a PDF, a Word file, else None.
    Raises TooBig for a Word file that would unpack too big."""
    if content[:1024].find(b"%PDF-") != -1:
        return PDF
    if content[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as z:
                # Only the list is read: nothing is unpacked here.
                infos = z.infolist()
        except Exception:  # a broken zip, in any of its ways
            return None
        doc = next((i for i in infos if i.filename == "word/document.xml"), None)
        if doc is None:
            return None
        total = sum(i.file_size for i in infos)
        if doc.file_size > MAX_DOCUMENT_XML or total > MAX_UNPACKED:
            raise TooBig("That Word file is too big to open.")
        return DOCX
    return None


_ENDING = re.compile(r"\.(pdf|docx?)$", flags=re.I)


def _stem(filename: str | None) -> str:
    """The name without folders, control characters or a file ending."""
    name = (filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]+", " ", name).strip(" .")
    return _ENDING.sub("", name).strip()[: MAX_NAME - 5].strip()


def clean_name(filename: str | None, mime: str, fallback: str) -> str:
    """A safe file name: no folders, no control characters, its real ending."""
    return (_stem(filename) or fallback[: MAX_NAME - 5]) + ALLOWED[mime]


def renamed(new: str, old: str) -> str | None:
    """A stored file's new name (spec 059), cleaned like an upload's and
    keeping the file's own ending; None when nothing is left of it."""
    stem = _stem(new)
    if not stem:
        return None
    ending = _ENDING.search(old)
    return stem + (ending.group(0).lower() if ending else "")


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


# Control characters a plain letter never holds (tabs and line breaks are fine).
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def plain_text(content: bytes) -> str | None:
    """A plain-text file's words (spec 061, US9: a cover letter as .txt), or
    None when the bytes aren't text. UTF-8 (with or without its mark), else
    Windows' usual encoding; anything holding control characters is refused."""
    if not content or b"\x00" in content:
        return None
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            text = content.decode(encoding)
        except UnicodeDecodeError:
            continue
        if _CONTROL.search(text):
            return None
        return text.replace("\r\n", "\n").strip() or None
    return None
