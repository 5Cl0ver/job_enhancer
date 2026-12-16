"""Cover letters, like résumés (spec 031).

A cover letter is a written document (``GeneratedDocument`` of type
``cover_letter``) holding just the letter: the opening line, 3–4 short
paragraphs and the sign-off. Its PDF is drawn on demand in the résumé's look:
the job's résumé header (name, title line, contact) when Claude made one, else
the name and contact from the profile, then the date and the letter.

A saved job points at the letter that goes with it (``cover_letter_id``); Job
Catcher attaches that PDF to a cover-letter upload box, or pastes the text into
a cover-letter text box. Claude writes one only when an application asks for
it (``save_cover_letter``); the app never writes one itself.
"""

import re
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.application_profile import ApplicationProfile
from app.models.apply import ApplyRun
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import person_names
from app.services.resume_pdf import render_letter_pdf
from app.utils.company_name import clean_company

KIND = "cover_letter"
MODEL = "claude-connector"
USER_MODEL = "user"  # the user's own letter (spec 040)
UPLOAD_MODEL = "upload"  # the user's own letter, uploaded as a file (spec 042)
BUILDER_MODEL = "builder"  # put together from the user's own pieces (spec 047 C)
MIN_CHARS = 150
MAX_CHARS = 4_000  # what Claude saves: about 250 words, with room
MAX_WORDS = 330
MAX_EDIT_CHARS = 10_000  # what the user may save by hand
MAX_LISTED = 100

# The stiff openings the owner asked never to see. "Hi Jordan," and "Hello
# Jordan," are fine; "Hi team," or "Hello hiring manager," are not.
_STIFF_START = re.compile(
    r"^(dear\b|to whom it may concern"
    r"|(hi|hello|hey)\b[\s,]*(the\s+)?(hiring\s+(manager|team)|team|there|sir|madam|all)\b"
    r"|hiring\s+(manager|team)\b)",
    re.I,
)
# A greeting alone on its line ("Greetings," / "Hello!"), not a sentence.
_BARE_GREETING = re.compile(r"^(greetings|hello|hi|hey)\s*[,.!:;]?$", re.I)
_STIFF_ANYWHERE = re.compile(
    r"\bI(?:\s+am|['’]m)\s+writing\s+to\s+(express|apply|submit)\b", re.I
)
_PLACEHOLDER = re.compile(r"\[[^\]\n]{2,}\]")
_MARKUP = re.compile(r"(\*\*|__|`|^#+\s*|^>\s*)")
_RE_LINE = re.compile(r"^re\s*:", re.I)
_MONTHS = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
_DATE_LINE = re.compile(
    rf"^({_MONTHS}\s+\d{{1,2}},?\s+\d{{4}}|\d{{1,2}}\s+{_MONTHS}\s+\d{{4}}"
    r"|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\.?$",
    re.I,
)
# A contact line: an email, a phone number, a link, or "a · b" / "a | b" parts.
_CONTACT_LINE = re.compile(
    r"@|https?://|linkedin|github|\s[·|]\s|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}", re.I
)
# A name on its own: two to four capitalised words, nothing else.
_NAME_LINE = re.compile(r"^[A-Z][\w'.-]*(\s+[A-Z][\w'.-]*){1,3}$")


def _plain_line(line: str) -> str:
    return _MARKUP.sub("", line.strip()).strip()


def opening_line(text: str) -> str:
    """The letter's first real line: markdown stripped, and a leading "Re:"
    line, name or contact header line, or date line skipped."""
    lines = [p for p in (_plain_line(ln) for ln in text.splitlines()) if p]
    for i, line in enumerate(lines):
        if _STIFF_START.match(line) or _BARE_GREETING.match(line):
            return line  # "Dear Hiring Manager" is never taken for a name
        header = (
            _RE_LINE.match(line)
            or _DATE_LINE.match(line)
            or _CONTACT_LINE.search(line)
            or _NAME_LINE.match(line)
        )
        if not header or i >= 6:
            return line
    return lines[-1] if lines else ""


def _stiff(text: str) -> bool:
    first = opening_line(text)
    return bool(_STIFF_START.match(first) or _BARE_GREETING.match(first))


#: Each rule check_letter holds a letter to, by code, with the reason Claude
#: is given. The letter builder (spec 047 C) shows the same rules to the user
#: as friendly warnings (``letter_builder.WARNINGS``).
_REASONS = {
    "short": (
        "That cover letter is too short. Write 3–4 short paragraphs and a "
        "sign-off with the user's name."
    ),
    "long": "Keep the cover letter under about 250 words.",
    "markup": (
        "Write only the letter, as plain paragraphs: the app puts the "
        "user's name and contact on top."
    ),
    "stiff_start": (
        'No "Dear …", "To whom it may concern" or "Hi team". Open with a '
        'direct line about the role, or "Hi <name>," only when you know the '
        "hiring manager's name."
    ),
    "stiff_phrase": (
        'Don\'t write "I am writing to express my interest". Say something '
        "specific about the role and the user instead."
    ),
    "placeholder": (
        "The letter still has a [placeholder]. Use real words from the job "
        "and the master profile, or leave that part out."
    ),
}


def letter_problems(content: str) -> list[str]:
    """Every rule the letter breaks, by code (see ``_REASONS``), in the
    order ``check_letter`` checks them."""
    text = (content or "").replace("\r\n", "\n").strip()
    out: list[str] = []
    if len(text) < MIN_CHARS:
        out.append("short")
    if len(text) > MAX_CHARS or len(text.split()) > MAX_WORDS:
        out.append("long")
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if any(ln.startswith(("#", ">")) for ln in lines):
        out.append("markup")
    if _stiff(text):
        out.append("stiff_start")
    if _STIFF_ANYWHERE.search(text.replace("**", "").replace("__", "")):
        out.append("stiff_phrase")
    if _PLACEHOLDER.search(text):
        out.append("placeholder")
    return out


def check_letter(content: str) -> str:
    """The letter, or ValueError with a plain reason Claude can fix."""
    text = (content or "").replace("\r\n", "\n").strip()
    problems = letter_problems(text)
    if problems:
        raise ValueError(_REASONS[problems[0]])
    return text


def check_edit(content: str) -> str:
    """The user's own text: anything they like, within a size cap."""
    text = (content or "").strip()
    if not text:
        raise ValueError("The cover letter can't be empty.")
    if len(text) > MAX_EDIT_CHARS:
        raise ValueError("That cover letter is too long (over 10,000 characters).")
    return text


def text_of(doc: GeneratedDocument) -> str:
    return doc.edited_content or doc.content or ""


def is_file(doc: GeneratedDocument) -> bool:
    """An uploaded letter: its own file is attached, never a drawn PDF."""
    # Set with the file, and never loads the (deferred) bytes.
    return doc.file_mime is not None


async def own_letter(
    db: AsyncSession, user_id: uuid.UUID, letter_id: uuid.UUID | None
) -> GeneratedDocument | None:
    """One of the user's cover letters, else None."""
    if letter_id is None:
        return None
    return await db.scalar(
        select(GeneratedDocument).where(
            GeneratedDocument.id == letter_id,
            GeneratedDocument.user_id == user_id,
            GeneratedDocument.document_type == KIND,
        )
    )


async def save_for_job(
    db: AsyncSession,
    user: User,
    sj: SavedJob,
    content: str,
    run: ApplyRun | None,
) -> tuple[GeneratedDocument, bool]:
    """Save Claude's letter; returns it and whether it is now the job's.

    A second save in the same run replaces that run's letter. The user's
    choice always wins: the letter becomes the job's only when the job has
    no letter yet and this run hasn't saved one (so nobody chose "None"
    after it), or when the job's letter is still the one this run saved.
    A letter the user picked is never written over, and stays the job's."""
    text = check_letter(content)
    before = run.cover_letter_id if run else None
    if before is None:
        attach = sj.cover_letter_id is None
    else:
        # The user chose None or another letter after Claude's last save.
        attach = sj.cover_letter_id == before
    doc = await own_letter(db, user.id, before)
    if doc is None:
        doc = GeneratedDocument(
            user_id=user.id,
            job_listing_id=sj.job_listing_id,
            document_type=KIND,
            content=text,
            model_used=MODEL,
        )
        db.add(doc)
    else:
        doc.content, doc.edited_content = text, None
    await db.flush()
    if attach:
        sj.cover_letter_id = doc.id
        sj.updated_at = datetime.now(UTC)
    if run:
        run.cover_letter_id = doc.id
    await db.flush()
    return doc, attach


async def write_for_job(
    db: AsyncSession,
    user_id: uuid.UUID,
    saved_job_id: uuid.UUID,
    content: str,
    model: str = USER_MODEL,
) -> GeneratedDocument:
    """The user's own letter for one job (spec 040), typed or pasted in the
    app: it becomes the job's letter, so Job Catcher attaches its PDF. Their
    words as they are (``check_edit``), never Claude's rules. ``model`` is
    ``BUILDER_MODEL`` for a letter put together from their own pieces (spec
    047 C); each kind is changed in place on its job, never another kind."""
    text = check_edit(content.replace("\r\n", "\n"))
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    if sj is None:
        raise LookupError("Saved job not found")
    # The job's own letter the user wrote before, used by no other job: it's
    # changed in place, never one more version each time (spec 041).
    mine = await _own_user_letter(db, user_id, sj, model=model)
    if mine is not None:
        mine.content, mine.edited_content = text, None
        sj.updated_at = datetime.now(UTC)
        await db.flush()
        return mine
    doc = GeneratedDocument(
        user_id=user_id,
        job_listing_id=sj.job_listing_id,
        document_type=KIND,
        content=text,
        model_used=model,
    )
    db.add(doc)
    await db.flush()
    sj.cover_letter_id = doc.id
    sj.updated_at = datetime.now(UTC)
    await db.flush()
    return doc


async def upload_for_job(
    db: AsyncSession,
    user_id: uuid.UUID,
    saved_job_id: uuid.UUID,
    content: bytes,
    mime: str,
    filename: str,
    text: str,
) -> GeneratedDocument:
    """The user's own cover letter FILE for one job (spec 042): kept and
    attached as it is; its text (read from the file) goes in cover-letter text
    boxes. It becomes the job's letter. A file uploaded for this job before,
    used by no other job, is replaced in place."""
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    if sj is None:
        raise LookupError("Saved job not found")
    doc = await _own_user_letter(db, user_id, sj, model=UPLOAD_MODEL)
    if doc is None:
        doc = GeneratedDocument(
            user_id=user_id,
            job_listing_id=sj.job_listing_id,
            document_type=KIND,
            model_used=UPLOAD_MODEL,
            content="",
        )
        db.add(doc)
    doc.content, doc.edited_content = text[:MAX_EDIT_CHARS], None
    doc.file_data, doc.file_mime, doc.file_name = content, mime, filename
    doc.created_at = datetime.now(UTC)  # "Uploaded <date>" is this upload's
    await db.flush()
    sj.cover_letter_id = doc.id
    sj.updated_at = datetime.now(UTC)
    await db.flush()
    return doc


async def _own_user_letter(
    db: AsyncSession, user_id: uuid.UUID, sj: SavedJob, model: str = USER_MODEL
) -> GeneratedDocument | None:
    """The job's letter when the user wrote it for this job and no other saved
    job uses it; else None (a Claude letter, or one shared, stays as it is)."""
    if sj.cover_letter_id is None:
        return None
    doc = await own_letter(db, user_id, sj.cover_letter_id)
    if (
        doc is None
        or doc.model_used != model
        or doc.job_listing_id != sj.job_listing_id
    ):
        return None
    shared = await db.scalar(
        select(SavedJob.id).where(
            SavedJob.user_id == user_id,
            SavedJob.cover_letter_id == doc.id,
            SavedJob.id != sj.id,
        )
    )
    return None if shared else doc


async def set_for_job(
    db: AsyncSession,
    user_id: uuid.UUID,
    saved_job_id: uuid.UUID,
    letter_id: uuid.UUID | None,
) -> SavedJob:
    """The letter that goes with one saved job; None = no cover letter.
    Raises LookupError when the job or the letter isn't the user's."""
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    if sj is None:
        raise LookupError("Saved job not found")
    if letter_id is not None and await own_letter(db, user_id, letter_id) is None:
        raise LookupError("Cover letter not found")
    sj.cover_letter_id = letter_id
    sj.updated_at = datetime.now(UTC)
    await db.flush()
    return sj


async def listed(db: AsyncSession, user_id: uuid.UUID) -> list[dict]:
    """The user's cover letters, newest first, with the job each was for."""
    rows = await db.execute(
        select(
            GeneratedDocument.id,
            GeneratedDocument.job_listing_id,
            GeneratedDocument.created_at,
            GeneratedDocument.file_name,
            JobListing.title,
            JobListing.company,
        )
        .outerjoin(JobListing, GeneratedDocument.job_listing_id == JobListing.id)
        .where(
            GeneratedDocument.user_id == user_id,
            GeneratedDocument.document_type == KIND,
        )
        .order_by(GeneratedDocument.created_at.desc())
        .limit(MAX_LISTED)
    )
    return [
        {
            "id": r.id,
            "job_listing_id": r.job_listing_id,
            "created_at": r.created_at,
            "job_title": r.title or "",
            "company": clean_company(r.company) or "",
            "file_name": r.file_name,
        }
        for r in rows
    ]


# --------------------------------------------------------------------------- #
# The file
# --------------------------------------------------------------------------- #


async def _profile(db: AsyncSession, user_id: uuid.UUID) -> ApplicationProfile | None:
    """The profile row, or its shape from the career profile store (083, R9)."""
    from app.profile.read import legacy_profile

    return await legacy_profile(db, user_id)


def _name(p: ApplicationProfile | None) -> str:
    name = " ".join(x for x in [p and p.first_name, p and p.last_name] if x)
    return re.sub(r"\s+", " ", name).strip()[:120]


# The name the user goes by (spec 050 C: one helper for letters and files).
_signer = person_names.goes_by


async def signer_name(db: AsyncSession, user_id: uuid.UUID) -> str:
    """The name a letter is signed with: the one the user goes by."""
    return _signer(await _profile(db, user_id))


async def file_name(db: AsyncSession, user_id: uuid.UUID) -> str:
    name = person_names.for_file(await _profile(db, user_id))
    return f"{name} - Cover letter.pdf" if name else "Cover letter.pdf"


def _bare(url: str | None) -> str:
    return re.sub(r"^https?://(www\.)?", "", (url or "").strip()).rstrip("/")


def resume_header(text: str) -> str:
    """A résumé's header lines (name, title line, contact): everything before
    its first section heading."""
    out: list[str] = []
    for line in (text or "").splitlines():
        if line.strip().startswith("## "):
            break
        out.append(line.rstrip())
    header = "\n".join(out).strip()
    return header if header.startswith("# ") else ""


async def _header(db: AsyncSession, doc: GeneratedDocument) -> str:
    """The job's résumé header when Claude made one, else the profile's."""
    if doc.job_listing_id is not None:
        made = await db.scalar(
            select(GeneratedDocument)
            .join(Resume, Resume.document_id == GeneratedDocument.id)
            .join(SavedJob, SavedJob.resume_id == Resume.id)
            .where(
                SavedJob.user_id == doc.user_id,
                SavedJob.job_listing_id == doc.job_listing_id,
                GeneratedDocument.user_id == doc.user_id,
            )
            .limit(1)
        )
        if made is not None and (head := resume_header(text_of(made))):
            return head
    p = await _profile(db, doc.user_id)
    name = _name(p)
    if not name:
        return ""
    user = await db.get(User, doc.user_id)
    place = ", ".join(x for x in [p and p.city, p and p.state] if x)
    from app.profile.read import contact_email

    contact = [
        place,
        p.phone if p else None,
        # The profile email when the store serves the user (spec 083, D11).
        (await contact_email(db, user) or None) if user else None,
        _bare(p.linkedin_url if p else None),
        _bare(p.portfolio_url or p.github_url if p else None),
    ]
    line = " · ".join(x for x in contact if x)
    return f"# {name}\n{line}" if line else f"# {name}"


def _date_line(doc: GeneratedDocument) -> str:
    at = doc.created_at or datetime.now(UTC)
    return f"{at:%B} {at.day}, {at.year}"


async def pdf_of(db: AsyncSession, doc: GeneratedDocument) -> tuple[bytes, str]:
    """The letter as a PDF in the résumé's look, and its file name. An
    uploaded letter is its own file, as it is (see ``file_of``)."""
    if is_file(doc):
        data = await db.scalar(
            select(GeneratedDocument.file_data).where(GeneratedDocument.id == doc.id)
        )
        return data or b"", doc.file_name or "Cover letter.pdf"
    data = render_letter_pdf(await _header(db, doc), text_of(doc), _date_line(doc))
    return data, await file_name(db, doc.user_id)


def mime_of(doc: GeneratedDocument) -> str:
    """The letter's file type: an uploaded file's own, else a drawn PDF."""
    return (doc.file_mime if is_file(doc) else None) or "application/pdf"


# --------------------------------------------------------------------------- #
# A letter from the first day (spec 061, US9): kept in Me, no job needed
# --------------------------------------------------------------------------- #

#: The plain template when no AI can write a draft: the user fills the parts
#: in [brackets] (saving refuses while any are left).
TEMPLATE = (
    "Hello {company} team,\n\n"
    "I'd like to apply for the {title} role. [One or two lines on why this job "
    "and this company, in your own words.]\n\n"
    "[A short story: a time you did the kind of work this job asks for, what "
    "you did and how it turned out.]\n\n"
    "[Two or three skills from your Main résumé that match the posting, and "
    "where you used them.]\n\n"
    "Thank you for reading. I'd be glad to talk about how I can help.\n\n"
    "{name}"
)


def template(name: str, title: str, company: str) -> str:
    """The fill-in letter, with what is known already put in."""
    return TEMPLATE.format(
        company=company.strip() or "[Company]",
        title=title.strip() or "[job title]",
        name=name.strip() or "[Your name]",
    )


def has_blanks(text: str) -> bool:
    """A part in [brackets] still waiting to be filled in."""
    return bool(_PLACEHOLDER.search(text or ""))


async def upload_own(
    db: AsyncSession,
    user_id: uuid.UUID,
    content: bytes,
    mime: str | None,
    filename: str | None,
    text: str,
) -> GeneratedDocument:
    """The user's own cover letter, uploaded in Me (spec 061, US9), for no
    job yet: a PDF or Word file is kept and attached as it is (like a job's
    upload, spec 042); a plain-text file becomes a written letter, its PDF
    drawn like any other. Pick which job uses it on the job's page."""
    doc = GeneratedDocument(
        user_id=user_id,
        job_listing_id=None,
        document_type=KIND,
        model_used=UPLOAD_MODEL if mime else USER_MODEL,
        content=text[:MAX_EDIT_CHARS],
    )
    if mime:
        doc.file_data, doc.file_mime, doc.file_name = content, mime, filename
    db.add(doc)
    await db.flush()
    return doc


async def save_own(
    db: AsyncSession, user_id: uuid.UUID, content: str
) -> GeneratedDocument:
    """A letter the user typed or finished from a draft in Me (spec 061,
    US9): their words as they are (``check_edit``), with no [blank] left."""
    text = check_edit(content.replace("\r\n", "\n"))
    if has_blanks(text):
        raise ValueError("Fill in the parts in [brackets] first.")
    doc = GeneratedDocument(
        user_id=user_id,
        job_listing_id=None,
        document_type=KIND,
        content=text,
        model_used=USER_MODEL,
    )
    db.add(doc)
    await db.flush()
    return doc


# The AI's sign-off blank on its own last line: "[Name]", "[Your Name]",
# "[Your full name]" (spec 061 review: the model signs that way).
_NAME_BLANK = re.compile(r"\n[ \t]*\[(?:your\s+)?(?:full\s+)?name\][ \t]*$", re.I)


def signed(text: str, name: str) -> str:
    """The draft with a trailing name blank replaced by the user's name. With
    no name known it stays, so the blank check asks them to fill it in."""
    text = (text or "").rstrip()
    if not name.strip():
        return text
    return _NAME_BLANK.sub("\n" + name.strip(), text)
