"""Do two job titles name the same work? (0.55.1 fix, spec 049 FR-003)

A plain word-overlap ratio calls "FinOps Specialist" and "HR Specialist"
close to "IT Support Specialist": they share "specialist". Here a title is
read as its **field words** — what the work is about ("IT support", "nurse",
"forklift") — with the **role nouns** (specialist, analyst, technician,
manager…), level words and fillers set aside. Two titles are close only when
their field words overlap; a shared role noun adds a little, never decides.

A few phrases name the same field ("help desk", "service desk", "desktop
support", "IT support"); they're read as one field word first, so "Help Desk
Analyst" is close to "IT Support Specialist" while "Customer Support
Specialist" is not. Words that differ only a little ("nurse"/"nurses",
"vendeur"/"vendeuse") count as the same word.

Pure: strings in, a number in 0–1 out.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from functools import cache

from rapidfuzz import fuzz

from app.services.scout_rules.text import fold

# A title at least this alike to one of the user's is close (kept by the
# title filter, earns some title score).
CLOSE = 0.5

# Role nouns and level words: they say how, not what. Never a match alone.
_ROLE = (
    "specialist associate analyst coordinator manager engineer technician tech "
    "assistant representative rep administrator admin consultant officer agent "
    "professional executive advisor adviser expert generalist worker operator "
    "clerk partner member"
)
ROLE_WORDS = frozenset(
    [w for word in _ROLE.split() for w in (word, f"{word}s")]
    + [
        *("team", "staff", "lead", "leader", "senior", "sr", "junior", "jr"),
        *("principal", "chief", "head", "director", "supervisor", "intern"),
        *("internship", "trainee", "apprentice", "entry", "level", "mid"),
    ]
)
# Words that say nothing about the work.
FILLERS = frozenset(
    [
        *("the", "of", "and", "for", "to", "a", "an", "in", "at", "with", "or"),
        *("on", "by", "new", "grad", "grads", "graduate", "graduates"),
        *("college", "university", "remote", "hybrid", "onsite", "contract"),
        *("temporary", "temp", "full", "part", "time", "fulltime", "parttime"),
        # (m/w/d), H/F, German, French and Spanish small words
        *("m", "w", "d", "f", "x", "h", "fur", "und", "de", "la", "le", "des"),
        *("du", "en", "y", "e"),
        *("i", "ii", "iii", "iv", "v", "hq", "us", "usa"),
        # grades, classes and shifts ("3rd Grade", "Class A", "2nd Shift")
        *("grade", "grades", "class", "shift"),
    ]
)
# "3rd", "1st", "2nd": a grade or shift, not the work.
_ORDINAL = re.compile(r"^\d+(st|nd|rd|th)$")
# Words for a grade, class or shift; a letter after them goes too.
_SCALE_WORDS = frozenset(("grade", "grades", "class", "shift", "level", "tier"))
# Phrases that name one field, read as one word (longest first).
_PHRASES: dict[str, tuple[str, ...]] = {
    "itsupport": (
        "it support",
        "it help desk",
        "it helpdesk",
        "it service desk",
        "help desk",
        "helpdesk",
        "service desk",
        "servicedesk",
        "desktop support",
        "deskside support",
        "desktop",
        "deskside",
        "technical support",
        "tech support",
        "end user support",
        "computer support",
        "pc support",
    ),
    # IT work next to support (spec 082): linked to it, not the same.
    "sysadmin": (
        "systems administrator",
        "system administrator",
        "systems admin",
        "system admin",
        "sys admin",
    ),
    "computertech": ("computer technician", "computer tech", "pc technician"),
    "networktech": ("network technician", "network tech"),
    "noc": ("noc technician", "noc tech", "network operations center"),
    "fieldtech": ("field service technician", "field technician", "field service"),
    "opstech": ("operations technician", "it operations"),
    "it": ("information technology",),
    "frontend": ("front end",),
    "backend": ("back end",),
    "fullstack": ("full stack",),
    "devops": ("dev ops",),
    "qa": ("quality assurance",),
    "ux": ("user experience",),
    "hr": ("human resources",),
    "rn": ("registered nurse",),
}
# Field words that are partly the same work.
_RELATED: dict[frozenset[str], float] = {
    frozenset(("it", "itsupport")): 0.5,
    frozenset(("support", "itsupport")): 0.5,
    **{
        frozenset((near, "itsupport")): 0.5
        for near in ("sysadmin", "computertech", "networktech", "noc", "fieldtech")
    },
    frozenset(("opstech", "itsupport")): 0.5,
    frozenset(("rn", "nurse")): 0.8,
    frozenset(("software", "developer")): 0.6,
}
# Field words this alike (rapidfuzz ratio, both 5+ letters) are one word.
_ALIKE = 80
_ROLE_BONUS = 0.1


def phrases_of(token: str) -> tuple[str, ...]:
    """The phrases read as one field word ("rn" → "registered nurse")."""
    return _PHRASES.get(token, ())


@cache
def _phrase_list() -> tuple[tuple[str, str], ...]:
    pairs = [(p, token) for token, ps in _PHRASES.items() for p in ps]
    return tuple(sorted(pairs, key=lambda pt: -len(pt[0].split())))


@cache
def read(title: str) -> tuple[frozenset[str], frozenset[str]]:
    """(field words, role words) of a title."""
    text = f" {fold(title)} "
    for phrase, token in _phrase_list():
        text = text.replace(f" {phrase} ", f" {token} ")
    field: set[str] = set()
    role: set[str] = set()
    words = text.split()
    for i, w in enumerate(words):
        if w.isdigit() or w in FILLERS or _ORDINAL.match(w):
            continue
        # "Class A" (a licence class), "Grade 3": not the work.
        if len(w) == 1 and i and words[i - 1] in _SCALE_WORDS:
            continue
        (role if w in ROLE_WORDS else field).add(w)
    return frozenset(field), frozenset(role)


def _credit(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if (r := _RELATED.get(frozenset((a, b)))) is not None:
        return r
    if len(a) >= 5 and len(b) >= 5 and fuzz.ratio(a, b) >= _ALIKE:
        return 0.9
    return 0.0


def similarity(title: str, name: str) -> float:
    """How alike a posting's title is to one of the user's titles, 0–1.

    0 when their field words don't overlap. When ``name`` has no field words
    ("Manager"), the whole titles are compared."""
    want, want_role = read(name)
    got, got_role = read(title)
    if not want:
        return fuzz.token_set_ratio(fold(title), fold(name)) / 100
    if not got:
        return 0.0
    cover = sum(max(_credit(w, g) for g in got) for w in want) / len(want)
    pure = sum(max(_credit(g, w) for w in want) for g in got) / len(got)
    if cover == 0:
        return 0.0
    sim = 0.6 * cover + 0.4 * pure
    if sim >= CLOSE and want_role & got_role:
        sim += _ROLE_BONUS
    return min(1.0, sim)


def best(
    title: str, titles: Iterable[str], related: Iterable[str] = (), factor=1.0
) -> tuple[float, str]:
    """The best similarity to the user's titles (related ones times
    ``factor``) and the name it came from."""
    top, top_name = 0.0, ""
    for names, f in ((titles, 1.0), (related, factor)):
        for name in names:
            if not fold(name):
                continue
            s = similarity(title, name) * f
            if s > top:
                top, top_name = s, name
    return top, top_name


def overlaps(title: str, names: Iterable[str]) -> bool:
    """Does the title share any field word with one of ``names``? The title
    filter for sources that list every job a company has."""
    key = f" {fold(title)} "
    for name in names:
        n = fold(name)
        if n and (f" {n} " in key or similarity(title, name) > 0):
            return True
    return False


def close(title: str, names: Iterable[str]) -> bool:
    """Is the title close to any of ``names`` (titles and related alike)?"""
    key = f" {fold(title)} "
    for name in names:
        n = fold(name)
        if n and (f" {n} " in key or similarity(title, name) >= CLOSE):
            return True
    return False
