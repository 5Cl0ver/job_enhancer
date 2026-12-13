"""What goes into the rules and what comes out.

``Criteria`` mirrors a Scout run's criteria snapshot (``scout_runs._criteria``)
so a bot run can pass its snapshot straight in with ``Criteria.from_scout``.
``RowFacts`` is what a results row or feed item shows before the posting is
opened; ``Posting`` adds the posting's full text. A decision is a ``Keep``
(with soft ``Flag``s) or a ``Drop`` with a reason code, plain words and the
facts behind it.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from functools import cached_property

REMOTE_ANY = "any"
REMOTE_ONLY = "remote_only"
NO_REMOTE = "no_remote"
REMOTE_RULES = (REMOTE_ANY, REMOTE_ONLY, NO_REMOTE)

LEVELS = ("entry", "mid", "senior")
DEFAULT_LEVELS = ("entry", "mid")

# The Scout rubric's parts and default weights (services/scout_instructions.py):
# kept here as plain data so the rules never import the database layer.
RUBRIC = {
    "skills": 4,
    "experience": 2,
    "title_level": 2,
    "recency": 1,
    "pay_location": 1,
}


def _strings(values: Iterable | None) -> tuple[str, ...]:
    out = []
    for v in values or ():
        s = " ".join(str(v).split())
        if s:
            out.append(s)
    return tuple(out)


def _int(value) -> int | None:
    try:
        return None if value is None or value == "" else int(value)
    except (TypeError, ValueError):
        return None


@dataclass(frozen=True)
class TrackRules:
    """The résumé type's part of the rules.

    - ``titles`` / ``related``: what the user searches for ("also search for").
    - ``skills``: the type's key skills, looked for in the posting.
    - ``levels``: the levels the user wants, a subset of entry/mid/senior.
    - ``years``: the user's years of experience (None: not given).
    - ``exclude``: words that drop a title (whole words, any case).
    - ``too_senior_words`` / ``fine_words``: the type's own level words; a
      "too senior" word drops a title, a "fine" word never counts as a level.
    """

    name: str = ""
    titles: tuple[str, ...] = ()
    related: tuple[str, ...] = ()
    skills: tuple[str, ...] = ()
    levels: tuple[str, ...] = DEFAULT_LEVELS
    years: int | None = None
    exclude: tuple[str, ...] = ()
    too_senior_words: tuple[str, ...] = ()
    fine_words: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        chosen = {str(v).strip().lower() for v in self.levels or ()}
        clean = tuple(level for level in LEVELS if level in chosen)
        object.__setattr__(self, "levels", clean or DEFAULT_LEVELS)

    @classmethod
    def from_scout(cls, track: Mapping | None) -> TrackRules:
        """From the ``track`` part of a Scout run's criteria."""
        t = dict(track or {})
        skip = dict(t.get("skip") or {})
        words = dict(t.get("level_words") or {})
        return cls(
            name=str(t.get("name") or ""),
            titles=_strings(t.get("titles")),
            related=_strings(t.get("related")),
            skills=_strings(t.get("skills")),
            levels=tuple(t.get("levels") or DEFAULT_LEVELS),
            years=_int(t.get("years")),
            exclude=_strings(skip.get("exclude")),
            too_senior_words=_strings(words.get("too_senior")),
            fine_words=_strings(words.get("fine")),
        )


@dataclass(frozen=True)
class Criteria:
    """One search's rules.

    - ``location``: the search's place as the user typed it ("Austin, TX").
    - ``country``: ISO 3166 alpha-2 of the search ("US"); read from
      ``location`` when not given. Needed to judge countries and currencies.
    - ``radius_miles``: how far around the place (None: not set).
    - ``remote``: ``any`` / ``remote_only`` / ``no_remote`` (Scout's rules).
    - ``min_pay`` + ``min_pay_currency``: the yearly minimum. The currency
      defaults to the search country's, else USD (Scout stores yearly USD).
    - ``posted_within_days``: how recent a job should be (scoring only).
    - ``skipped_sites``: hosts the user skips ("example.com").
    - ``rubric``: scoring weights, as in Scout's instructions.
    """

    track: TrackRules = field(default_factory=TrackRules)
    location: str | None = None
    country: str | None = None
    radius_miles: int | None = None
    remote: str = REMOTE_ANY
    min_pay: float | None = None
    min_pay_currency: str | None = None
    posted_within_days: int | None = None
    skipped_sites: tuple[str, ...] = ()
    rubric: Mapping[str, float] = field(default_factory=lambda: dict(RUBRIC))

    def __post_init__(self) -> None:
        if self.remote not in REMOTE_RULES:
            object.__setattr__(self, "remote", REMOTE_ANY)
        if self.country:
            object.__setattr__(self, "country", self.country.strip().upper())

    @classmethod
    def from_scout(
        cls,
        criteria: Mapping,
        *,
        country: str | None = None,
        skipped_sites: Iterable[str] = (),
        min_pay_currency: str | None = None,
    ) -> Criteria:
        """From a Scout run's criteria snapshot (``scout_runs._criteria``)."""
        c = dict(criteria or {})
        rubric = {**RUBRIC, **dict(c.get("rubric") or {})}
        min_pay = c.get("min_pay")
        return cls(
            track=TrackRules.from_scout(c.get("track")),
            location=c.get("location") or None,
            country=country or c.get("country") or None,
            radius_miles=_int(c.get("radius_miles")),
            remote=str(c.get("remote") or REMOTE_ANY),
            min_pay=float(min_pay) if min_pay else None,
            min_pay_currency=min_pay_currency or c.get("min_pay_currency") or None,
            posted_within_days=_int(c.get("posted_within_days")),
            skipped_sites=_strings(skipped_sites),
            rubric=rubric,
        )

    @cached_property
    def search_place(self):
        """The search's place, read once (a ``place.PlaceRead``)."""
        from app.services.scout_rules import place

        return place.search_place(self.location, self.country)

    @cached_property
    def search_country(self) -> str | None:
        return self.country or self.search_place.country

    @cached_property
    def pay_currency(self) -> str | None:
        """The currency of the user's minimum."""
        from app.services.scout_rules import place

        if self.min_pay_currency:
            return self.min_pay_currency.strip().upper()
        return place.currency_of(self.search_country) or "USD"


@dataclass(frozen=True)
class RowFacts:
    """What a results row or feed item shows. Every field may be empty.

    ``posted`` is days ago (int), a date/datetime, or the row's own words
    ("3 days ago"). ``level`` is a level the source itself gives (LinkedIn's
    "Entry level", a feed's "Senior"), if any.
    """

    title: str = ""
    company: str = ""
    place: str = ""
    pay: str = ""
    posted: int | str | date | datetime | None = None
    level: str | None = None
    url: str = ""
    site: str = ""
    # The source's own "remote" mark (a feed's flag), when it gives one.
    is_remote: bool = False

    @classmethod
    def from_dict(cls, data: Mapping) -> RowFacts:
        d = dict(data or {})
        return cls(**{k: d[k] for k in cls.__dataclass_fields__ if d.get(k)})


@dataclass(frozen=True)
class Posting(RowFacts):
    """An opened posting: the row's facts plus its full text."""

    text: str = ""


@dataclass(frozen=True)
class Flag:
    """A soft note on a kept job ("Asks 8+ years; you have 5")."""

    kind: str
    text: str
    detail: Mapping = field(default_factory=dict)


@dataclass(frozen=True)
class Keep:
    flags: tuple[Flag, ...] = ()

    kept = True


@dataclass(frozen=True)
class Drop:
    """Why a job was dropped: a reason code (``REASONS``), plain words for
    the user, and the facts behind it."""

    reason: str
    why: str
    detail: Mapping = field(default_factory=dict)

    kept = False


# Reason codes and their short label (the long "why" names the facts).
REASONS = {
    "skipped_site": "On a site you skip",
    "excluded": "Has a word you excluded",
    "too_senior": "Too senior",
    "too_far": "Outside your area",
    "not_remote": "Not remote",
    "remote": "Remote, and you want on-site",
    "pay_too_low": "Pay under your minimum",
    "not_your_kind": "Not your kind of job",
}
