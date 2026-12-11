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

from collections.abc import Sequence
from dataclasses import dataclass

from app.services import match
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


# Work that needs a licence or credential the user must already hold (049 B
# review): never suggested from related work unless it is the user's own
# past work or the résumé shows the licence. O*NET-SOC code prefixes → the
# words a résumé shows it with (none: only past work counts).
LICENSED: dict[str, tuple[str, ...]] = {
    # Advanced practice nursing: more than an RN licence.
    "29-1141.02": ("aprn", "pmhnp", "advanced practice"),
    "29-1141.04": ("aprn", "cns", "clinical nurse specialist"),
    "29-1141": ("registered nurse", "rn license", "nclex", "rn", "bsn"),
    "29-1171": ("nurse practitioner", "aprn", "fnp", "np"),
    "29-1292": ("dental hygienist", "rdh"),
    "29-1": (),  # doctors, therapists, pharmacists, hygienists…
    "29-2061": ("lpn", "lvn", "licensed practical nurse", "lpn license"),
    "29-2043": ("paramedic", "nrp", "paramedic certification"),
    "29-2056": ("veterinary technician", "rvt", "lvt", "cvt"),
    "25-2": (
        "teaching license",
        "teaching certificate",
        "teacher certification",
        "teaching credential",
        "state certification",
    ),
    "25-3021": ("teaching certificate", "instructor certification"),
    "47-2111": ("journeyman", "electrician license", "electrical license"),
    "53-3032": ("cdl", "class a cdl", "cdl-a", "cdl a"),
    "53-7021": ("nccco", "crane operator certification", "crane certification"),
    "53-7041": ("nccco", "hoist operator certification"),
}
_LICENSED = sorted(LICENSED.items(), key=lambda kv: -len(kv[0]))


def _licence(code: str) -> tuple[str, tuple[str, ...]] | None:
    return next(((p, w) for p, w in _LICENSED if code.startswith(p)), None)


def licence_words(code: str) -> tuple[str, ...] | None:
    """The words a résumé shows the work's licence with; None when the work
    needs none."""
    found = _licence(code)
    return found[1] if found else None


def needs_licence(code: str | None, about: AboutMe, own: set[str]) -> bool:
    """True when ``code`` is licensed work the user hasn't shown they can do:
    not their own past work, and the résumé names none of its licence words.
    Own work covers its whole group ("Critical Care Nurses" for an RN) unless
    the licence is listed for that one occupation (advanced practice)."""
    found = _licence(code) if code else None
    if not code or found is None or code in own:
        return False
    prefix, words = found
    if len(prefix) < len(code) and code[:7] in {c[:7] for c in own}:
        return False
    shown = " ".join((about.resume_text or "", *about.certifications, *about.skills))
    return not any(match.mentions(shown, w) for w in words)


def skill_overlap(code: str, skills: set[str]) -> int:
    """How many of the user's skills the occupation's words name, leaving
    out words so many kinds of work name that they say nothing about this
    one ("customer service", "microsoft excel"; spec 070)."""
    vocab = set(lookup.skills_for([code]))
    return sum(1 for s in vocab & skills if not lookup.generic(s))


def suggest(about: AboutMe, limit: int = LIMIT) -> list[Suggestion]:
    skills = {s.lower() for s in about.skills}
    zone = user_zone(about)
    best: dict[str, Suggestion] = {}
    own_work = {c[:7] for p in about.past_titles for c in _own(p.title, about.skills)}

    def licensed(sample: str, code: str | None) -> bool:
        """The work, or the work the title itself names, needs a licence."""
        named = next(iter(lookup.occupations(sample)), None)
        return needs_licence(code, about, own_work) or needs_licence(
            named, about, own_work
        )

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
        same = [s for s in occ.samples if not licensed(s, None)]
        for sample in same[:PER_OWN]:
            add(sample, 2.5 + recency, f"Same work as your {past.title}", own)
        for j, rel in enumerate(occ.related):
            other = lookup.occupation(rel)
            if other is None or not other.samples:
                continue
            if needs_licence(rel, about, own_work):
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
            fit = [
                s
                for s in other.samples
                if _names_it(s, other.title, about) and not licensed(s, rel)
            ]
            for sample in fit[:PER_RELATED]:
                score = 1 + 1.5 * share + 0.5 * recency - 0.05 * j - up
                add(sample, score, why, rel)
    ranked = sorted(best.values(), key=lambda s: -s.score)
    return ranked[:limit]


def allowed(title: str, about: AboutMe) -> bool:
    """A title from elsewhere (Smart boost's ideas, 049 J) passes the same
    licence rule as the ones above: never licensed work the user hasn't
    shown they can do."""
    if not lookup.normalize(title):
        return False
    own_work = {c[:7] for p in about.past_titles for c in _own(p.title, about.skills)}
    named = next(iter(lookup.occupations(title)), None)
    return not needs_licence(named, about, own_work)


# Why there are no title ideas (spec 050 F): the screen says it plainly.
NO_RESUME = "no_resume"  # no résumé to read
NO_TITLES = "no_titles"  # a résumé, but no job titles read from it
NO_IDEAS = "no_ideas"  # titles read, but none to suggest


def why_none(about: AboutMe, ideas: Sequence[Suggestion]) -> str | None:
    """None when there are ideas; otherwise why there aren't any."""
    if ideas:
        return None
    if about.resume_id is None:
        return NO_RESUME
    if not about.past_titles:
        return NO_TITLES
    return NO_IDEAS
