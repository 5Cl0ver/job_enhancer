"""Rule scoring, 0–10, with its parts (spec 046, FR-008, research R8).

Uses Scout's rubric weights so bot scores and Claude scores read the same:
skills 4, experience 2, title and level 2, recency 1, pay and location 1
(``Criteria.rubric``, editable by the user). Title-and-level is split evenly
between the title match and the level; pay-and-location between pay and
place. Each part earns a share of its weight:

- title: how close the title's field words are to the type's titles
  (``titles.py``; related titles count a little less); no titles → half.
- skills: a blend of how many of the type's key skills the posting names and
  how much of what the posting asks the résumé and the user's skills cover
  (``match.py``'s tech words, plus the words for the posting title's kind of
  work from ``field_data`` — nursing, trades, driving, teaching… — and the
  user's own skills; soft skills left out); nothing to compare → half.
- level: at the type's levels full; no level word most; a step up little.
- experience: years asked within the user's full; up to 2 over half; more
  none; nothing asked full.
- pay: listed pay that meets the minimum, or no pay, full (the rubric counts
  unlisted pay as met); clearly under none.
- place: fits or can't tell full; clearly outside none.
- recency: today full, fading to none after 30 days; unknown half.

Two caps keep "great" honest (spec 049 FR-003): a title that isn't close to
any of the user's, or skills that could be compared and came out low,
score below the bar however well the rest fits. An off-title job also never
scores over ``OFF_TITLE_CAP`` (spec 050 C), so it never reads as a near miss.
Nothing to compare is no evidence either way: it doesn't cap.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

from app.services import match
from app.services.field_data import lookup
from app.services.scout_rules import levels, pay, place, posted, titles, years
from app.services.scout_rules.decide import as_posting, mode_lines
from app.services.scout_rules.facts import RUBRIC, Criteria, Posting, RowFacts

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
# The bar a "great" result reaches when the caller doesn't say (bots' MIN_FIT).
DEFAULT_BAR = 6
# The most an off-title job scores, whatever the bar (spec 050 C): with a
# high bar, "one under the bar" still read as a near miss.
OFF_TITLE_CAP = 4
# Bump when the score's rules change: stored bot results scored under an
# older version are scored again (``bots.rescore``). 3 (spec 054): a remote
# job in an on-site-only bot's results is hidden.
SCORE_VERSION = 3
# Compared skills below this share: never "great".
MIN_SKILL_EVIDENCE = 0.2
# A posting's skill words come from its title's best occupations, at most.
FIELD_CODES = 2
# General strengths every posting and résumé names: they never count.
SOFT_SKILLS = frozenset(
    {
        "communication",
        "communication skills",
        "teamwork",
        "team player",
        "leadership",
        "collaboration",
        "documentation",
        "problem solving",
        "problem-solving",
        "critical thinking",
        "mentoring",
        "cross-functional",
        "time management",
        "attention to detail",
        "interpersonal skills",
        "multitasking",
        "organization",
        "organizational skills",
        "self-starter",
        "adaptability",
        "work ethic",
    }
)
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
    near, _ = titles.best(title, t.titles, t.related)
    if near < titles.CLOSE:
        return 0.0, "Title doesn't match your titles"
    sim, best_name = titles.best(title, t.titles, t.related, RELATED_FACTOR)
    share = 0.25 + 0.75 * max(0.0, sim - titles.CLOSE) / (1 - titles.CLOSE)
    if share >= 0.75:
        return share, f"Title matches {best_name}"
    return share, f"Title is close to {best_name}"


def _soft(skill: str) -> bool:
    return " ".join(skill.lower().split()) in SOFT_SKILLS


def _named(title: str, text: str, own: Iterable[str]) -> tuple[list[str], list[str]]:
    """(compared, field): the skills a posting names. ``compared``: the tech
    words ``match.py`` knows and the user's own skills — evidence either way.
    ``field``: the other words postings for its title's kind of work name
    (``field_data``: a nurse's "medication administration", a welder's "tig
    welding") — they can only add to the match, never take from it, since a
    short or other-language résumé needn't repeat them. A word inside a
    longer one it names ("tig" in "tig welding") is that one; soft skills
    never count."""
    base: list[str] = [k for k in match.extract_keywords(text) if not _soft(k)]
    for k in sorted(own):
        if k and k not in base and not _soft(k) and match._contains(text, k):
            base.append(k)
    field: list[str] = []
    for k in lookup.skills_for(lookup.occupations(title)[:FIELD_CODES]):
        if k and k not in base and not _soft(k) and match._contains(text, k):
            field.append(k)
    longer = [k for k in (*base, *field) if " " in k or "-" in k]

    def keep(k: str) -> bool:
        return not any(k != b and match._contains(b, k) for b in longer)

    return [k for k in base if keep(k)], [k for k in field if keep(k)]


def asked_skills(title: str, text: str, own: Iterable[str] = ()) -> list[str]:
    """Every skill a posting names (``_named``: compared, then field words)."""
    base, field = _named(title, text, own)
    return [*base, *field]


def _skills(
    text: str,
    criteria: Criteria,
    resume_text: str | None,
    have: Iterable[str] = (),
    *,
    opened: bool = True,
    title: str = "",
) -> tuple[float, str, bool]:
    """(share, why, compared): a blend of the key skills the posting names
    and how much of the skills it names the résumé and the user's skills
    cover. ``compared`` (the low-skills cap may apply) only when a key skill,
    a tech word or one of the user's own skills was compared; the field's
    words may raise the share, never make it evidence against. Nothing
    compared: half, or more when the field's words show a fit."""
    if not opened:
        return 0.5, "", False
    key = [s for s in criteria.track.skills if not _soft(s)]
    found = [s for s in key if match._contains(text, s.lower())]
    own = {s.lower() for s in have if s and not _soft(s)}
    base, field = _named(title, text, own)

    def covers(k: str) -> bool:
        return any(n in own for n in match.names_of(k)) or bool(
            resume_text and match._contains(resume_text, k)
        )

    mine = bool(resume_text or own)
    base_hit = [k for k in base if covers(k)] if mine else []
    field_hit = [k for k in field if covers(k)] if mine else []
    shares: list[float] = []
    whys: list[str] = []
    if key:
        # Postings rarely name every skill: 60% of them counts as all.
        shares.append(min(1.0, len(found) / max(1.0, 0.6 * len(key))))
        if found:
            names = ", ".join(found[:4])
            whys.append(f"Has {len(found)} of {len(key)} key skills: {names}")
        else:
            whys.append("None of your key skills named")
    asked, hit = len(base) + len(field), len(base_hit) + len(field_hit)
    if mine and asked:
        who = "Your résumé covers" if resume_text else "Your skills cover"
        if base:
            alone = len(base_hit) / len(base)
            shares.append(max(alone, hit / asked))
        elif field_hit:
            shares.append(max(0.5, hit / asked))
        if base or field_hit:
            whys.append(f"{who} {hit} of the {asked} skills it names")
    compared = bool(key) or (mine and bool(base))
    if not shares:
        if not key and not asked:
            return 0.5, "", False
        why = (
            ""
            if mine
            else "No skills of yours to compare: add your résumé or key skills"
        )
        return 0.5, why, False
    return sum(shares) / len(shares), "; ".join(whys), compared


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
    *,
    have: Iterable[str] = (),
    bar: int = DEFAULT_BAR,
    pay_earned: float | None = None,
) -> Score:
    """A posting's rule score out of 10, its parts and the reasons.

    ``have``: the user's "Have it" skills (``skill_inventory``). ``bar``: the
    score a "great" result reaches; an off-title job, or one with no real
    skill evidence, stays below it. ``pay_earned``: the pay part's points as
    stored, kept as they are (scoring a stored result again when its pay's
    currency can't be read again, spec 050 C)."""
    p = as_posting(posting)
    text = " ".join(x for x in (p.title, p.text) if x)
    skill, skill_why, compared = _skills(
        text,
        criteria,
        resume_text,
        have,
        opened=bool((p.text or "").strip()),
        title=p.title,
    )
    shares = {
        "title": _title(p.title, criteria),
        "skills": (skill, skill_why),
        "level": _level(p, criteria),
        "years": _years(p.text, criteria),
        "pay": _pay(p, criteria),
        "place": _place(p, criteria),
        "recency": _recency(p),
    }
    rubric = {**RUBRIC, **dict(criteria.rubric or {})}
    if pay_earned is not None:
        w = _weight(rubric, "pay_location") * _WEIGHT_OF["pay"][1]
        share = min(1.0, max(0.0, pay_earned / w)) if w else 1.0
        shares["pay"] = (share, "Pay is under your minimum" if share == 0 else "")
    parts: dict[str, Part] = {}
    for name in PARTS:
        key, split = _WEIGHT_OF[name]
        weight = _weight(rubric, key) * split
        share, why = shares[name]
        parts[name] = Part(round(share * weight, 2), weight, why)
    total_weight = sum(p.weight for p in parts.values())
    earned = sum(p.earned for p in parts.values())
    total = round(10 * earned / total_weight) if total_weight else 0
    off_title = parts["title"].weight > 0 and shares["title"][0] == 0
    low = compared and skill < MIN_SKILL_EVIDENCE
    no_skills = parts["skills"].weight > 0 and low
    if off_title:
        # Another field's job reads low whatever the bar (spec 050 C).
        total = min(total, OFF_TITLE_CAP, bar - 1)
    if no_skills:
        total = min(total, bar - 1)
    reasons = tuple(p.why for p in parts.values() if p.why)
    return Score(max(0, min(10, total)), parts, reasons)
