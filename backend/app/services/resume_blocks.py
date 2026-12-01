"""The master résumé as pieces (spec 047 A).

``read_pieces`` splits the master résumé into pieces, in order: the header
(name, title, contact), summary openers, each job's header and its bullets,
skills rows, education lines, certifications and projects. ``assemble`` puts
pieces back together as Markdown in the layout ``resume_pdf`` draws (spec 025),
so reading the master and assembling it gives the master's content in the same
order. Both are pure; the database part is at the bottom.

Two ways in:

- **Markdown** (the master was written in the résumé layout): ``#`` name,
  ``>`` title, ``## SECTION``, job headers with dates on the right, ``###``
  sub-headings, ``-`` bullets, ``**Label:** items`` skills rows.
- **Plain text** (an uploaded PDF or Word file): section headings, date
  ranges and bullet marks found the way ``resume_reader`` finds them; the
  résumé's ``parsed_history`` confirms which short lines name a job.

Facts are **locked** — the header, job headers (title, employer, dates),
education lines and any work-authorization line — and their text never
changes. Each piece's ``text_hash`` is the hash of its text as read, so reading
the master again finds the same pieces (keeping the user's edits and tags)
instead of adding copies. Nothing here invents text: every piece is a line of
the master.
"""

import hashlib
import logging
import re
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Protocol

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.resume import Resume
from app.models.resume_block import ResumeBlock
from app.services import master_profile, match, resume_reader
from app.services.resume_pdf import _label_row, _split_header, _strip_md

logger = logging.getLogger(__name__)

MAX_TEXT = 50_000
MAX_PIECES = 400
MAX_PIECE_TEXT = 1000
MAX_TAGS = 20
MAX_TAG_LEN = 40
AUTO_TAGS = 12

#: Pieces that carry skill tags (what a posting's skills are matched against).
TAGGABLE = frozenset({"bullet", "opener", "project"})
#: Pieces other lines belong to (a bullet's ``role_ref`` names one).
ENTRIES = frozenset({"role", "project", "education"})

# "Authorized to work in the US", "No sponsorship needed", "US citizen"…
_WORK_AUTH = re.compile(
    r"\b(?:authori[sz]ed\s+to\s+work|work\s+authori[sz]ation|eligible\s+to\s+work|"
    r"right\s+to\s+work|sponsorship|work\s+visa|green\s+card|citizen(?:ship)?\b|"
    r"permanent\s+resident)",
    re.IGNORECASE,
)
_RULE = re.compile(r"[-*_ ]{3,}")
_LIST = re.compile(r"^(?:[-*•]\s+)")
# "Languages: Python, SQL" in a plain-text skills section.
_PLAIN_LABEL = re.compile(r"^([A-Za-z][^:]{0,40}):\s+(\S.*)$")
# A short ALL-CAPS line after the first heading: a heading the reader doesn't
# know by name ("AWARDS & HONORS").
_CAPS_HEADING = re.compile(r"^[A-Z][A-Z &/,'-]{2,39}$")
# "Skills: Python, SQL" / "Technical Skills: …": a skills row written on one
# line, with or without a list mark, anywhere in the résumé.
_SKILLS_LINE = re.compile(
    r"^(?:[-*•]\s+)?((?:technical |core |key |hard |soft |it )?skills"
    r"(?:\s*(?:&|and)\s*(?:tools|technologies|abilities))?|technologies|"
    r"technical proficienc(?:y|ies)|(?:core |key )?competencies)\s*:\s*(\S.*)$",
    re.IGNORECASE,
)


@dataclass
class Piece:
    """One piece, before it is stored (the ORM row has the same fields)."""

    kind: str
    text: str
    section: str = ""
    prefix: str = ""
    role_ref: str | None = None
    locked: bool = False
    tags: list[str] = field(default_factory=list)
    default_on: bool = True
    position: int = 0
    text_hash: str = ""


class PieceLike(Protocol):
    kind: str
    text: str
    section: str
    prefix: str
    role_ref: str | None
    position: int
    text_hash: str


# --------------------------------------------------------------------------- #
# Reading
# --------------------------------------------------------------------------- #
def _norm(text: str) -> str:
    return " ".join(_strip_md(text).split()).lower()


#: Sections whose "Skills: …" lines belong to a job or project (or already
#: to the skills list), so they are never moved into a skills section.
_KEEPS_SKILLS_LINES = frozenset({"skills", "work", "projects"})


def is_skills_line(text: str) -> tuple[str, str] | None:
    """("Skills", "Python, SQL") for a plain "Skills: Python, SQL" line."""
    m = _SKILLS_LINE.match(_strip_md(text).strip())
    return (m.group(1).strip(), m.group(2).strip()) if m else None


def section_type(name: str) -> str:
    """What a section holds, from its heading."""
    n = name.upper()
    if re.search(r"EDUCATION|ACADEMIC", n):
        return "education"  # "Education & Certifications" too: kept locked
    if re.search(r"CERTIF|LICEN[CS]E|CREDENTIAL", n):
        return "certs"
    if re.search(r"SUMMARY|PROFILE|OBJECTIVE|ABOUT", n):
        return "summary"
    if re.search(r"SKILL|COMPETENC|TECHNOLOG|TOOLS|EXPERTISE", n):
        return "skills"
    if "PROJECT" in n:
        return "projects"
    if re.search(r"EXPERIENCE|EMPLOYMENT|WORK|CAREER|HISTORY|VOLUNTEER|LEADERSHIP", n):
        return "work"
    return "other"


class _Builder:
    """Collects pieces in order and gives each a hash unique in this résumé
    (a second identical line gets its own), so re-reading matches one to one."""

    def __init__(self) -> None:
        self.pieces: list[Piece] = []
        self._seen: dict[str, int] = {}

    def add(self, kind: str, text: str, **kw) -> Piece:
        base = f"{kind}\n{_norm(text)}"
        n = self._seen.get(base, 0)
        self._seen[base] = n + 1
        key = base if n == 0 else f"{base}\n#{n}"
        locked = kw.pop("locked", False) or bool(_WORK_AUTH.search(text))
        piece = Piece(
            kind=kind,
            text=text[:MAX_PIECE_TEXT] if kind != "header" else text,
            locked=locked,
            position=len(self.pieces),
            text_hash=hashlib.sha256(key.encode()).hexdigest(),
            **kw,
        )
        self.pieces.append(piece)
        return piece


def is_markdown(text: str) -> bool:
    """Written in the résumé layout (``## `` headings), not a file's text."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    sections = sum(1 for ln in lines if ln.startswith("## "))
    starts_with_name = bool(lines) and lines[0].startswith("# ")
    return sections >= 2 or (starts_with_name and sections >= 1)


def _from_markdown(text: str) -> list[Piece]:
    b = _Builder()
    header: list[str] = []
    section, stype = "", ""
    parent: str | None = None
    in_header = True

    def flush_header() -> None:
        if header:
            b.add("header", "\n".join(header), locked=True)
            header.clear()

    for raw in text.splitlines():
        s = raw.strip()
        if not s or _RULE.fullmatch(s):
            continue
        if s.startswith("## "):
            if in_header:
                flush_header()
                in_header = False
            section = _strip_md(s[3:]).strip().upper()[:80]
            stype, parent = section_type(section), None
            continue
        if in_header:
            header.append(s)
            continue
        kw = {"section": section}
        if s.startswith(("### ", "#### ")):
            b.add("group", s.lstrip("#").strip(), prefix="### ", role_ref=parent, **kw)
        elif _LIST.match(s):
            body = _LIST.sub("", s).strip()
            kind = {
                "summary": "opener",
                "skills": "skills_row",
                "certs": "cert",
            }.get(stype, "bullet")
            b.add(
                kind,
                body,
                prefix="- ",
                role_ref=parent if kind == "bullet" else None,
                locked=stype == "education",
                **kw,
            )
        elif _label_row(s) or (
            is_skills_line(s)
            and not _LIST.match(s)
            and stype not in _KEEPS_SKILLS_LINES
        ):
            b.add("skills_row", s, **kw)
        elif _split_header(s) and stype not in ("summary", "skills"):
            kind = {"education": "education", "certs": "cert", "projects": "project"}
            piece = b.add(
                kind.get(stype, "role"),
                s,
                locked=stype not in ("certs", "projects"),
                **kw,
            )
            parent = piece.text_hash if piece.kind in ENTRIES else None
        else:
            kind = {
                "summary": "opener",
                "education": "education",
                "certs": "cert",
                "skills": "skills_row",
            }.get(stype, "line")
            b.add(
                kind,
                s,
                role_ref=parent if kind == "line" else None,
                locked=kind == "education",
                **kw,
            )
    flush_header()
    return b.pieces


def _history_names(history: dict | None) -> list[str]:
    """Lower-case titles, employers and places the résumé reader found."""
    names: list[str] = []
    for job in (history or {}).get("work") or []:
        if isinstance(job, dict):
            for key in ("title", "company", "location"):
                value = str(job.get(key) or "").strip().lower()
                if len(value) >= 2:
                    names.append(value)
    return names


def _plain_sections(text: str) -> list[tuple[str, str, list[str]]]:
    """(heading as written, section type, lines) in order; the top first."""
    out: list[tuple[str, str, list[str]]] = [("", "top", [])]
    for raw in text[:MAX_TEXT].splitlines():
        line = raw.strip()[: resume_reader.MAX_LINE]
        if not line or resume_reader.is_page_break(line) or _RULE.fullmatch(line):
            continue
        after_top = len(out) > 1
        if resume_reader.heading_of(line) or (
            after_top and _CAPS_HEADING.fullmatch(line)
        ):
            name = line.rstrip(":").strip().upper()[:80]
            out.append((name, section_type(name), []))
            continue
        if is_skills_line(line) and out[-1][1] not in _KEEPS_SKILLS_LINES:
            # "Skills: Python, SQL" between other lines: a skills row, then
            # back to the section it sat in. Under a job or a project it is
            # that job's own line ("• Technologies: React"), never moved.
            name, kind, _ = out[-1]
            out.append(("SKILLS", "skills", [line]))
            if kind != "top":
                out.append((name, kind, []))
            continue
        out[-1][2].append(line)
    return out


def _plain_entries(
    b: _Builder,
    section: str,
    lines: list[str],
    names: list[str],
    *,
    entry_kind: str,
) -> None:
    """A work or projects section: job headers (a date line plus the short
    lines naming the job), their bullets, and wrapped lines joined back."""
    locked = entry_kind == "role"
    parent: str | None = None
    entry: Piece | None = None  # the entry just added, until its first bullet
    pending: list[str] = []
    marker = False

    def last_text() -> str:
        return b.pieces[-1].text if b.pieces else ""

    def known(line: str) -> bool:
        low = line.lower()
        return not names or any(n in low or low in n for n in names)

    def flush() -> None:
        for line in pending:
            last = b.pieces[-1] if b.pieces else None
            if (
                last is not None
                and last.section == section
                and last.kind in ("bullet", "line")
                and resume_reader.continues(last.text, line)
            ):
                last.text = resume_reader.join_wrapped(last.text, line)[:MAX_PIECE_TEXT]
            else:
                b.add("line", line, section=section, role_ref=parent)
        pending.clear()

    for line in lines:
        if resume_reader.is_lone_mark(line):
            marker = True
            continue
        body = line if marker else resume_reader.bullet_text(line)
        marker = False
        if body:
            flush()
            entry = None
            b.add("bullet", body, section=section, prefix="- ", role_ref=parent)
            continue
        dated = resume_reader.has_job_dates(line)
        named = (
            entry_kind == "project"
            and resume_reader.looks_like_name(line)
            and not (pending or entry)
        )
        if dated or named:
            # Up to two short lines just above name the job ("Title" over
            # "Company | dates"); a line carrying on a sentence never does.
            head: list[str] = []
            while pending and len(head) < 2:
                cand = pending[-1]
                before = pending[-2] if len(pending) > 1 else last_text()
                if (
                    not resume_reader.looks_like_name(cand)
                    or not known(cand)
                    or (before and resume_reader.continues(before, cand))
                ):
                    break
                head.insert(0, pending.pop())
            flush()
            entry = b.add(
                entry_kind,
                " | ".join([*head, line]),
                section=section,
                locked=locked,
            )
            parent = entry.text_hash
            continue
        # The company (or title) on the line under "Title  dates".
        if (
            entry is not None
            and entry is b.pieces[-1]
            and not pending
            and resume_reader.looks_like_name(line)
            and known(line)
            and line.count(" | ") < 3
        ):
            entry.text = f"{entry.text} | {line}"  # rehashed in read_pieces
            continue
        pending.append(line)
    flush()


def _from_plain(text: str, history: dict | None) -> list[Piece]:
    b = _Builder()
    names = _history_names(history)
    for section, stype, lines in _plain_sections(text):
        if stype == "top":
            if lines:
                first, *rest = lines
                header = "\n".join([f"# {first.lstrip('# ')}", *rest])
                b.add("header", header, locked=True)
            continue
        if stype == "work":
            _plain_entries(b, section, lines, names, entry_kind="role")
            continue
        if stype == "projects":
            _plain_entries(b, section, lines, names, entry_kind="project")
            continue
        parent: str | None = None
        paragraph: Piece | None = None
        for line in lines:
            body = resume_reader.bullet_text(line)
            prefix = "- " if body else ""
            text_ = body or line
            if stype == "summary":
                # A PDF wraps a paragraph: its lines are one opener.
                if not body and paragraph is not None:
                    paragraph.text = resume_reader.join_wrapped(paragraph.text, line)[
                        :MAX_PIECE_TEXT
                    ]
                    continue
                piece = b.add("opener", text_, section=section, prefix=prefix)
                paragraph = None if body else piece
            elif stype == "education":
                if body and parent:
                    b.add(
                        "bullet",
                        text_,
                        section=section,
                        prefix=prefix,
                        role_ref=parent,
                        locked=True,
                    )
                else:
                    parent = b.add(
                        "education", text_, section=section, locked=True
                    ).text_hash
            elif stype == "certs":
                b.add("cert", text_, section=section, prefix=prefix)
            elif stype == "skills":
                m = _PLAIN_LABEL.match(text_)
                row = f"**{m.group(1).strip()}:** {m.group(2).strip()}" if m else text_
                if not m and (sk := is_skills_line(line)):
                    row = f"**{sk[0]}:** {sk[1]}"
                b.add("skills_row", row, section=section, prefix=prefix)
            else:
                b.add(
                    "bullet" if body else "line", text_, section=section, prefix=prefix
                )
    return b.pieces


def _rehash(pieces: list[Piece]) -> list[Piece]:
    """Hashes from the final text (plain-text headers grow as lines join),
    with every ``role_ref`` pointed at its entry's new hash."""
    b = _Builder()
    moved: dict[str, str] = {}
    for p in pieces:
        new = b.add(
            p.kind,
            p.text,
            section=p.section,
            prefix=p.prefix,
            role_ref=p.role_ref,
            locked=p.locked,
        )
        moved[p.text_hash] = new.text_hash
    for p in b.pieces:
        if p.role_ref is not None:
            p.role_ref = moved.get(p.role_ref)
    return b.pieces


def tags_for(text: str) -> list[str]:
    """The skills a piece shows, in the words match.py matches postings by."""
    return match.extract_keywords(_strip_md(text))[:AUTO_TAGS]


def read_pieces(text: str, history: dict | None = None) -> list[Piece]:
    """The résumé's pieces, in order, with skill tags on bullets."""
    text = (text or "").replace("\r\n", "\n")[:MAX_TEXT]
    if not text.strip():
        return []
    pieces = _from_markdown(text) if is_markdown(text) else _from_plain(text, history)
    pieces = _rehash(pieces)[:MAX_PIECES]
    for p in pieces:
        if p.kind in TAGGABLE:
            p.tags = tags_for(p.text)
    return pieces


#: Words of a job's date range ("jan", "2022", "present"), not of its name.
_DATE_WORD = re.compile(
    r"^(?:\d+|present|current|now|to|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|"
    r"oct|nov|dec|january|february|march|april|june|july|august|september|"
    r"october|november|december)$"
)


def _loose(text: str) -> str:
    return " ".join(re.sub(r"[^\w]+", " ", _strip_md(text).lower()).split())


def descriptions_for(
    work: Sequence[dict], text: str, history: dict | None = None
) -> list[str]:
    """For each job in ``work`` (title, company), its bullets in the résumé
    ``text`` as one "What you did" text ("• one\n• two"), or "" when the
    résumé has no job naming that title and company. Only the résumé's own
    lines; nothing written."""
    pieces = read_pieces(text, history)
    roles: list[tuple[str, list[str]]] = []
    for p in pieces:
        if p.kind == "role":
            bullets = [
                q.text
                for q in pieces
                if q.role_ref == p.text_hash and q.kind in ("bullet", "line")
            ]
            roles.append((_loose(p.text), bullets))

    # Every (job, résumé job) pair where the job's title AND company (each
    # that it has) are whole words of the résumé job's line; the closest
    # (fewest other words, dates aside) first. Each side is used once, so a
    # promotion at one company or two jobs with one title never share bullets.
    pairs: list[tuple[int, int, int]] = []
    for i, job in enumerate(work):
        names = [_loose(str(job.get(k) or "")) for k in ("title", "company")]
        names = [n for n in names if n]
        if not names:
            continue
        for j, (role, _) in enumerate(roles):
            padded = f" {role} "
            if all(f" {n} " in padded for n in names):
                named = {w for n in names for w in n.split()}
                extra = [w for w in role.split() if w not in named]
                pairs.append((sum(1 for w in extra if not _DATE_WORD.match(w)), i, j))
    found: dict[int, list[str]] = {}
    used: set[int] = set()
    for _, i, j in sorted(pairs):
        if i not in found and j not in used:
            found[i] = roles[j][1]
            used.add(j)

    out: list[str] = []
    for i in range(len(work)):
        lines: list[str] = []
        size = 0
        for b in found.get(i, []):
            line = f"• {_strip_md(b).strip()}"
            if size + len(line) + 1 > resume_reader.MAX_DESCRIPTION:
                break
            lines.append(line)
            size += len(line) + 1
        out.append("\n".join(lines))
    return out


# --------------------------------------------------------------------------- #
# Putting pieces back together
# --------------------------------------------------------------------------- #
def ordered(pieces: Iterable[PieceLike]) -> list[PieceLike]:
    """Pieces in résumé order: the header, then each section as it first
    appears; in a section, each entry followed by its own lines."""
    ps = sorted(pieces, key=lambda p: p.position)
    out: list[PieceLike] = [p for p in ps if p.kind == "header"]
    sections: dict[str, list[PieceLike]] = {}
    for p in ps:
        if p.kind != "header":
            sections.setdefault(p.section, []).append(p)
    for items in sections.values():
        entries = {p.text_hash for p in items if p.kind in ENTRIES}
        children: dict[str, list[PieceLike]] = {}
        for p in items:
            if p.role_ref in entries and p.kind not in ENTRIES:
                children.setdefault(p.role_ref, []).append(p)
        for p in items:
            if p.role_ref in entries and p.kind not in ENTRIES:
                continue
            out.append(p)
            out.extend(children.get(p.text_hash, []) if p.kind in ENTRIES else [])
    return out


def assemble(pieces: Iterable[PieceLike]) -> str:
    """Markdown in the résumé layout, from the pieces given (all of them: a
    caller leaves out what it doesn't want)."""
    lines: list[str] = []
    section: str | None = None
    for p in ordered(pieces):
        if p.kind == "header":
            lines.append(p.text)
            continue
        if p.section != section:
            section = p.section
            if lines:
                lines.append("")
            if section:
                lines.append(f"## {section}")
        elif p.kind in ENTRIES and p.role_ref is None and lines[-1:] != [""]:
            lines.append("")  # a little air before each job
        lines.append(f"{p.prefix}{p.text}")
    return "\n".join(lines).strip() + "\n" if lines else ""


def siblings(pieces: Sequence[PieceLike], piece: PieceLike) -> list[PieceLike]:
    """The pieces ``piece`` can swap places with: same section, same parent."""
    if piece.kind == "header":
        return [piece]
    in_section = [
        p for p in pieces if p.section == piece.section and p.kind != "header"
    ]
    entries = {p.text_hash for p in in_section if p.kind in ENTRIES}

    def parent(p: PieceLike) -> str | None:
        return p.role_ref if p.role_ref in entries and p.kind not in ENTRIES else None

    mine = parent(piece)
    return sorted(
        (p for p in in_section if parent(p) == mine), key=lambda p: p.position
    )


# --------------------------------------------------------------------------- #
# The database
# --------------------------------------------------------------------------- #
class NoMaster(ValueError):
    """No master résumé, or one with no text to read."""


@dataclass
class ImportResult:
    added: int = 0
    kept: int = 0
    removed: int = 0
    # Pieces the user edited or re-tagged whose line left the master: kept,
    # marked "not in your master anymore", for the user to remove.
    set_aside: int = 0


async def list_blocks(db: AsyncSession, user_id: uuid.UUID) -> list[ResumeBlock]:
    rows = await db.scalars(
        select(ResumeBlock)
        .where(ResumeBlock.user_id == user_id)
        .order_by(ResumeBlock.position)
    )
    return list(rows)


async def import_master(
    db: AsyncSession, user_id: uuid.UUID, resume: Resume | None = None
) -> ImportResult:
    """Read the master résumé into pieces.

    - A piece already there (same text as read) is kept with the user's
      edits, tags, on/off and place: the user's order is never undone.
    - A new line is added right after the piece before it in the master.
    - A piece whose line left the master is removed, unless the user edited
      or re-tagged it: then it is kept aside (``in_master`` false) until the
      user removes it.
    Two reads at once never store a piece twice (one row per user and
    ``text_hash``; the second insert is skipped)."""
    resume = resume or await master_profile.master_resume(db, user_id)
    if resume is None or not (resume.extracted_text or "").strip():
        raise NoMaster("Add your master résumé first (Settings › Résumés).")
    pieces = read_pieces(resume.extracted_text or "", resume.parsed_history)
    if not pieces:
        raise NoMaster("Couldn't find anything to read in your master résumé.")
    rows = await list_blocks(db, user_id)
    existing: dict[str, ResumeBlock] = {}
    gone: list[ResumeBlock] = []
    # Doubles can't be stored any more (unique index); should old ones exist,
    # the most recently changed copy is the one kept.
    for b in sorted(rows, key=lambda b: b.updated_at or b.created_at, reverse=True):
        if b.text_hash in existing:
            gone.append(b)
        else:
            existing[b.text_hash] = b
    result = ImportResult()

    # The user's order, with new lines slotted in after their master neighbour.
    order: list[ResumeBlock | dict] = [b for b in rows if not any(b is g for g in gone)]
    after: ResumeBlock | dict | None = None
    for p in pieces:
        row = existing.pop(p.text_hash, None)
        if row is not None:
            row.source_resume_id = resume.id
            row.kind, row.section, row.prefix = p.kind, p.section, p.prefix
            row.role_ref, row.locked, row.in_master = p.role_ref, p.locked, True
            if p.locked:
                row.text = p.text  # a fact is always the master's own words
            result.kept += 1
            after = row
            continue
        new = {
            "id": uuid.uuid4(),
            "user_id": user_id,
            "source_resume_id": resume.id,
            "kind": p.kind,
            "section": p.section,
            "prefix": p.prefix,
            "role_ref": p.role_ref,
            "text": p.text,
            "tags": p.tags,
            "locked": p.locked,
            "default_on": True,
            "edited": False,
            "in_master": True,
            "text_hash": p.text_hash,
        }
        at = next((i for i, x in enumerate(order) if x is after), -1)
        order.insert(at + 1, new)
        after = new
    for b in existing.values():  # left the master
        if b.edited:
            b.in_master = False
            result.set_aside += 1
        else:
            gone.append(b)
    order = [x for x in order if not any(x is g for g in gone)]
    for i, x in enumerate(order):
        if isinstance(x, dict):
            x["position"] = i
        elif x.position != i:
            x.position = i  # renumbered, same order
    added = [x for x in order if isinstance(x, dict)]
    if added:
        res = await db.execute(_insert_skipping_doubles(db, added))
        result.added = res.rowcount if res.rowcount and res.rowcount > 0 else 0
    if gone:
        await db.execute(
            delete(ResumeBlock).where(ResumeBlock.id.in_([b.id for b in gone]))
        )
        result.removed = len(gone)
    await db.flush()
    logger.info(
        "resume pieces read: added=%d kept=%d removed=%d set_aside=%d",
        result.added,
        result.kept,
        result.removed,
        result.set_aside,
    )
    return result


def _insert_skipping_doubles(db: AsyncSession, values: list[dict]):
    """INSERT … ON CONFLICT (user_id, text_hash) DO NOTHING."""
    if db.get_bind().dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    return (
        insert(ResumeBlock)
        .values(values)
        .on_conflict_do_nothing(index_elements=["user_id", "text_hash"])
    )


async def remove_set_aside(db: AsyncSession, block: ResumeBlock) -> None:
    """Remove a piece that is no longer in the master (the user said so)."""
    if block.in_master:
        raise ValueError(
            "This piece is in your master résumé. Turn it off instead, or "
            "change your master résumé."
        )
    await db.delete(block)


def clean_tags(tags: Iterable[str]) -> list[str]:
    """Tags as the user typed them: trimmed, one of each (any case), short."""
    out: list[str] = []
    seen: set[str] = set()
    for tag in tags:
        t = " ".join(str(tag).split())
        if not t:
            continue
        if len(t) > MAX_TAG_LEN:
            raise ValueError(f"A skill can be at most {MAX_TAG_LEN} characters.")
        if t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    if len(out) > MAX_TAGS:
        raise ValueError(f"A piece can have at most {MAX_TAGS} skills.")
    return out


def check_text(block: ResumeBlock, text: str) -> str:
    """The new text for an unlocked piece, or ValueError in plain words."""
    if block.locked or block.kind == "header":
        raise ValueError(
            "This is a fact from your résumé (a name, job, date, school or work "
            "permit line). Change it in your master résumé instead."
        )
    t = " ".join(text.split())
    if not t:
        raise ValueError("A piece can't be empty. Turn it off instead.")
    if len(t) > MAX_PIECE_TEXT:
        raise ValueError(f"A piece can be at most {MAX_PIECE_TEXT} characters.")
    return t


def move(blocks: Sequence[ResumeBlock], block: ResumeBlock, direction: str) -> bool:
    """Swap the piece with the one above or below it; False at the end."""
    group = siblings(blocks, block)
    i = next(i for i, p in enumerate(group) if p is block)
    j = i - 1 if direction == "up" else i + 1
    if not 0 <= j < len(group) or block.kind == "header":
        return False
    other = group[j]
    block.position, other.position = other.position, block.position
    return True
