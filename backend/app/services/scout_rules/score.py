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

Each reason is a fit or a gap (spec 082, research R4): ``Score.fits`` are
"Why it fits", ``Score.gaps`` are "Watch out" — misses ("Your résumé covers
0 of the 2 skills it names"), a level above yours, an unclear place. A miss
is never shown as a fit.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

from app.services import match
from app.services.field_data import lookup
from app.services.scout_rules import levels, pay, place, posted, titles, years
from app.services.scout_rules.decide import as_posting, mode_lines
from app.services.scout_rules.facts import RUBRIC, Criteria, Posting, RowFacts
from app.services.scout_rules.text import fold, padded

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
# job in an on-site-only bot's results is hidden. 4 (spec 082): reasons
# split into fits and gaps, places named all outside the search's country
# dropped, and jobs neither in your titles nor your skills hidden.
SCORE_VERSION = 4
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
# Not your kind (spec 082 R4): no title word in common with the user's
# titles and fewer than this many of their skills; one shared word
# ("security", "automation") is in most fields' postings. Such a job scores
# a long shot: ``LONG_SHOT_UNDER`` under the bar (Possible is up to 2 under).
KIND_SKILLS = 2
LONG_SHOT_UNDER = 3
NOT_YOUR_KIND = "Not your kind of job: none of your titles, few of your skills"
# Posted longer ago than this reads as a gap.
FRESH_DAYS = 14
PLACE_UNCLEAR = "Place unclear"
FIT, GAP = True, False
# A reason: its words and whether it's a fit (True) or a gap (False).
Note = tuple[str, bool]


@dataclass(frozen=True)
class Part:
    earned: float
    weight: float
    why: str = ""
    notes: tuple[Note, ...] = ()


@dataclass(frozen=True)
class Score:
    total: int
    parts: Mapping[str, Part] = field(default_factory=dict)
    # Every reason, fits and gaps, in part order.
    reasons: tuple[str, ...] = ()
    fits: tuple[str, ...] = ()
    gaps: tuple[str, ...] = ()
    # How many of the user's skills the posting names (key skills found,
    # plus the posting's skills the résumé or skills cover); None when there
    # was nothing to compare (no posting text, or no résumé or skills).
    skill_hits: int | None = None
    # Not one of the user's titles and too few of their skills: a long shot.
    off_kind: bool = False
    # The posting still names the user's kind of work: a field word of their
    # titles ("nurse", "RN"), one of their skills, or a field skill their
    # résumé names too ("BLS", "Epic"). Never dropped then, only a long shot.
    kind_words: bool = False

    def as_parts(self) -> dict:
        """The stored shape (data-model ``score_parts``): points per part and
        the total."""
        out = {name: round(p.earned, 2) for name, p in self.parts.items()}
        out["total"] = self.total
        return out


def _title(title: str, criteria: Criteria) -> tuple[float, tuple[Note, ...]]:
    t = criteria.track
    if not t.titles and not t.related:
        return 0.5, ()
    near, _ = titles.best(title, t.titles, t.related)
    if near < titles.CLOSE:
        return 0.0, (("Title doesn't match your titles", GAP),)
    sim, best_name = titles.best(title, t.titles, t.related, RELATED_FACTOR)
    share = 0.25 + 0.75 * max(0.0, sim - titles.CLOSE) / (1 - titles.CLOSE)
    if share >= 0.75:
        return share, ((f"Title matches {best_name}", FIT),)
    return share, ((f"Title is close to {best_name}", FIT),)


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
) -> tuple[float, tuple[Note, ...], bool, int | None]:
    """(share, notes, compared, hits): a blend of the key skills the posting
    names and how much of the skills it names the résumé and the user's
    skills cover. ``compared`` (the low-skills cap may apply) only when a key
    skill, a tech word or one of the user's own skills was compared; the
    field's words may raise the share, never make it evidence against.
    Nothing compared: half, or more when the field's words show a fit.
    ``hits``: how many of the user's skills it names; None when there's
    nothing to compare (not opened, or no résumé, skills or key skills)."""
    if not opened:
        return 0.5, (), False, None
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
    notes: list[Note] = []
    if key:
        # Postings rarely name every skill: 60% of them counts as all.
        shares.append(min(1.0, len(found) / max(1.0, 0.6 * len(key))))
        if found:
            names = ", ".join(found[:4])
            notes.append((f"Has {len(found)} of {len(key)} key skills: {names}", FIT))
        else:
            notes.append(("None of your key skills named", GAP))
    asked, hit = len(base) + len(field), len(base_hit) + len(field_hit)
    if mine and asked:
        who = "Your résumé covers" if resume_text else "Your skills cover"
        if base:
            alone = len(base_hit) / len(base)
            shares.append(max(alone, hit / asked))
        elif field_hit:
            shares.append(max(0.5, hit / asked))
        if base or field_hit:
            # Too few to be evidence (the low-skills cap's line) is a gap.
            enough = hit > 0 and hit / asked >= MIN_SKILL_EVIDENCE
            notes.append(
                (f"{who} {hit} of the {asked} skills it names", FIT if enough else GAP)
            )
    compared = bool(key) or (mine and bool(base))
    hits = None
    if key or mine:
        hits = len({s.lower() for s in found} | {*base_hit, *field_hit})
    if not shares:
        if (not key and not asked) or mine:
            return 0.5, (), False, hits
        why = "No skills of yours to compare: add your résumé or key skills"
        return 0.5, ((why, GAP),), False, hits
    return sum(shares) / len(shares), tuple(notes), compared, hits


def _level(p: Posting, criteria: Criteria) -> tuple[float, tuple[Note, ...]]:
    t = criteria.track
    read = levels.read_level(
        p.title, fine=t.fine_words, too_senior=t.too_senior_words, source_level=p.level
    )
    steps = levels.steps_above(read, t.levels)
    if steps is None:
        return 0.75, ()
    if steps == 0:
        return 1.0, (("Level fits", FIT),)
    why = f'Level is above yours ("{read.word}")'
    return (0.25 if steps == 1 else 0.0), ((why, GAP),)


def _years(text: str, criteria: Criteria) -> tuple[float, tuple[Note, ...]]:
    asked = years.read_years(text).years
    have = criteria.track.years
    if asked is None:
        return 1.0, ()
    if have is None:
        # The user's years aren't known: worth a look, never a fit.
        return 0.75, ((f"Asks {asked}+ years", GAP),)
    why = f"Asks {asked}+ years; you have {have}"
    if asked <= have:
        return 1.0, ((why, FIT),)
    extra = asked - have
    return (0.5 if extra < 3 else 0.0), ((why, GAP),)


def _pay(p: Posting, criteria: Criteria) -> tuple[float, tuple[Note, ...]]:
    currency = place.currency_of(criteria.search_country)
    if p.pay:
        read = pay.parse_pay(p.pay, currency, field=True)
    else:
        read = pay.parse_pay(p.text, currency)
    if not criteria.min_pay or read is None:
        return 1.0, ()
    under = pay.under_minimum(read, criteria.min_pay, criteria.pay_currency)
    if under is True:
        return 0.0, (("Pay is under your minimum", GAP),)
    if under is False:
        return 1.0, (("Pay meets your minimum", FIT),)
    return 1.0, ()


def _place(p: Posting, criteria: Criteria) -> tuple[float, tuple[Note, ...]]:
    read = place.read_place(p.place, criteria.search_country)
    if read.mode == place.UNKNOWN and p.text:
        mode = place.read_place(mode_lines(p.text)).mode
        read = place.PlaceRead(mode, read.spots, read.regions, read.worldwide)
    fit = place.fits(read, criteria)
    if fit.ok is False:
        return 0.0, ((fit.why, GAP),)
    if fit.ok is None and criteria.search_country and read.unreadable:
        # Kept when it can't be read (spec 082 R3), and said so.
        return 1.0, ((PLACE_UNCLEAR, GAP),)
    word = {place.REMOTE: "Remote", place.HYBRID: "Hybrid"}.get(read.mode)
    if word and fit.ok:
        return 1.0, ((f"{word}, fits your search", FIT),)
    return 1.0, ()


def _recency(p: Posting) -> tuple[float, tuple[Note, ...]]:
    days = posted.days_ago(p.posted)
    if days is None:
        return 0.5, ()
    when = "today" if days == 0 else f"{days} day{'s' if days != 1 else ''} ago"
    note = (f"Posted {when}", FIT if days <= FRESH_DAYS else GAP)
    for limit, share in _RECENCY:
        if days <= limit:
            return share, (note,)
    return 0.0, (note,)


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
    skill, skill_notes, compared, hits = _skills(
        text,
        criteria,
        resume_text,
        have,
        opened=bool((p.text or "").strip()),
        title=p.title,
    )
    shares = {
        "title": _title(p.title, criteria),
        "skills": (skill, skill_notes),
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
        under = (("Pay is under your minimum", GAP),) if share == 0 else ()
        shares["pay"] = (share, under)
    parts: dict[str, Part] = {}
    for name in PARTS:
        key, split = _WEIGHT_OF[name]
        weight = _weight(rubric, key) * split
        share, notes = shares[name]
        why = "; ".join(text for text, _ in notes)
        parts[name] = Part(round(share * weight, 2), weight, why, notes)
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
    off_kind = _off_kind(p.title, criteria, hits)
    notes = [n for part in parts.values() for n in part.notes]
    if off_kind:
        total = min(total, bar - LONG_SHOT_UNDER)
        notes.append((NOT_YOUR_KIND, GAP))
    return Score(
        max(0, min(10, total)),
        parts,
        reasons=tuple(text for text, _ in notes),
        fits=tuple(text for text, ok in notes if ok),
        gaps=tuple(text for text, ok in notes if not ok),
        skill_hits=hits,
        off_kind=off_kind,
        kind_words=off_kind and _kind_words(text, criteria, resume_text, have),
    )


# Field words too common in any text to say what the work is.
_COMMON_FIELD = frozenset({"it"})


def _kind_words(
    text: str, criteria: Criteria, resume_text: str | None, have: Iterable[str]
) -> bool:
    """Does the posting name the user's kind of work, in words the skill
    count leaves out (spec 082 R4): a field word of their titles or related
    titles ("Registered Nurse" → "registered nurse", "rn"), one of their
    skills, or a field skill for their titles that their résumé names too
    ("BLS", "Epic")? Such a job is never dropped."""
    t = criteria.track
    names = [n for n in (*t.titles, *t.related) if n.strip()]
    body = padded(text)
    for name in names:
        field, _ = titles.read(name)
        for word in field - _COMMON_FIELD:
            forms = (word, *titles.phrases_of(word))
            if any(f" {fold(f)} " in body for f in forms):
                return True
    own = [s for s in (*have, *t.skills) if s and not _soft(s)]
    if any(match._contains(text, s.lower()) for s in own):
        return True
    if not resume_text:
        return False
    codes = {c for n in names for c in lookup.occupations(n)[:FIELD_CODES]}
    return any(
        match._contains(text, k) and match._contains(resume_text, k)
        for k in lookup.skills_for(sorted(codes))
        if k and not _soft(k)
    )


def _off_kind(title: str, criteria: Criteria, hits: int | None) -> bool:
    """No field word in common with the user's titles or related titles and
    fewer than ``KIND_SKILLS`` of their skills. Nothing to compare is never
    off: no titles (a search that picks titles from the résumé, spec 009),
    no posting text or no résumé or skills (``hits`` None)."""
    t = criteria.track
    names = [n for n in (*t.titles, *t.related) if n.strip()]
    if not names or hits is None or hits >= KIND_SKILLS:
        return False
    return not titles.overlaps(title, names)
