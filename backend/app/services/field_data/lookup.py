"""A job title → the work it is, without AI (spec 049 PR B, research R7).

- ``normalize``: lowercase, accents off, level words ("Senior", "II"),
  shift and work-mode tags ("Night Shift", "Remote", "PRN") and brackets
  gone. The data files' titles were normalized the same way when built.
- ``match``: exact title → its occupations; else rapidfuzz token-sort ≥ 88
  among titles sharing the title's rarest words; else the head noun (the
  last word: "nurse", "welder") among titles that share another word with
  it. A title with only a role noun ("Specialist") matches nothing.
- ``level_hint``: the level word the title names (``scout_rules.levels``) and
  the occupation's Job Zone (1 little preparation … 5 extensive).
- ``skills_for``: the words postings for those occupations name, from O*NET
  (software, knowledge, hard skills) and our own ``field_terms.json``.

The data loads once, on first use. Pure: strings in, tuples out.
"""

from __future__ import annotations

import gzip
import json
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from functools import cache, lru_cache
from pathlib import Path

from rapidfuzz import fuzz, process

from app.services.scout_rules import levels
from app.services.scout_rules.text import fold
from app.services.scout_rules.titles import ROLE_WORDS

DATA_DIR = Path(__file__).parent
TITLES_FILE = "titles.json.gz"
OCCUPATIONS_FILE = "occupations.json.gz"
TERMS_FILE = "field_terms.json"

# A fuzzy title match at least this alike (rapidfuzz token-sort ratio).
FUZZY = 88
# At most this many occupations for one title.
MAX_CODES = 3
# Fuzzy candidates looked through for one title, at most.
_MAX_CANDIDATES = 4000

# Level words: how senior, not what the work is.
_LEVEL = frozenset(
    {
        *("senior", "sr", "junior", "jr", "lead", "principal", "entry", "level"),
        *("mid", "intern", "internship", "trainee", "staff"),
        *("i", "ii", "iii", "iv", "v", "vi"),
    }
)
# Tags that say when or how, not what.
_TAGS = frozenset(
    {
        *("remote", "hybrid", "onsite", "on", "site", "contract", "temporary"),
        *("temp", "full", "part", "time", "fulltime", "parttime", "prn", "per"),
        *("diem", "seasonal", "weekend", "weekends", "nights", "overnight"),
        *("days", "evenings", "new", "grad", "graduate", "urgent", "hiring"),
        *("immediate", "start", "now"),
    }
)
_SHIFT = re.compile(
    r"\b(?:(?:night|day|evening|overnight|weekend|swing|graveyard|1st|2nd|3rd|"
    r"first|second|third)\s+)?shifts?\b"
)
# "3rd Grade", "Class A", "Level 2", "Tier II": a grade, licence class or
# step, not the work.
_SCALE = re.compile(r"\b(?:grades?|class|level|tier|band)(?:\s+(?:[a-z]|\d+))?\b")
_BRACKETS = re.compile(r"\([^)]*\)|\[[^\]]*\]")
# Where a posting's title adds a place, a team or a shift: "Nurse - ICU".
_SEGMENTS = re.compile(r"\s+[-–—|/:]\s+|\s*[,|•·]\s*")
_DIGITS = re.compile(r"^\d+(?:st|nd|rd|th)?$")


@dataclass(frozen=True)
class Occupation:
    code: str
    title: str
    zone: int | None
    related: tuple[str, ...]
    samples: tuple[str, ...]
    skills: tuple[str, ...]


@dataclass(frozen=True)
class TitleMatch:
    """``how``: "exact", "fuzzy", "head" or "none"."""

    codes: tuple[str, ...]
    how: str


@dataclass(frozen=True)
class LevelHint:
    """``tier``: the level word's tier (entry … manager) or None; ``zone``:
    the occupation's Job Zone (1–5) or None."""

    tier: str | None
    zone: int | None


def normalize(title: str | None) -> str:
    """A title as the data files key it: "Sr. Registered Nurse (RN) - Night
    Shift" → "registered nurse"."""
    raw = _BRACKETS.sub(" ", title or "")
    text = _SCALE.sub(" ", _SHIFT.sub(" ", fold(raw)))
    words = [
        w
        for w in text.split()
        if w not in _LEVEL and w not in _TAGS and not _DIGITS.match(w)
    ]
    return " ".join(words)


def singular(text: str) -> str:
    """The last word without a plain plural "s" ("registered nurses")."""
    head, _, last = text.rpartition(" ")
    if len(last) > 3 and last.endswith("s") and not last.endswith("ss"):
        last = last[:-1]
    return f"{head} {last}".strip()


def _read(name: str) -> dict:
    path = DATA_DIR / name
    if name.endswith(".gz"):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def _titles() -> dict[str, tuple[str, ...]]:
    return {k: tuple(v) for k, v in _read(TITLES_FILE)["titles"].items()}


@cache
def _index() -> dict[str, tuple[str, ...]]:
    """Each word → the titles that name it."""
    out: dict[str, list[str]] = {}
    for key in _titles():
        for w in set(key.split()):
            out.setdefault(w, []).append(key)
    return {w: tuple(keys) for w, keys in out.items()}


@cache
def _heads() -> dict[str, tuple[str, ...]]:
    """Each last word → the titles that end with it."""
    out: dict[str, list[str]] = {}
    for key in _titles():
        out.setdefault(key.rsplit(" ", 1)[-1], []).append(key)
    return {w: tuple(keys) for w, keys in out.items()}


@cache
def _occupations() -> dict[str, Occupation]:
    out: dict[str, Occupation] = {}
    for code, o in _read(OCCUPATIONS_FILE)["occupations"].items():
        out[code] = Occupation(
            code=code,
            title=o["title"],
            zone=o.get("zone"),
            related=tuple(o.get("related") or ()),
            samples=tuple(o.get("samples") or ()),
            skills=tuple(o.get("skills") or ()),
        )
    return out


@cache
def _terms() -> tuple[tuple[str, tuple[str, ...]], ...]:
    """Our own posting words per SOC code prefix, longest prefix first."""
    data = _read(TERMS_FILE)["fields"]
    pairs = [
        (prefix, tuple(fold_term(t) for t in field["terms"]))
        for field in data.values()
        for prefix in field["codes"]
    ]
    return tuple(sorted(pairs, key=lambda p: -len(p[0])))


def fold_term(term: str) -> str:
    """A skill word as matched: lowercase, spaces tidied ("Class A CDL")."""
    return " ".join(term.lower().split())


@cache
def release() -> str:
    return str(_read(OCCUPATIONS_FILE).get("release") or "")


def occupation(code: str) -> Occupation | None:
    return _occupations().get(code)


def _exact(key: str) -> tuple[str, ...]:
    titles = _titles()
    return titles.get(key) or titles.get(singular(key)) or ()


def _fuzzy(key: str) -> tuple[str, ...]:
    words = [w for w in key.split() if w not in ROLE_WORDS] or key.split()
    index = _index()
    # The rarest words first: they say most about the work.
    ranked = sorted((w for w in set(words) if w in index), key=lambda w: len(index[w]))
    candidates: list[str] = []
    seen: set[str] = set()
    for w in ranked[:2]:
        for k in index[w]:
            if k not in seen:
                seen.add(k)
                candidates.append(k)
        if len(candidates) >= _MAX_CANDIDATES:
            break
    if not candidates:
        return ()
    found = process.extract(
        key,
        candidates[:_MAX_CANDIDATES],
        scorer=fuzz.token_sort_ratio,
        score_cutoff=FUZZY,
        limit=MAX_CODES,
    )
    return _codes(_titles()[k] for k, _, _ in found)


def _head(key: str) -> tuple[str, ...]:
    words = key.split()
    if not words:
        return ()
    head = words[-1]
    others = set(words[:-1]) - ROLE_WORDS
    keys = _heads().get(head, ())
    if others:
        keys = tuple(k for k in keys if others & set(k.split()[:-1])) or (
            () if head in ROLE_WORDS else keys
        )
    elif head in ROLE_WORDS:
        return ()  # "Specialist" alone names no work
    counts = Counter(c for k in keys for c in _titles()[k][:1])
    return tuple(c for c, _ in counts.most_common(MAX_CODES))


def _codes(groups: Iterable[Iterable[str]]) -> tuple[str, ...]:
    out: list[str] = []
    for group in groups:
        for c in group:
            if c not in out:
                out.append(c)
    return tuple(out[:MAX_CODES])


def _segments(title: str) -> list[str]:
    """The whole title, then its first part ("Registered Nurse - ICU")."""
    raw = _BRACKETS.sub(" ", title or "")
    parts = [p for p in _SEGMENTS.split(raw) if p.strip()]
    keys = [normalize(title)] + [normalize(p) for p in parts[:2]]
    out: list[str] = []
    for k in keys:
        if k and k not in out:
            out.append(k)
    return out


# Bounded: posting titles never repeat forever.
@lru_cache(maxsize=4096)
def match(title: str) -> TitleMatch:
    """The occupations a job title names, best first."""
    # A title of role nouns only ("Specialist", "Team Lead") names no work.
    keys = [k for k in _segments(title) if set(k.split()) - ROLE_WORDS]
    for key in keys:
        if codes := _exact(key):
            return TitleMatch(codes[:MAX_CODES], "exact")
    for key in keys:
        if codes := _fuzzy(key):
            return TitleMatch(codes, "fuzzy")
    for key in keys:
        if codes := _head(key):
            return TitleMatch(codes, "head")
    return TitleMatch((), "none")


def occupations(title: str) -> tuple[str, ...]:
    return match(title).codes


def zone_of(codes: Iterable[str]) -> int | None:
    for c in codes:
        o = occupation(c)
        if o is not None and o.zone:
            return o.zone
    return None


def level_hint(title: str) -> LevelHint:
    read = levels.read_level(title)
    return LevelHint(read.tier, zone_of(occupations(title)))


def terms_for(code: str) -> tuple[str, ...]:
    """Our own posting words for the code's field (every matching prefix)."""
    out: list[str] = []
    for prefix, terms in _terms():
        if code.startswith(prefix):
            out.extend(t for t in terms if t not in out)
    return tuple(out)


@lru_cache(maxsize=2048)
def _skills_for(codes: tuple[str, ...]) -> tuple[str, ...]:
    out: list[str] = []
    seen: set[str] = set()
    for code in codes:
        o = occupation(code)
        for t in (*terms_for(code), *(o.skills if o else ())):
            if t and t not in seen:
                seen.add(t)
                out.append(t)
    return tuple(out)


def skills_for(codes: Iterable[str]) -> tuple[str, ...]:
    """The skill words postings for these occupations name (lowercase)."""
    return _skills_for(tuple(codes))


@cache
def _by_group() -> dict[str, tuple[str, ...]]:
    out: dict[str, list[str]] = {}
    for code in _occupations():
        out.setdefault(code[:6], []).append(code)
    return {g: tuple(cs) for g, cs in out.items()}


def candidates(title: str) -> tuple[str, ...]:
    """The title's occupations, then the others in their small groups
    ("Teaching Assistants, Postsecondary" brings the school ones)."""
    codes = occupations(title)
    more = [c for code in codes for c in _by_group().get(code[:6], ())]
    return tuple(dict.fromkeys((*codes, *more)))


def pick(codes: Sequence[str], skills: Iterable[str]) -> str | None:
    """Of a title's candidate occupations, the one whose words name most of
    the user's skills ("Teaching Assistant": the school one for a résumé
    naming IEPs, not the university one); the first on a tie."""
    if not codes:
        return None
    mine = {s.lower() for s in skills}
    return max(
        enumerate(codes),
        key=lambda ic: (len(mine & set(skills_for([ic[1]]))), -ic[0]),
    )[1]


def head(title: str) -> str:
    """A title's head noun, singular ("Critical Care Nurse Practitioner" →
    "practitioner")."""
    key = singular(normalize(title))
    return key.rsplit(" ", 1)[-1] if key else ""


def names_work(words: str, noun: str) -> bool:
    """Is ``noun`` one of the words of ``words`` (singular or plural)?"""
    return bool(noun) and noun in {singular(w) for w in normalize(words).split()}


@cache
def all_terms() -> tuple[str, ...]:
    """Every hand-written field word, for a résumé with no known titles."""
    out: list[str] = []
    for _, terms in _terms():
        out.extend(t for t in terms if t not in out)
    return tuple(out)
