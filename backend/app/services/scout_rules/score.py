"""Rule scoring, 0–10, with its parts (spec 046, FR-008, research R8).

Uses Scout's rubric weights so bot scores and Claude scores read the same:
skills 4, experience 2, title and level 2, recency 1, pay and location 1
(``Criteria.rubric``, editable by the user). Title-and-level is split evenly
between the title match and the level; pay-and-location between pay and
place. Each part earns a share of its weight:

- title: best rapidfuzz match against the type's titles (related titles
  count a little less); no titles → half.
- skills: how many of the type's key skills the posting names; with no key
  skills, the résumé's coverage of the posting's keywords (match.py); with
  neither, half.
- level: at the type's levels full; no level word most; a step up little.
- experience: years asked within the user's full; up to 2 over half; more
  none; nothing asked full.
- pay: listed pay that meets the minimum, or no pay, full (the rubric counts
  unlisted pay as met); clearly under none.
- place: fits or can't tell full; clearly outside none.
- recency: today full, fading to none after 30 days; unknown half.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field

from rapidfuzz import fuzz

from app.services import match
from app.services.scout_rules import levels, pay, place, posted, years
from app.services.scout_rules.decide import as_posting, mode_lines
from app.services.scout_rules.facts import RUBRIC, Criteria, Posting, RowFacts
from app.services.scout_rules.text import fold

PARTS = ("title", "skills", "level", "years", "pay", "place", "recency")
# Which rubric weight each part shares.
_WEIGHT_OF = {
    "title": ("title_level", 0.5),
    "level": ("title_level", 0.5),
    "skills": ("skills", 1.0),
    "years": ("experience", 1.0),
    "pay": ("pay_location", 0.5),
    "place": ("pay_location", 0.5),
    "recency": ("recency", 1.0),
}
RELATED_FACTOR = 0.85
_RECENCY = ((1, 1.0), (3, 0.8), (7, 0.6), (14, 0.4), (30, 0.2))


@dataclass(frozen=True)
class Part:
    earned: float
    weight: float
    why: str = ""


@dataclass(frozen=True)
class Score:
    total: int
    parts: Mapping[str, Part] = field(default_factory=dict)
    reasons: tuple[str, ...] = ()

    def as_parts(self) -> dict:
        """The stored shape (data-model ``score_parts``): points per part and
        the total."""
        out = {name: round(p.earned, 2) for name, p in self.parts.items()}
        out["total"] = self.total
        return out


def _title(title: str, criteria: Criteria) -> tuple[float, str]:
    t = criteria.track
    if not t.titles and not t.related:
        return 0.5, ""
    key = fold(title)
    best, best_name = 0.0, ""
    for names, factor in ((t.titles, 1.0), (t.related, RELATED_FACTOR)):
        for name in names:
            ratio = fuzz.token_set_ratio(key, fold(name)) / 100 * factor
            if ratio > best:
                best, best_name = ratio, name
    share = min(1.0, max(0.0, (best - 0.5) / 0.4))
    if share >= 0.75:
        return share, f"Title matches {best_name}"
    if share > 0:
        return share, f"Title is close to {best_name}"
    return 0.0, "Title doesn't match your titles"


def _skills(
    text: str, criteria: Criteria, resume_text: str | None
) -> tuple[float, str]:
    skills = criteria.track.skills
    if skills:
        found = [s for s in skills if match._contains(text, s.lower())]
        # Postings rarely name every skill: 60% of them counts as all.
        share = min(1.0, len(found) / max(1.0, 0.6 * len(skills)))
        if not found:
            return 0.0, "None of your key skills named"
        names = ", ".join(found[:4])
        return share, f"Has {len(found)} of {len(skills)} key skills: {names}"
    if resume_text and text:
        result = match.match_resume(resume_text, text)
        if result.matched or result.missing:
            return (
                result.score / 100,
                f"Your résumé covers {result.score}% of its skills",
            )
    return 0.5, ""


def _level(p: Posting, criteria: Criteria) -> tuple[float, str]:
    t = criteria.track
    read = levels.read_level(
        p.title, fine=t.fine_words, too_senior=t.too_senior_words, source_level=p.level
    )
    steps = levels.steps_above(read, t.levels)
    if steps is None:
        return 0.75, ""
    if steps == 0:
        return 1.0, "Level fits"
    return (0.25 if steps == 1 else 0.0), f'Level is above yours ("{read.word}")'


def _years(text: str, criteria: Criteria) -> tuple[float, str]:
    asked = years.read_years(text).years
    have = criteria.track.years
    if asked is None:
        return 1.0, ""
    if have is None:
        return 0.75, f"Asks {asked}+ years"
    if asked <= have:
        return 1.0, f"Asks {asked}+ years; you have {have}"
    extra = asked - have
    return (0.5 if extra < 3 else 0.0), f"Asks {asked}+ years; you have {have}"


def _pay(p: Posting, criteria: Criteria) -> tuple[float, str]:
    currency = place.currency_of(criteria.search_country)
    if p.pay:
        read = pay.parse_pay(p.pay, currency, field=True)
    else:
        read = pay.parse_pay(p.text, currency)
    if not criteria.min_pay or read is None:
        return 1.0, ""
    under = pay.under_minimum(read, criteria.min_pay, criteria.pay_currency)
    if under is True:
        return 0.0, "Pay is under your minimum"
    if under is False:
        return 1.0, "Pay meets your minimum"
    return 1.0, ""


def _place(p: Posting, criteria: Criteria) -> tuple[float, str]:
    read = place.read_place(p.place, criteria.search_country)
    if read.mode == place.UNKNOWN and p.text:
        mode = place.read_place(mode_lines(p.text)).mode
        read = place.PlaceRead(mode, read.spots, read.regions, read.worldwide)
    fit = place.fits(read, criteria)
    if fit.ok is False:
        return 0.0, fit.why
    word = {place.REMOTE: "Remote", place.HYBRID: "Hybrid"}.get(read.mode)
    return 1.0, (f"{word}, fits your search" if word and fit.ok else "")


def _recency(p: Posting) -> tuple[float, str]:
    days = posted.days_ago(p.posted)
    if days is None:
        return 0.5, ""
    when = "today" if days == 0 else f"{days} day{'s' if days != 1 else ''} ago"
    for limit, share in _RECENCY:
        if days <= limit:
            return share, f"Posted {when}"
    return 0.0, f"Posted {when}"


def _weight(rubric: Mapping, key: str) -> float:
    """A rubric weight; the default one when the saved value isn't a number."""
    try:
        value = float(rubric.get(key, RUBRIC[key]))
    except (TypeError, ValueError):
        value = float(RUBRIC[key])
    return value if value == value and value >= 0 else float(RUBRIC[key])


def score(
    posting: Posting | RowFacts | Mapping,
    criteria: Criteria,
    resume_text: str | None = None,
) -> Score:
    """A posting's rule score out of 10, its parts and the reasons."""
    p = as_posting(posting)
    text = " ".join(x for x in (p.title, p.text) if x)
    shares = {
        "title": _title(p.title, criteria),
        "skills": _skills(text, criteria, resume_text),
        "level": _level(p, criteria),
        "years": _years(p.text, criteria),
        "pay": _pay(p, criteria),
        "place": _place(p, criteria),
        "recency": _recency(p),
    }
    rubric = {**RUBRIC, **dict(criteria.rubric or {})}
    parts: dict[str, Part] = {}
    for name in PARTS:
        key, split = _WEIGHT_OF[name]
        weight = _weight(rubric, key) * split
        share, why = shares[name]
        parts[name] = Part(round(share * weight, 2), weight, why)
    total_weight = sum(p.weight for p in parts.values())
    earned = sum(p.earned for p in parts.values())
    total = round(10 * earned / total_weight) if total_weight else 0
    reasons = tuple(p.why for p in parts.values() if p.why)
    return Score(max(0, min(10, total)), parts, reasons)
