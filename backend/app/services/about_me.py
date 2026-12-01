"""About me: what the app knows about the user, in one place (spec 049
FR-001, first version).

One read model every part can ask instead of each reading its own corner:

- the résumé: the résumé type's own, else the master (else the usual one)
- past titles with employers and dates (the résumé read once,
  ``Resume.parsed_history``; read now, never stored, when it wasn't yet)
- years worked, from those dates (overlapping jobs counted once)
- the occupations those titles are (``field_data``)
- skills: the words for those occupations the résumé names, the tech words
  ``match.py`` knows, the résumé's skills section, "Have it" skills and the
  type's key skills
- certifications listed on the résumé
- place, country and currency from the application profile; the type's
  minimum pay

Read only: nothing here writes. ``build`` is pure; ``about_me`` gathers the
rows.
"""

from __future__ import annotations

import asyncio
import uuid
from collections import OrderedDict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.models.application_profile import ApplicationProfile
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.services import (
    effective_settings,
    master_profile,
    match,
    resume_reader,
    skill_inventory,
)
from app.services.field_data import lookup
from app.services.scout_rules import place as place_mod

# Past jobs read, most recent first, at most.
MAX_TITLES = 12
MAX_SKILLS = 80
# A month a date leaves out: the middle of the year.
_MID_YEAR = 6


@dataclass(frozen=True)
class PastTitle:
    title: str
    employer: str = ""
    start: tuple[int, int] | None = None  # (year, month)
    end: tuple[int, int] | None = None
    current: bool = False


@dataclass(frozen=True)
class Place:
    city: str | None = None
    region: str | None = None
    country: str | None = None  # ISO 3166 alpha-2

    @property
    def text(self) -> str:
        return ", ".join(p for p in (self.city, self.region) if p)


@dataclass(frozen=True)
class AboutMe:
    resume_id: uuid.UUID | None = None
    resume_name: str | None = None
    resume_is_master: bool = False
    resume_text: str | None = None
    past_titles: tuple[PastTitle, ...] = ()
    years_total: float | None = None
    occupations: tuple[str, ...] = ()
    # Every skill below, deduplicated (as written where the résumé writes it).
    skills: tuple[str, ...] = ()
    resume_skills: tuple[str, ...] = ()
    have: tuple[str, ...] = ()
    key_skills: tuple[str, ...] = ()
    certifications: tuple[str, ...] = ()
    place: Place = field(default_factory=Place)
    currency: str | None = None
    min_pay: int | None = None  # yearly, in min_pay_currency
    min_pay_currency: str | None = None


def _int(value) -> int | None:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _point(year, month) -> tuple[int, int] | None:
    y = _int(year)
    if y is None or not 1900 < y < 2200:
        return None
    m = _int(month)
    return (y, m if m and 1 <= m <= 12 else _MID_YEAR)


def past_titles(history: Mapping | None) -> tuple[PastTitle, ...]:
    """The résumé's jobs with a title, most recent first."""
    work = (history or {}).get("work") or []
    out: list[PastTitle] = []
    for job in work:
        if not isinstance(job, Mapping):
            continue
        title = " ".join(str(job.get("title") or "").split())[:200]
        if not title:
            continue
        out.append(
            PastTitle(
                title=title,
                employer=" ".join(str(job.get("company") or "").split())[:200],
                start=_point(job.get("start_year"), job.get("start_month")),
                end=_point(job.get("end_year"), job.get("end_month")),
                current=bool(job.get("current")),
            )
        )

    def recent(t: PastTitle) -> tuple:
        end = (9999, 12) if t.current else (t.end or t.start or (0, 0))
        return (end, t.start or (0, 0))

    return tuple(sorted(out, key=recent, reverse=True)[:MAX_TITLES])


def _months(p: tuple[int, int]) -> int:
    return p[0] * 12 + p[1] - 1


def years_total(titles: Iterable[PastTitle], today: date | None = None) -> float | None:
    """Years worked from the jobs' dates; jobs at the same time count once.
    None when no job has a start date."""
    now = today or date.today()
    spans: list[tuple[int, int]] = []
    for t in titles:
        if t.start is None:
            continue
        end = (now.year, now.month) if t.current or t.end is None else t.end
        if t.end is None and not t.current:
            end = t.start  # no end and not current: only its start is known
        a, b = _months(t.start), _months(end) + 1
        if b > a:
            spans.append((a, b))
    if not spans:
        return None
    total, last = 0, None
    for a, b in sorted(spans):
        if last is None or a > last:
            total += b - a
            last = b
        elif b > last:
            total += b - last
            last = b
    return round(total / 12, 1)


def _dedupe(*groups: Iterable[str], limit: int = MAX_SKILLS) -> tuple[str, ...]:
    out: list[str] = []
    seen: set[str] = set()
    for group in groups:
        for s in group:
            s = " ".join(str(s or "").split())
            if s and s.lower() not in seen and len(s) <= 60:
                seen.add(s.lower())
                out.append(s)
    return tuple(out[:limit])


def resume_skills(
    text: str | None, occupations: Sequence[str], listed: Iterable[str] = ()
) -> tuple[str, ...]:
    """The skills a résumé shows: its field's words it names (every field's
    hand-written words when its titles are unknown), the tech words
    ``match.py`` knows, and its skills section."""
    text = text or ""
    vocab = lookup.skills_for(occupations) if occupations else lookup.all_terms()
    field_words = [
        match.written_as(text, t) or t for t in vocab if match.mentions(text, t)
    ]
    tech = match.skills_in_resume(text, limit=40) if text.strip() else []
    return _dedupe(field_words, tech, listed)


def build(
    *,
    resume: Resume | None,
    history: Mapping | None,
    profile: ApplicationProfile | None,
    track: ResumeTrack | None = None,
    have: Iterable[str] = (),
    today: date | None = None,
) -> AboutMe:
    """About me from the rows (pure)."""
    titles = past_titles(history)
    # Every occupation each past title could be, read for skills; then the
    # one per title the user's skills fit best.
    options = [lookup.candidates(t.title) for t in titles]
    every = list(dict.fromkeys(c for codes in options for c in codes))
    text = (resume.extracted_text if resume is not None else None) or None
    listed = [s for s in (history or {}).get("skills") or [] if isinstance(s, str)]
    from_resume = resume_skills(text, every, listed)
    have_t = _dedupe(have)
    key = _dedupe((track.key_skills or []) if track is not None else [])
    mine = (*from_resume, *have_t, *key)
    codes = list(
        dict.fromkeys(c for o in options if (c := lookup.pick(o, mine)) is not None)
    )
    certs = [
        c for c in (history or {}).get("certifications") or [] if isinstance(c, str)
    ]
    # Place and pay from their one place (049 D): the profile, unless the
    # résumé type overrides the pay.
    eff = effective_settings.resolve(profile, track)
    yearly, pay_currency = eff.yearly_min_pay
    min_pay = int(yearly) if yearly else None
    own_place = (profile.search_place or None) if profile is not None else None
    country = place_mod.country_code(profile.country) if profile is not None else None
    if own_place:
        country = eff.country
    return AboutMe(
        resume_id=resume.id if resume is not None else None,
        resume_name=resume.filename if resume is not None else None,
        resume_is_master=bool(resume is not None and resume.is_master),
        resume_text=text,
        past_titles=titles,
        years_total=years_total(titles, today),
        occupations=tuple(codes),
        skills=_dedupe(from_resume, have_t, key),
        resume_skills=from_resume,
        have=have_t,
        key_skills=key,
        certifications=_dedupe(certs, limit=20),
        place=(
            Place(city=eff.place_text, country=country)
            if own_place
            else Place(
                city=(profile.city or None) if profile is not None else None,
                region=(profile.state or None) if profile is not None else None,
                country=country,
            )
        ),
        currency=place_mod.currency_of(country),
        min_pay=min_pay,
        # A type's minimum is yearly USD; the profile's carries its own.
        min_pay_currency=pay_currency if min_pay else None,
    )


async def _resume(
    db: AsyncSession, user_id: uuid.UUID, track: ResumeTrack | None
) -> Resume | None:
    if track is not None and track.resume_id is not None:
        own = await db.scalar(
            select(Resume)
            .options(defer(Resume.file_data))
            .where(Resume.id == track.resume_id, Resume.user_id == user_id)
        )
        if own is not None and (own.extracted_text or "").strip():
            return own
    return await master_profile.master_resume(db, user_id)


# Answers kept for a caller's key (a bot run): one run reads About me on
# every Job Catcher report, and its answer only changes with the résumé.
_CACHE: OrderedDict[tuple, AboutMe] = OrderedDict()
CACHE_SIZE = 64


async def about_me(
    db: AsyncSession,
    user_id: uuid.UUID,
    track: ResumeTrack | None = None,
    *,
    cache_key: object = None,
) -> AboutMe:
    """What the app knows about the user (for a résumé type, its overrides).
    With ``cache_key`` (a run id), the answer is kept for that key and the
    résumé it read, until the résumé is read again."""
    if track is not None and track.user_id != user_id:
        track = None  # never another user's type
    resume = await _resume(db, user_id, track)
    key = None
    if cache_key is not None:
        key = (
            cache_key,
            user_id,
            resume.id if resume is not None else None,
            resume.parsed_history_at if resume is not None else None,
        )
        if (hit := _CACHE.get(key)) is not None:
            _CACHE.move_to_end(key)
            return hit
    history = resume.parsed_history if resume is not None else None
    if resume is not None and history is None and (resume.extracted_text or "").strip():
        # Not read yet: read now for this answer only (the reader stores it
        # on its own schedule).
        history = await asyncio.to_thread(resume_reader.read, resume.extracted_text)
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user_id)
    )
    have = skill_inventory.have(await skill_inventory.list_skills(db, user_id))
    about = build(
        resume=resume, history=history, profile=profile, track=track, have=have
    )
    if key is not None:
        _CACHE[key] = about
        while len(_CACHE) > CACHE_SIZE:
            _CACHE.popitem(last=False)
    return about
