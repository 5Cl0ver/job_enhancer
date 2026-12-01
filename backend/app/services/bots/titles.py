"""Titles you'd be good at, without AI (spec 049 US3, FR-006, research R7).

From About me's past titles, most recent first:

1. the title itself ("You were a Help Desk Technician");
2. other names for the same work (the occupation's sample titles);
3. related work (O*NET related occupations' sample titles) within one Job
   Zone of the user's level (the most recent title's zone), ranked by how
   many of the user's skills that work names.

Deduplicated by the normalized title, at most ``LIMIT``, each with a plain
"why". Pure: About me in, suggestions out.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.services.about_me import AboutMe
from app.services.field_data import lookup

LIMIT = 10
# Past jobs looked at, most recent first.
MAX_PAST = 6
# Other names taken for the same work, and from one related occupation.
PER_OWN = 3
PER_RELATED = 2
# Overlap counted up to this many skills (more says no more).
_ENOUGH_SKILLS = 6
UP_PENALTY = 1.0


@dataclass(frozen=True)
class Suggestion:
    title: str
    why: str
    occupation: str | None = None
    score: float = 0.0


def _a(title: str) -> str:
    return "an" if title[:1].lower() in "aeiou" else "a"


def user_zone(about: AboutMe) -> int | None:
    """The user's level as a Job Zone: the most recent title's that has one."""
    for past in about.past_titles:
        zone = lookup.zone_of(_own(past.title, about.skills))
        if zone:
            return zone
    return None


def _own(title: str, skills) -> tuple[str, ...]:
    """The occupation a past title is, the user's skills deciding a tie."""
    code = lookup.pick(lookup.candidates(title), skills)
    return (code,) if code else ()


def _names_it(sample: str, work: str, about: AboutMe) -> bool:
    noun = lookup.head(sample)
    return lookup.names_work(work, noun) or any(
        lookup.names_work(p.title, noun) for p in about.past_titles
    )


def skill_overlap(code: str, skills: set[str]) -> int:
    """How many of the user's skills the occupation's words name."""
    vocab = set(lookup.skills_for([code]))
    return len(vocab & skills)


def suggest(about: AboutMe, limit: int = LIMIT) -> list[Suggestion]:
    skills = {s.lower() for s in about.skills}
    zone = user_zone(about)
    best: dict[str, Suggestion] = {}

    def add(title: str, score: float, why: str, code: str | None) -> None:
        key = lookup.normalize(title)
        if not key:
            return
        title = " ".join(title.split())
        old = best.get(key)
        if old is None or score > old.score:
            best[key] = Suggestion(title, why, code, round(score, 3))

    for i, past in enumerate(about.past_titles[:MAX_PAST]):
        recency = 1.0 - i / MAX_PAST
        own = next(iter(_own(past.title, about.skills)), None)
        was = f"You were {_a(past.title)} {past.title}"
        add(past.title, 4 + recency, was, own)
        if own is None:
            continue
        occ = lookup.occupation(own)
        if occ is None:
            continue
        for sample in occ.samples[:PER_OWN]:
            add(sample, 2.5 + recency, f"Same work as your {past.title}", own)
        for j, rel in enumerate(occ.related):
            other = lookup.occupation(rel)
            if other is None or not other.samples:
                continue
            if zone and other.zone and abs(other.zone - zone) > 1:
                continue
            n = skill_overlap(rel, skills)
            share = min(n, _ENOUGH_SKILLS) / _ENOUGH_SKILLS
            # A step up (more schooling or licences) is offered, after the rest.
            up = UP_PENALTY if zone and other.zone and other.zone > zone else 0.0
            why = f"Close to your work as {_a(past.title)} {past.title}"
            if n:
                why += f"; {n} of your skills fit"
            # Only names for that work ("Critical Care Nurse Practitioner" is
            # listed for critical care nurses but is another job).
            fit = [s for s in other.samples if _names_it(s, other.title, about)]
            for sample in fit[:PER_RELATED]:
                score = 1 + 1.5 * share + 0.5 * recency - 0.05 * j - up
                add(sample, score, why, rel)
    ranked = sorted(best.values(), key=lambda s: -s.score)
    return ranked[:limit]
