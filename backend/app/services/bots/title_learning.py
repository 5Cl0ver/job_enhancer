"""Learning from keeps and applies (spec 049 G, US7, FR-011): rules, no AI.
Pure: plain values in, plain values out.

What the user keeps and applies to teaches the bot which of its titles work:

- every kept, applied or skipped job is **credited** to the bot title it is
  closest to (``credit``);
- titles with more keeps and applies move up the bot's search order; titles
  skipped again and again move down (``order_titles``). Nothing is removed:
  the last search slot takes turns through every title further down, like
  Claude Scout's titles take turns, so a lowered title still gets its runs.
  Leaving a title out stays the user's own Yes (``learn.offers``);
- a new job like ones the user kept gets a small score nudge with plain words
  ("You kept 3 like this"), as does a job at a company they keep jobs at
  (``nudge``). The nudge never lifts a job over the bar: the rules decide what
  is a good fit, the nudge only orders.

Shared title links (``title_links``): when a user keeps or applies to a job
whose title differs from the title they searched, the pair is counted for
everyone — counts only, no user ids. How many people stand behind a pair is
kept as a small bit sketch of keyed hashes (``user_bit``): a set bit needs at
least one person, so the bits set are a safe lower bound on distinct people,
and a link is used only once at least ``K_FLOOR`` people made it
(``related_from_links``).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from rapidfuzz import fuzz

from app.services.scout_rules import titles as titles_mod
from app.services.scout_rules.text import fold

# Skip reasons that say the title was wrong; other reasons (pay, place,
# company, contract) say nothing about the title. A skip with no reason
# counts half.
TITLE_SKIPS = frozenset({"not_my_field", "too_senior"})
APPLY_WEIGHT = 2.0
SKIP_WEIGHT = 1.0
NO_REASON_WEIGHT = 0.5
# Kept this many like it before a job is nudged.
NUDGE_AT = 2
NUDGE_POINTS = 1
MAX_SCORE = 10
# Shared links: people (distinct) before a link is used, and the sketch size
# (bits kept under 63 so the number fits a signed 64-bit column).
K_FLOOR = 5
SKETCH_BITS = 62
# Kept in a run's snapshot: companies with keeps, most first.
MAX_COMPANIES = 50

# Where a title's own words end: " - Remote", "(Austin)", ", TX", " at Acme",
# "@ Acme", " for Acme", " in Austin", "Engineer- Remote".
_CUT = re.compile(
    r"\s(?:-|–|—|\||/)\s|[-–—]\s|[(\[,:@]|\s(?:at|for|in)\s",
    re.IGNORECASE,
)
# Small words a title may hold between its job words.
_JOINERS = frozenset({"of", "and", "the", "to", "a", "an", "on", "with", "or"})


@cache
def _vocabulary() -> frozenset[str]:
    """Every word a shared title link may hold: the title rules' role, level
    and field-phrase words plus ``title_words.json``."""
    data = json.loads((Path(__file__).with_name("title_words.json")).read_text("utf-8"))
    phrases = {w for ps in titles_mod._PHRASES.values() for p in ps for w in p.split()}
    return frozenset(
        {fold(w) for w in data["words"]}
        | set(titles_mod.ROLE_WORDS)
        | set(titles_mod._PHRASES)
        | phrases
        | _JOINERS
        | _LEVEL_NOISE
    )


def known_title(title_key: str) -> bool:
    """Is every word of a cleaned title a job-title word? Anything else (a
    company, place or person word) keeps the title out of shared links."""
    words = title_key.split()
    vocab = _vocabulary()
    return bool(words) and all(w in vocab for w in words)


_LEVEL_NOISE = frozenset(
    {
        "i",
        "ii",
        "iii",
        "iv",
        "v",
        "sr",
        "senior",
        "jr",
        "junior",
        "entry",
        "level",
        "mid",
        "remote",
        "hybrid",
        "onsite",
    }
)
_ACRONYMS = frozenset(
    {"it", "rn", "lpn", "hr", "qa", "ui", "ux", "ai", "cdl", "hvac", "sql", "cna"}
)
MAX_TITLE_WORDS = 6


@dataclass
class Tally:
    """How one title (or company) did with the user."""

    keeps: int = 0
    applies: int = 0
    skips: float = 0.0

    @property
    def weight(self) -> float:
        return self.keeps + APPLY_WEIGHT * self.applies - SKIP_WEIGHT * self.skips

    def as_dict(self) -> dict:
        return {"keeps": self.keeps, "applies": self.applies, "skips": self.skips}

    @classmethod
    def of(cls, raw: Mapping | None) -> Tally:
        raw = raw or {}
        return cls(
            int(raw.get("keeps") or 0),
            int(raw.get("applies") or 0),
            float(raw.get("skips") or 0),
        )


@dataclass(frozen=True)
class Outcome:
    """One job the user decided on: kept (saved), applied, or skipped."""

    title: str
    company: str = ""
    kept: bool = False
    applied: bool = False
    skip_reason: str | None = None
    skipped: bool = False
    # The title the run searched for it, when it's known.
    searched: str | None = None


def key(text: str | None) -> str:
    return fold(text)[:200]


def clean_title(title: str | None) -> str:
    """A job title as a plain key for shared links: the part before " - ",
    "(", "," … (places and notes), without level words or numbers, at most
    six words. "Help Desk Analyst II - Remote (Austin)" → "help desk analyst"."""
    head = _CUT.split(title or "", maxsplit=1)[0]
    words = [w for w in fold(head).split() if not w.isdigit() and w not in _LEVEL_NOISE]
    return " ".join(words[:MAX_TITLE_WORDS])[:100]


def display(title_key: str) -> str:
    """A stored key in title case: "it support specialist" → "IT Support
    Specialist"."""
    return " ".join(
        w.upper() if w in _ACRONYMS else w.capitalize() for w in title_key.split()
    )


def credit(
    job_title: str,
    titles: Sequence[str],
    searched: str | None = None,
    *,
    at_least: float = titles_mod.CLOSE,
):
    """The bot title a job counts for: the title the run searched for it when
    that is one of ``titles``, else the closest one (at least ``at_least``
    alike: by default close enough to be the same work), else None — no title
    gets credit it didn't earn."""
    if searched:
        k = key(searched)
        for t in titles:
            if key(t) == k:
                return t
    # Closest work first; between titles naming the same work ("Help Desk" and
    # "IT Support"), the one written most alike.
    plain = clean_title(job_title)
    best_name, best_rank = None, (0.0, 0.0)
    for t in titles:
        if not fold(t):
            continue
        rank = (
            titles_mod.similarity(job_title, t),
            fuzz.token_set_ratio(plain, fold(t)),
        )
        if rank > best_rank:
            best_name, best_rank = t, rank
    sim = best_rank[0]
    return best_name if best_name and sim > 0 and sim >= at_least else None


def searched_title(
    job_title: str, titles: Sequence[str], searched: str | None = None
) -> str | None:
    """The title a run searched to find a job, for shared links: the one it
    recorded, else the run's title sharing the most with it, else the run's
    only title."""
    if searched and key(searched):
        return searched
    name = credit(job_title, titles, at_least=0.0)
    if name:
        return name
    distinct = {key(t) for t in titles if key(t)}
    return next(t for t in titles if key(t)) if len(distinct) == 1 else None


def tally(
    outcomes: Iterable[Outcome], titles: Sequence[str]
) -> tuple[dict[str, Tally], dict[str, Tally]]:
    """Per title key and per company key: keeps, applies and title skips."""
    by_title: dict[str, Tally] = {}
    by_company: dict[str, Tally] = {}
    for o in outcomes:
        name = credit(o.title, titles, o.searched)
        t = by_title.setdefault(key(name), Tally()) if name else None
        c_key = key(o.company)
        if o.kept or o.applied:
            for row in (t, by_company.setdefault(c_key, Tally()) if c_key else None):
                if row is not None:
                    row.keeps += 1
                    row.applies += int(o.applied)
        elif o.skipped and t is not None:
            if o.skip_reason in TITLE_SKIPS:
                t.skips += SKIP_WEIGHT
            elif not o.skip_reason:
                t.skips += NO_REASON_WEIGHT
    return by_title, by_company


def order_titles(
    titles: Sequence[str],
    tallies: Mapping[str, Tally],
    *,
    own: Iterable[str] = (),
    slots: int = 3,
    round_no: int = 0,
) -> list[str]:
    """The bot's titles in search order; the run searches the first
    ``slots``.

    Titles that did well first (most weight first), then the user's own
    titles, then related ones, then titles that were skipped (least skipped
    first). Every title stays: the last slot takes turns (``round_no``) through
    all the titles from there down."""
    seen: set[str] = set()
    uniq: list[str] = []
    for t in titles:
        k = key(t)
        if k and k not in seen:
            seen.add(k)
            uniq.append(t)
    own_keys = {key(t) for t in own}

    def weight(t: str) -> float:
        return (tallies.get(key(t)) or Tally()).weight

    up = sorted((t for t in uniq if weight(t) > 0), key=lambda t: -weight(t))
    mine = [t for t in uniq if weight(t) == 0 and key(t) in own_keys]
    rest = [t for t in uniq if weight(t) == 0 and key(t) not in own_keys]
    down = sorted((t for t in uniq if weight(t) < 0), key=lambda t: -weight(t))
    ranked = up + mine + rest + down
    if slots < 1 or len(ranked) <= slots:
        return ranked
    head, tail = ranked[: slots - 1], ranked[slots - 1 :]
    turn = tail[round_no % len(tail)]
    return [*head, turn, *(t for t in tail if t != turn)]


def nudge(
    learned: Mapping | None,
    job_title: str,
    company: str,
    *,
    total: int,
    bar: int,
    title_earned: float,
) -> tuple[int, str | None]:
    """(points, plain words) for a new job like ones the user kept: +1 for a
    job credited to a title they kept 2+ jobs for (or at a company they kept
    2+ jobs at), only when its title matched at all, and never across the
    bar."""
    learned = learned or {}
    if title_earned <= 0:
        return 0, None
    note = None
    titles = list(learned.get("order") or [])
    name = credit(job_title, titles) if titles else None
    t = Tally.of((learned.get("titles") or {}).get(key(name))) if name else Tally()
    if t.keeps >= NUDGE_AT and t.weight > 0:
        note = f"You kept {t.keeps} like this"
        if t.applies:
            note += f" and applied to {t.applies}"
    else:
        c = Tally.of((learned.get("companies") or {}).get(key(company)))
        if c.keeps >= NUDGE_AT and company.strip():
            note = f"You kept {c.keeps} jobs at {company.strip()}"
    if note is None:
        return 0, None
    new = min(MAX_SCORE, total + NUDGE_POINTS)
    if total < bar <= new:  # the rules said "under the bar": it stays there
        return 0, note
    return new - total, note


def snapshot(
    order: Sequence[str],
    by_title: Mapping[str, Tally],
    by_company: Mapping[str, Tally],
) -> dict:
    """What a run keeps in its criteria: the order and the non-zero tallies."""
    companies = sorted(
        ((k, v) for k, v in by_company.items() if v.keeps), key=lambda kv: -kv[1].keeps
    )[:MAX_COMPANIES]
    return {
        "order": list(order),
        "titles": {k: v.as_dict() for k, v in by_title.items() if k and v.weight},
        "companies": {k: v.as_dict() for k, v in companies},
    }


# --------------------------------------------------------------------------- #
# Shared title links
# --------------------------------------------------------------------------- #
def user_bit(secret: bytes, user_id: str, field: str, title_a: str, title_b: str):
    """The sketch bit one person sets for one pair: a keyed hash of the person
    and the pair, so the same person always sets the same bit for a pair and
    no bit can be tied to a person without the server's key (and even then
    one bit fits many people)."""
    msg = "\x1f".join((str(user_id), field, title_a, title_b)).encode()
    digest = hmac.new(secret, msg, hashlib.sha256).digest()
    return 1 << (int.from_bytes(digest[:8], "big") % SKETCH_BITS)


def people(sketch: int | None) -> int:
    """The fewest distinct people behind a sketch (its bits set)."""
    return bin(int(sketch or 0)).count("1")


@dataclass(frozen=True)
class Link:
    """One shared pair: someone searched ``title_a`` and kept ``title_b``."""

    field: str
    title_a: str
    title_b: str
    keeps: int = 0
    applies: int = 0
    sketch: int = 0


def link_pair(searched: str | None, job_title: str) -> tuple[str, str] | None:
    """(title_a, title_b) as stored, or None when they're the same title,
    either is empty, or either holds a word that isn't a job-title word (a
    company, place or person word is never stored)."""
    a, b = clean_title(searched), clean_title(job_title)
    if not a or not b or a == b or not (known_title(a) and known_title(b)):
        return None
    return a, b


def related_from_links(
    title: str,
    field: str | None,
    min_count: int = 1,
    *,
    links: Iterable[Link],
    limit: int = 10,
) -> list[str]:
    """Titles people with ``title`` kept or applied to (either way round),
    most first. A link is used only when at least ``K_FLOOR`` distinct people
    made it and it has ``min_count`` keeps and applies. ``field`` None: any
    field."""
    want = clean_title(title)
    if not want:
        return []
    score: dict[str, float] = {}
    for ln in links:
        if field is not None and ln.field != field:
            continue
        if people(ln.sketch) < K_FLOOR or ln.keeps + ln.applies < max(1, min_count):
            continue
        if ln.title_a == want:
            other = ln.title_b
        elif ln.title_b == want:
            other = ln.title_a
        else:
            continue
        score[other] = score.get(other, 0) + ln.keeps + APPLY_WEIGHT * ln.applies
    ranked = sorted(score, key=lambda t: (-score[t], t))
    return [display(t) for t in ranked[:limit]]
