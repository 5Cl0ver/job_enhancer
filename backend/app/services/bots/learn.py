"""Learning from skips (spec 046 E, FR-029; spec 049 FR-011): rules, no AI.
Pure.

When the user skips 3 or more jobs the same way, the bot offers one rule
("You skipped 3 contract jobs — stop showing those?"). The rule is made only
when the user says yes; a "no" is remembered so the same offer never comes
back.

Patterns:
- a skip reason that maps to a rule, after 3 skips with that reason:
  - "Contract" → leave out the word "contract";
  - "Not my field" → leave out the field word those titles share ("FinOps"),
    never one of the user's own title words;
  - "Too senior" → leave out the level word they share ("Lead");
  - "Too far" → a smaller radius;
  - "Pay" → a higher minimum (above the skipped jobs' pay when it's known);
- one company skipped 3+ times;
- a word in 3+ skipped titles that isn't in the user's own titles.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from app.services.scout_rules import levels, titles
from app.services.scout_rules.pay import PER_YEAR, money
from app.services.scout_rules.text import fold

AT_LEAST = 3
MAX_OFFERS = 2
# Skip reason chips the app offers (frontend REASONS); "" = no reason.
SKIP_REASONS = (
    "contract",
    "too_senior",
    "too_far",
    "pay",
    "not_my_field",
    "company",
    "other",
)
# A reason that names a word the bot can leave out.
_REASON_WORD = {"contract": "contract"}
# A smaller radius: this share of the old one, in steps of 5, never under 5.
RADIUS_SHARE = 0.6
MIN_RADIUS = 5
# A higher minimum: this much above the old one when the jobs' pay isn't known.
PAY_RAISE = 0.1
_TOKEN = re.compile(r"[^\W_]+")
# Words too common to be a pattern.
_STOP = {
    "and",
    "for",
    "the",
    "with",
    "job",
    "jobs",
    "remote",
    "hybrid",
    "onsite",
    "site",
    "full",
    "time",
    "part",
    "new",
    "level",
}


@dataclass(frozen=True)
class Skip:
    reason: str | None
    title: str
    company: str
    # The job's top pay in the minimum's period, when the source listed it.
    pay: float | None = None


@dataclass(frozen=True)
class Offer:
    key: str
    # "exclude_word" | "skip_company" | "block_level_word" | "radius" | "min_pay"
    kind: str
    value: str
    count: int
    text: str


@dataclass(frozen=True)
class Settings:
    """What the bot has now, so an offer changes it the right way."""

    radius: int | None = None
    radius_unit: str = "mi"
    min_pay: float | None = None
    pay_period: str = "year"
    currency: str | None = None
    too_senior: tuple[str, ...] = ()


def _words(title: str) -> set[str]:
    return {w for w in fold(title).split() if not w.isdigit()}


def in_period(amount: float | None, period: str | None, to: str) -> float | None:
    """A saved job's pay ("yearly" / "hourly") in the minimum's period."""
    per = {"yearly": "year", "hourly": "hour"}.get(period or "", period)
    if not amount or per not in PER_YEAR or to not in PER_YEAR:
        return None
    return amount * PER_YEAR[per] / PER_YEAR[to]


def _step(amount: float) -> float:
    if amount >= 10_000:
        return 1000
    if amount >= 1000:
        return 100
    return 1 if amount >= 20 else 0.5


def _nice(amount: float) -> float:
    """Rounded up to a round number."""
    step = _step(amount)
    return math.ceil(amount / step) * step


def _field_offer(skips: list[Skip], own: set[str], no: set[str], have: set[str]):
    counts: Counter[str] = Counter()
    written: dict[str, str] = {}
    for s in skips:
        # Field words that are words of the title ("help desk", read as one
        # field, can't be a title word rule), in the title's order.
        field = titles.read(s.title)[0]
        for raw in _TOKEN.findall(s.title):
            w = fold(raw)
            if w in field and len(w) >= 2 and w not in own and w not in _STOP:
                field = field - {w}
                counts[w] += 1
                written.setdefault(w, raw)
    # Most shared first; a tie goes to the newest skip's word (skips come
    # newest first and Counter keeps first-seen order).
    for word, _ in counts.most_common():
        key = f"word:{word}"
        if word not in have and key not in no:
            shown = written[word]
            n = len(skips)
            return Offer(
                key,
                "exclude_word",
                shown,
                n,
                f"You skipped {n} jobs as not your field — stop showing jobs "
                f'with "{shown}" in the title?',
            )
    return None


def _level_offer(skips: list[Skip], settings: Settings, no: set[str]):
    have = {fold(w) for w in settings.too_senior}
    counts: Counter[str] = Counter()
    for s in skips:
        word = levels.read_level(s.title).word
        if word and fold(word) not in have:
            counts[fold(word)] += 1
    for word, _ in counts.most_common():
        key = f"level:{word}"
        if key in no:
            continue
        shown = word.title()
        n = len(skips)
        return Offer(
            key,
            "block_level_word",
            shown,
            n,
            f'You skipped {n} jobs as too senior — leave out titles with "{shown}"?',
        )
    return None


def _radius_offer(skips: list[Skip], settings: Settings, no: set[str]):
    old = settings.radius
    if not old or old <= MIN_RADIUS:
        return None
    new = max(MIN_RADIUS, int(old * RADIUS_SHARE) // 5 * 5)
    key = f"radius:{old}"
    if new >= old or key in no:
        return None
    n, unit = len(skips), settings.radius_unit
    return Offer(
        key,
        "radius",
        str(new),
        n,
        f"You skipped {n} jobs as too far — search within {new} {unit} "
        f"instead of {old}?",
    )


def _pay_offer(skips: list[Skip], settings: Settings, no: set[str]):
    old = settings.min_pay or 0
    pays = [s.pay for s in skips if s.pay]
    # Above every skipped job's listed pay, else 10% over the old minimum.
    want = max(pays) * 1.0001 if pays else old * (1 + PAY_RAISE)
    if want <= old or want <= 0:
        return None
    new = _nice(want)
    key = f"pay:{old:g}"
    if key in no:
        return None
    n = len(skips)
    period = settings.pay_period
    shown = money(new, settings.currency) + {"year": " a year", "hour": " an hour"}.get(
        period, f" a {period}"
    )
    if old:
        text = f"You skipped {n} jobs for pay — raise your minimum to {shown}?"
    else:
        text = f"You skipped {n} jobs for pay — only show jobs paying {shown} or more?"
    return Offer(key, "min_pay", f"{new:g}", n, text)


def offers(
    skips: Sequence[Skip],
    *,
    own_titles: Iterable[str] = (),
    excluded: Iterable[str] = (),
    skipped_companies: Iterable[str] = (),
    dismissed: Iterable[str] = (),
    settings: Settings | None = None,
) -> list[Offer]:
    """The rules worth offering now, strongest first (at most two)."""
    settings = settings or Settings()
    no = {str(k) for k in dismissed}
    have_words = {fold(w) for w in excluded}
    have_companies = {fold(c) for c in skipped_companies}
    own: set[str] = set()
    own_field: set[str] = set()
    for t in own_titles:
        own |= _words(t)
        own_field |= titles.read(t)[0]
    out: list[Offer] = []

    reasons = Counter(s.reason for s in skips if s.reason in _REASON_WORD)
    for reason, n in reasons.items():
        word = _REASON_WORD[reason]
        key = f"word:{word}"
        if n >= AT_LEAST and word not in have_words and key not in no:
            out.append(
                Offer(
                    key,
                    "exclude_word",
                    word,
                    n,
                    f"You skipped {n} {word} jobs — stop showing jobs with "
                    f'"{word}" in the title?',
                )
            )

    by_reason: dict[str, list[Skip]] = {}
    for s in skips:
        if s.reason:
            by_reason.setdefault(s.reason, []).append(s)
    for reason, make in (
        ("not_my_field", lambda ss: _field_offer(ss, own | own_field, no, have_words)),
        ("too_senior", lambda ss: _level_offer(ss, settings, no)),
        ("too_far", lambda ss: _radius_offer(ss, settings, no)),
        ("pay", lambda ss: _pay_offer(ss, settings, no)),
    ):
        group = by_reason.get(reason) or []
        if len(group) < AT_LEAST:
            continue
        offer = make(group)
        if offer is not None and all(o.key != offer.key for o in out):
            out.append(offer)

    companies = Counter(fold(s.company) for s in skips if s.company.strip())
    names = {fold(s.company): s.company.strip() for s in skips}
    for key_name, n in companies.most_common():
        key = f"company:{key_name}"
        if n < AT_LEAST:
            break
        if key_name in have_companies or key in no:
            continue
        name = names[key_name]
        out.append(
            Offer(
                key,
                "skip_company",
                name,
                n,
                f"You skipped {n} jobs at {name} — stop showing {name}?",
            )
        )

    title_words: Counter[str] = Counter()
    for s in skips:
        for w in _words(s.title):
            if len(w) >= 3 and w not in _STOP and w not in own:
                title_words[w] += 1
    for word, n in title_words.most_common():
        key = f"word:{word}"
        if n < AT_LEAST:
            break
        if word in have_words or key in no or any(o.key == key for o in out):
            continue
        shown = word.title() if word.isalpha() else word
        out.append(
            Offer(
                key,
                "exclude_word",
                shown,
                n,
                f'You skipped {n} jobs with "{shown}" in the title — stop '
                "showing those?",
            )
        )
    out.sort(key=lambda o: -o.count)
    return out[:MAX_OFFERS]
