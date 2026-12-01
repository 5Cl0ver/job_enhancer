"""How senior a job title reads, in any field and several languages
(spec 046, research R3).

The words live in ``levels.json`` (data, not code). A title's tier is the
highest one its words name: entry, mid, senior, supervisor or manager. A
title with no level word has no tier, and a title with no tier is never too
senior: keep when in doubt.

Order of reading:
1. the résumé type's own "fine" words are taken out, its "too senior" words
   decide at once;
2. trainees for a role ("Manager in Training") and assistants to a boss
   ("Director's Assistant", "Assistant to the Principal") are entry;
   "Assistant <word> Manager / Head …" is mid;
3. phrases and multi-word entries ("Staff Nurse", "Senior Living", "Team
   Lead", "Lead Abatement") are read before the single words inside them;
4. single words, German compound endings ("Bauleiter"), "Staff" before an
   engineering word, a bare "Lead" only next to a professional word ("Lead
   Engineer", not "Lead Cashier"), named scales ("Band 7", "GS-12", "Tier
   3", "L2");
5. a number at the end of the title ("Technician II", "Engineer 3");
6. only when the title says nothing: the level the source gives.

Supervisor counts as senior when compared with the résumé type's levels: an
Entry–Mid type drops "Shift Supervisor", a Senior type keeps it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache

from app.services.scout_rules.text import fold, padded, table

TIERS = ("entry", "mid", "senior", "supervisor", "manager")
# How far up each tier is, against the résumé type's levels.
RANK = {"entry": 0, "mid": 1, "senior": 2, "supervisor": 2, "manager": 3}
LEVEL_RANK = {"entry": 0, "mid": 1, "senior": 2}

_SCALE = re.compile(r"(?<= )(level|tier|band|gs|l) ?(\d{1,2})(?= )")
_SCALE_NAMES = {
    "level": "Level ",
    "tier": "Tier ",
    "band": "Band ",
    "gs": "GS-",
    "l": "L",
}
_CORE_CUT = re.compile(r"\s[-–—|/:]\s|[(,\[]")
_END_NUMBER = re.compile(r"(?:^|\s)([A-Za-z][\w.&'-]{2,})\s+(IV|V|I{1,3}|[1-5])\s*$")
# "Class 2 Driver", "Grade 3 Teacher": a number after these isn't a level.
_NOT_BEFORE_NUMBER = frozenset(
    [
        "class",
        "grade",
        "grades",
        "year",
        "years",
        "type",
        "category",
        "phase",
        "section",
        "unit",
        "ward",
        "room",
        "floor",
        "route",
        "zone",
        "area",
        "district",
        "stage",
        "step",
        "part",
        "key",
        "band",
        "level",
        "tier",
        "gs",
        "l",
    ]
)


@dataclass(frozen=True)
class LevelRead:
    """A title's level: the tier and the words that set it. ``by_type`` is
    True when one of the résumé type's own "too senior" words matched."""

    tier: str | None = None
    word: str | None = None
    by_type: bool = False


@cache
def _tables() -> tuple:
    data = table("levels.json")
    multi: dict[str, str | None] = {}
    single: dict[str, str] = {}
    suffixes: list[tuple[str, str]] = []
    not_suffixes: set[str] = set()
    staff_before: set[str] = set()

    def add(word: str, tier: str | None) -> None:
        key = fold(word)
        if not key:
            return
        if " " in key:
            multi.setdefault(key, tier)
        elif tier is not None:
            # Two languages giving one word two tiers: the lower one wins.
            old = single.get(key)
            single[key] = tier if old is None or RANK[tier] < RANK[old] else old

    for lang in data["languages"].values():
        for phrase, tier in (lang.get("phrases") or {}).items():
            # A phrase wins over a word of the same spelling.
            multi[fold(phrase)] = tier
        for tier, words in lang["words"].items():
            for word in words:
                add(word, tier)
        for tier, words in (lang.get("suffixes") or {}).items():
            suffixes.extend((fold(w), tier) for w in words)
        not_suffixes.update(fold(w) for w in lang.get("not_suffixes") or ())
        staff_before.update(fold(w) for w in lang.get("staff_before") or ())
    # A phrase that is also a plain word (e.g. a one-word "phrase") stays single.
    ordered = sorted(multi.items(), key=lambda kv: -len(kv[0].split()))
    suffixes.sort(key=lambda s: -len(s[0]))
    scales = {
        name: [tuple(r) for r in ranges]
        for name, ranges in data["scales"].items()
        if not name.startswith("_")
    }
    numbered = data["numbered"]
    sources = {
        fold(k): v for k, v in data["source_levels"].items() if not k.startswith("_")
    }
    en = data["languages"]["en"]
    special = {
        "lead_with": frozenset(fold(w) for w in en["lead_with"]),
        "trainee": tuple(fold(w) for w in en["trainee"]),
        "assistant": frozenset(fold(w) for w in en["assistant_words"]),
        "boss": frozenset(fold(w) for w in en["boss_words"]),
    }
    return (
        ordered,
        single,
        suffixes,
        not_suffixes,
        staff_before,
        scales,
        numbered,
        sources,
        special,
    )


# "Assistant Manager", "Assistant Branch Manager", "Assistant Head Coach":
# the assistant to a role is one step below it (mid).
_ASSISTANT_TO_ROLE = re.compile(
    r" assistant (?:[a-z]+ )?(?:manager|head|lead|leader|supervisor) "
)
# "Assistant to the Director", "Auxiliar de jefe".
_ASSISTANT_OF = re.compile(
    r" (?:assistant|assistante|asistente|auxiliar|assistent|assistentin|secretary)"
    r" (?:to|of|for|de|du|del|der|des) (?:the |la |el |le |l )?([a-z]+) "
)


def _assists_a_boss(text: str, special) -> bool:
    """A title for someone who assists a boss ("Principal's Assistant",
    "Executive Director Assistant", "Assistant to the Director"): the boss's
    words aren't the job's level."""
    m = _ASSISTANT_OF.search(text)
    if m and m.group(1) in special["boss"]:
        return True
    tokens = text.split()
    seen_boss = False
    for token in tokens:
        if token in special["boss"]:
            seen_boss = True
        elif token in special["assistant"] and seen_boss:
            return True
    return False


def _higher(a: tuple[str, str] | None, tier: str, word: str) -> tuple[str, str]:
    if a is None or TIERS.index(tier) > TIERS.index(a[0]):
        return tier, word
    return a


def _suffix_tier(token: str, suffixes, not_suffixes) -> str | None:
    if token in not_suffixes or any(token.endswith(n) for n in not_suffixes):
        return None
    for suffix, tier in suffixes:
        if token.endswith(suffix) and len(token) > len(suffix):
            return tier
    return None


def _scale_tier(name: str, number: int, scales) -> str | None:
    for low, high, tier in scales.get(name, ()):
        if low <= number <= high:
            return tier
    return None


def _end_number(title: str, numbered) -> tuple[str, str] | None:
    core = _CORE_CUT.split(title, maxsplit=1)[0].strip()
    m = _END_NUMBER.search(core)
    if not m or fold(m.group(1)) in _NOT_BEFORE_NUMBER:
        return None
    mark = m.group(2)
    tier = numbered["digits"].get(mark) or numbered["roman"].get(mark.lower())
    return (tier, mark) if tier else None


def read_level(
    title: str | None,
    *,
    fine: tuple[str, ...] = (),
    too_senior: tuple[str, ...] = (),
    source_level: str | None = None,
) -> LevelRead:
    """The level a title reads as (see the module notes for the order)."""
    (
        ordered,
        single,
        suffixes,
        not_suffixes,
        staff_before,
        scales,
        numbered,
        sources,
        special,
    ) = _tables()
    text = padded(title)
    for word in fine:
        key = fold(word)
        if key:
            text = text.replace(f" {key} ", " _ ")
    for word in too_senior:
        key = fold(word)
        if key and f" {key} " in text:
            return LevelRead(tier=None, word=word, by_type=True)

    # Trainees for a role ("Manager in Training") and assistants to a boss
    # are early-career jobs, whatever role words they carry.
    for phrase in special["trainee"]:
        if f" {phrase} " in text:
            return LevelRead(tier="entry", word=phrase)
    if _assists_a_boss(text, special):
        return LevelRead(tier="entry", word="assistant")

    best: tuple[str, str] | None = None
    m = _ASSISTANT_TO_ROLE.search(text)
    if m:
        best = ("mid", m.group().strip())
        text = text.replace(m.group(), " _ ")
    for phrase, tier in ordered:
        if f" {phrase} " in text:
            if tier is not None:
                best = _higher(best, tier, phrase)
            text = text.replace(f" {phrase} ", " _ ")

    tokens = text.split()
    for i, token in enumerate(tokens):
        tier = single.get(token)
        if tier is None and token == "staff" and i + 1 < len(tokens):
            tier = "senior" if tokens[i + 1] in staff_before else None
        if tier is None and token == "lead":
            # A bare "Lead" is a front-line role (Lead Cashier, Warehouse
            # Lead) or the metal; it's senior only next to a professional word.
            near = {tokens[j] for j in (i - 1, i + 1) if 0 <= j < len(tokens)}
            tier = "senior" if near & special["lead_with"] else None
        if tier is None and len(token) > 6:
            tier = _suffix_tier(token, suffixes, not_suffixes)
        if tier is not None:
            best = _higher(best, tier, token)

    for m in _SCALE.finditer(text):
        tier = _scale_tier(m.group(1), int(m.group(2)), scales)
        if tier is not None:
            best = _higher(best, tier, f"{_SCALE_NAMES[m.group(1)]}{m.group(2)}")

    end = _end_number(title or "", numbered)
    if end is not None:
        best = _higher(best, *end)

    if best is None and source_level:
        tier = sources.get(fold(source_level))
        if tier is not None:
            best = (tier, source_level)
    if best is None:
        return LevelRead()
    return LevelRead(tier=best[0], word=best[1])


def allowed_rank(levels) -> int:
    """The highest rank the résumé type's levels allow."""
    ranks = [LEVEL_RANK[lv] for lv in levels or () if lv in LEVEL_RANK]
    return max(ranks) if ranks else LEVEL_RANK["mid"]


def too_senior(
    title: str | None,
    levels,
    *,
    fine: tuple[str, ...] = (),
    too_senior_words: tuple[str, ...] = (),
    source_level: str | None = None,
) -> LevelRead | None:
    """The level read when a title is clearly above the résumé type's levels,
    else None (including when the title gives no level)."""
    read = read_level(
        title, fine=fine, too_senior=too_senior_words, source_level=source_level
    )
    if read.by_type:
        return read
    if read.tier is None or RANK[read.tier] <= allowed_rank(levels):
        return None
    return read


def steps_above(read: LevelRead, levels) -> int | None:
    """How many steps above the type's levels a read is (0 when it fits,
    None when the title gives no level)."""
    if read.by_type:
        return 1
    if read.tier is None:
        return None
    return max(0, RANK[read.tier] - allowed_rank(levels))
