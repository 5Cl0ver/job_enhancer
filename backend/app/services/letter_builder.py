"""A cover letter from the user's own stories (spec 047 C). No AI.

The user keeps short pieces in their own words (``letter_blocks``):

- **hooks**: an opening line or two about why this kind of role;
- **stories**: one thing they did, tagged with the skills it shows;
- **closes**: the last line before the sign-off.

``build`` puts one letter together for a posting:

    greeting  ("Hi Dana," when the user typed a name, else "Hello <company>
               team,"; none when the company isn't known)
    hook      (the one showing the most of the posting's skills)
    story     (the same)
    close     (the same; the first one on a tie)
    sign-off  ("Best," and the name from the profile)

The user can swap each part for another of their own, or leave a part out.
``{company}`` and ``{title}`` in a piece (also written ``(company)`` or
``[company]``) are filled with the job's company and title; nothing else is
ever written for them. The letter is checked with the
same rules as Claude's letters (``cover_letters.letter_problems``) plus a
citizenship / visa / sponsorship line check, and every problem is shown as a
friendly warning: the user decides.

Pure except the small DB helpers at the bottom.
"""

import re
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.letter_block import KINDS, LetterBlock
from app.services import cover_letters, match
from app.services.resume_blocks import clean_tags

MAX_BLOCKS = 60
MAX_TEXT = 1500
MAX_TITLE = 80
AUTO_TAGS = 12
MAX_HELLO = 60
#: "Leave this part out", as the choice for a part.
NONE = "none"
SIGN_OFF = "Best,"

#: {company}, (company) or [company]; the same for title ("job title" and
#: "company name" too). The brackets must pair up.
_TOKEN = re.compile(
    r"\{\s*(company|title)(?:\s+name)?\s*\}|\(\s*(company|title)(?:\s+name)?\s*\)"
    r"|\[\s*(company|title)(?:\s+name)?\s*\]"
    r"|\{\s*job\s+(title)\s*\}|\(\s*job\s+(title)\s*\)|\[\s*job\s+(title)\s*\]",
    re.I,
)
_LEFTOVER = re.compile(r"\{[^{}\n]{1,40}\}|\[[^\]\n]{2,40}\]")
_WORK_AUTH = re.compile(
    r"\b(citizen(ship)?|green\s*card|visas?|h-?1b|sponsor(ship|ed|ing)?"
    r"|work\s+(authori[sz]ation|permit)|authori[sz]ed\s+to\s+work"
    r"|permanent\s+resident|right\s+to\s+work)\b",
    re.I,
)
_WORD = re.compile(r"[a-z][a-z0-9+#]*")
_NAME = re.compile(r"^[^\W\d_][\w .'-]*$", re.U)

#: The letter rules, said to the user (not to Claude), by code.
WARNINGS = {
    "short": "It's quite short. Add a story, or a longer hook.",
    "long": "It's over about 250 words. A shorter story keeps it easy to read.",
    "markup": "A line starts with # or >. Plain sentences read best.",
    "stiff_start": (
        "It opens with a stiff greeting (“Dear…”, “Hi team”). Start with a line "
        "about the role, or type the hiring manager's name."
    ),
    "stiff_phrase": (
        "“I am writing to express…” sounds stiff. Say something specific instead."
    ),
    "placeholder": "There's a placeholder left in it. Fill it in or take it out.",
    "work_auth": (
        "It mentions citizenship, a visa or sponsorship. Most letters leave "
        "that to the application form."
    ),
    "no_name": "Add your name to your profile so the letter is signed.",
}


class BlockLike(Protocol):
    id: uuid.UUID
    kind: str
    title: str
    text: str
    tags: list
    position: int


@dataclass
class Option:
    """One of the user's pieces, as a choice for its part."""

    id: str
    title: str
    text: str
    tags: list[str]
    #: The posting's skills it shows, as the posting writes them.
    shows: list[str]
    score: int


@dataclass
class Letter:
    text: str
    words: int
    greeting: str
    signature: str
    #: The piece used for each part (its id), or None when left out / none.
    parts: dict[str, str | None]
    #: Every piece of each kind, best for this posting first.
    options: dict[str, list[Option]]
    #: Friendly warnings: (code, words).
    warnings: list[tuple[str, str]] = field(default_factory=list)

    @property
    def empty(self) -> bool:
        return self.parts.get("hook") is None and self.parts.get("story") is None


# --------------------------------------------------------------------------- #
# Pieces
# --------------------------------------------------------------------------- #
def tags_for(text: str) -> list[str]:
    """The skills a piece shows, in match.py's words."""
    return match.extract_keywords(text or "")[:AUTO_TAGS]


def check_kind(kind: str) -> str:
    if kind not in KINDS:
        raise ValueError("A piece is a hook, a story or a close.")
    return kind


def check_text(text: str) -> str:
    t = "\n".join(" ".join(ln.split()) for ln in (text or "").splitlines()).strip()
    t = re.sub(r"\n{3,}", "\n\n", t)
    if not t:
        raise ValueError("Write a few words first.")
    if len(t) > MAX_TEXT:
        raise ValueError(f"A piece can be at most {MAX_TEXT} characters.")
    return t


def check_title(title: str) -> str:
    t = " ".join((title or "").split())
    if len(t) > MAX_TITLE:
        raise ValueError(f"A name can be at most {MAX_TITLE} characters.")
    return t


def check_tags(tags: Iterable[str]) -> list[str]:
    return clean_tags(tags)


def ordered(blocks: Iterable[BlockLike]) -> list[BlockLike]:
    return sorted(blocks, key=lambda b: (KINDS.index(b.kind), b.position, str(b.id)))


# --------------------------------------------------------------------------- #
# Building
# --------------------------------------------------------------------------- #
def fill(text: str, company: str, title: str) -> str:
    """``{company}`` / ``{title}`` filled with the job's; left as they are
    when the job doesn't say (and then flagged as a placeholder)."""

    def sub(m: re.Match) -> str:
        which = next(g for g in m.groups() if g).lower()
        value = company if which == "company" else title
        # One line, single spaces: a job's title or company never brings
        # its own line breaks into the letter.
        return " ".join((value or "").split()) or m.group(0)

    return _TOKEN.sub(sub, text)


def greeting(company: str, hello_name: str = "") -> str:
    name = " ".join((hello_name or "").split())
    if name:
        return f"Hi {name},"
    company = " ".join((company or "").split())
    return f"Hello {company} team," if company else ""


def check_hello(name: str) -> str:
    n = " ".join((name or "").split())
    if n and (len(n) > MAX_HELLO or not _NAME.match(n)):
        raise ValueError("Type just the person's name, like “Dana”.")
    return n


def _shows(b: BlockLike, keywords: Sequence[str], posting: str) -> list[str]:
    tags = {str(t).lower() for t in (b.tags or [])}
    hits = [k for k in keywords if k in tags or match.mentions(b.text, k)]
    return [match.written_as(posting, k) or k for k in hits]


def rank(
    blocks: Iterable[BlockLike], posting: str, title: str = ""
) -> dict[str, list[Option]]:
    """Every piece of each kind, best for the posting first: the most of its
    skills shown, then words of the job title, then the user's own order."""
    keywords = match.extract_keywords(posting or "")
    words = {w for w in _WORD.findall((title or "").lower()) if len(w) >= 4}
    out: dict[str, list[Option]] = {k: [] for k in KINDS}
    scored: dict[str, list[tuple[int, int, Option]]] = {k: [] for k in KINDS}
    for b in ordered(blocks):
        shows = _shows(b, keywords, posting or "")
        overlap = len(words & set(_WORD.findall(b.text.lower())))
        score = 10 * len(shows) + 3 * overlap
        opt = Option(
            id=str(b.id),
            title=b.title,
            text=b.text,
            tags=list(b.tags or []),
            shows=shows,
            score=score,
        )
        scored[b.kind].append((-score, len(scored[b.kind]), opt))
    for kind, rows in scored.items():
        out[kind] = [o for _, _, o in sorted(rows, key=lambda r: (r[0], r[1]))]
    return out


def _warnings(text: str, signer: str) -> list[tuple[str, str]]:
    codes = cover_letters.letter_problems(text)
    if "placeholder" not in codes and (_LEFTOVER.search(text) or _TOKEN.search(text)):
        codes.append("placeholder")
    if _WORK_AUTH.search(text):
        codes.append("work_auth")
    if not signer:
        codes.append("no_name")
    return [(c, WARNINGS[c]) for c in codes]


def build(
    blocks: Iterable[BlockLike],
    posting: str,
    *,
    company: str = "",
    title: str = "",
    signer: str = "",
    hello_name: str = "",
    chosen: dict[str, str | None] | None = None,
) -> Letter:
    """One letter for the posting from the user's pieces. ``chosen`` maps a
    part ("hook", "story", "close") to a piece id, or ``NONE`` to leave it
    out; a part not chosen (or a piece that isn't there) gets the best one."""
    chosen = chosen or {}
    options = rank(blocks, posting, title)
    parts: dict[str, str | None] = {}
    body: list[str] = []
    for kind in KINDS:
        want = chosen.get(kind)
        opts = options[kind]
        pick = None
        if want != NONE:
            pick = next((o for o in opts if o.id == want), None) or (
                opts[0] if opts else None
            )
        parts[kind] = pick.id if pick else None
        if pick:
            body.append(fill(pick.text, company, title))
    hello = greeting(company, hello_name)
    name = " ".join((signer or "").split())
    signature = f"{SIGN_OFF}\n{name}" if name else SIGN_OFF
    paragraphs = [p for p in [hello, *body] if p]
    # A close alone isn't a letter.
    some = parts["hook"] is not None or parts["story"] is not None
    text = "\n\n".join([*paragraphs, signature]) if some else ""
    return Letter(
        text=text,
        words=len(text.split()),
        greeting=hello,
        signature=signature,
        parts=parts,
        options=options,
        warnings=_warnings(text, name) if text else [],
    )


# --------------------------------------------------------------------------- #
# Database
# --------------------------------------------------------------------------- #
async def list_blocks(db: AsyncSession, user_id: uuid.UUID) -> list[LetterBlock]:
    rows = await db.scalars(select(LetterBlock).where(LetterBlock.user_id == user_id))
    return ordered(rows)


async def own_block(
    db: AsyncSession, user_id: uuid.UUID, block_id: uuid.UUID
) -> LetterBlock | None:
    return await db.scalar(
        select(LetterBlock).where(
            LetterBlock.id == block_id, LetterBlock.user_id == user_id
        )
    )


async def add(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    kind: str,
    text: str,
    title: str = "",
    tags: Iterable[str] | None = None,
) -> LetterBlock:
    kind, text, title = check_kind(kind), check_text(text), check_title(title)
    clean = check_tags(tags) if tags is not None else tags_for(text)
    blocks = await list_blocks(db, user_id)
    if len(blocks) >= MAX_BLOCKS:
        raise ValueError(f"You can keep up to {MAX_BLOCKS} pieces.")
    last = max((b.position for b in blocks if b.kind == kind), default=-1)
    block = LetterBlock(
        user_id=user_id,
        kind=kind,
        title=title,
        text=text,
        tags=clean,
        position=last + 1,
    )
    db.add(block)
    await db.flush()
    return block


def move(blocks: Sequence[LetterBlock], block: LetterBlock, direction: str) -> bool:
    """Swap the piece with the one above or below it of its kind."""
    same = [b for b in ordered(blocks) if b.kind == block.kind]
    for i, b in enumerate(same):  # positions 0..n-1 first: old rows may tie
        b.position = i
    i = same.index(block)
    j = i - 1 if direction == "up" else i + 1
    if not 0 <= j < len(same):
        return False
    other = same[j]
    block.position, other.position = other.position, block.position
    return True
