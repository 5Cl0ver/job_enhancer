"""Each setting in one place (spec 049 D, FR-001 / SC-005).

The profile ("Me") owns minimum pay, where I want to work (place, radius,
remote), avoid words, skipped companies and skills. A résumé type and a bot
hold only **overrides**; null means "use the profile". Every consumer — bots,
Claude Scout, scoring, Apply for me and Claude's profile text — reads the
result of :func:`effective_settings`, never the raw columns.

Precedence:

- minimum pay: bot → résumé type → profile. A bot's ``{"amount": 0}`` or a
  type's ``0`` means "no minimum here". A type's minimum is yearly USD (its
  old unit); the profile's and a bot's carry their own currency and period.
- place, radius, remote: bot → profile. A bot's ``{"anywhere": true}`` place
  and ``0`` radius mean "none for this bot". The profile's place is its own
  ``search_place``, else the address (city, state, country).
- avoid words: profile + type + bot (each adds); skipped companies: profile +
  bot.
- skills: the type's key skills first (extra emphasis), then "Skills I have"
  (have / some).

``resolve`` is pure (rows in, :class:`Effective` out); ``effective_settings``
loads the rows.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.application_profile import ApplicationProfile
from app.models.skill_inventory import SkillInventory
from app.services.bots.config import PER_YEAR, yearly
from app.services.scout_rules.place import _tables as _place_tables
from app.services.scout_rules.place import currency_of, search_place
from app.services.scout_rules.text import fold

PROFILE, TYPE, BOT = "profile", "type", "bot"
REMOTE_RULES = ("any", "only", "no")
PERIODS = tuple(PER_YEAR)
MAX_WORDS = 30
MAX_COMPANIES = 100
MAX_SKILLS = 60


@dataclass(frozen=True)
class Effective:
    """What a bot, a résumé type or the profile alone really uses, and where
    each value came from (``*_from``: "profile", "type" or "bot")."""

    min_pay: dict | None = None
    min_pay_from: str = PROFILE
    place: dict | None = None
    place_from: str = PROFILE
    radius: int | None = None
    radius_unit: str = "mi"
    radius_from: str = PROFILE
    remote: str = "any"
    remote_from: str = PROFILE
    avoid_words: list[str] = field(default_factory=list)
    skip_companies: list[str] = field(default_factory=list)
    skills: list[str] = field(default_factory=list)
    years: int | None = None
    # The profile's own country, whatever place is used (spec 082 R3).
    home_country: str | None = None

    @property
    def yearly_min_pay(self) -> tuple[float | None, str | None]:
        """(yearly amount, currency); (None, None) when there's no minimum."""
        return yearly(self.min_pay)

    @property
    def place_text(self) -> str | None:
        return place_text(self.place)

    @property
    def country(self) -> str | None:
        c = str((self.place or {}).get("country") or "").strip().upper()
        return c or None

    @property
    def search_country(self) -> str | None:
        """The country a search with a place judges jobs' places by (spec 082
        R3): the place's own, else read from its words ("Hillsboro, OR"), else
        the profile's. None with no place (anywhere)."""
        if self.country:
            return self.country
        text = self.place_text
        if not text:
            return None
        return search_place(text).country or self.home_country

    def as_dict(self) -> dict:
        out = asdict(self)
        out["place_text"] = self.place_text
        out["search_country"] = self.search_country
        return out


# --------------------------------------------------------------------------- #
# Small pure helpers
# --------------------------------------------------------------------------- #
def clean_pay(raw: Any) -> dict | None:
    """{"amount", "currency", "period"} made safe; None when it isn't one."""
    if not isinstance(raw, dict):
        return None
    try:
        amount = float(raw.get("amount") or 0)
    except (TypeError, ValueError):
        return None
    if amount != amount or amount < 0:
        return None
    currency = str(raw.get("currency") or "USD").strip().upper()[:3] or "USD"
    period = str(raw.get("period") or "year")
    return {
        "amount": amount,
        "currency": currency,
        "period": period if period in PERIODS else "year",
    }


def country_code(name: str | None) -> str | None:
    """ "United States" / "usa" / "US" → "US"; unknown → None."""
    text = " ".join(str(name or "").split())
    if not text:
        return None
    tables = _place_tables()
    if len(text) == 2 and text.upper() in tables["codes"]:
        return text.upper()
    return tables["countries"].get(fold(text))


def place_text(place: dict | None) -> str | None:
    p = place or {}
    if p.get("anywhere"):
        return None
    text = " ".join(str(p.get("text") or "").split())
    if not text:
        text = ", ".join(str(p[k]) for k in ("city", "region") if p.get(k))
    return text[:120] or None


def address_place(profile: Any) -> dict | None:
    """The address as a place: {"text": "City, State", "country": "US"}."""
    if profile is None:
        return None
    text = ", ".join(
        " ".join(str(v).split())
        for v in (getattr(profile, "city", None), getattr(profile, "state", None))
        if v and str(v).strip()
    )
    country = country_code(getattr(profile, "country", None))
    out = {k: v for k, v in (("text", text), ("country", country)) if v}
    return out or None


def profile_place(profile: Any) -> dict | None:
    own = getattr(profile, "search_place", None) if profile is not None else None
    if isinstance(own, dict) and (own.get("text") or own.get("country")):
        return {k: own[k] for k in ("text", "country", "region", "city") if own.get(k)}
    return address_place(profile)


def _words(*lists: Any, cap: int) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for items in lists:
        for raw in items or []:
            word = " ".join(str(raw).split())
            key = fold(word)
            if key and key not in seen:
                seen.add(key)
                out.append(word)
    return out[:cap]


def years_from_history(history: Any, today: date | None = None) -> int | None:
    """Whole years worked from a résumé's dated jobs: About me's count (049 B,
    overlaps counted once), rounded down."""
    from app.services.about_me import past_titles, years_total

    total = years_total(
        past_titles(history if isinstance(history, dict) else None), today
    )
    return int(total) if total is not None else None


# --------------------------------------------------------------------------- #
# The resolver
# --------------------------------------------------------------------------- #
def resolve(
    profile: Any = None,
    track: Any = None,
    bot: Any = None,
    *,
    skills: list[str] | tuple[str, ...] = (),
    years: int | None = None,
) -> Effective:
    """Pure: the profile, a résumé type's and a bot's overrides → what they
    use. Any of them may be None; rows or simple namespaces both work."""
    get = getattr

    # Minimum pay: bot → type → profile.
    pay, pay_from = clean_pay(get(profile, "min_pay", None)), PROFILE
    if track is not None and get(track, "min_pay", None) is not None:
        amount = int(get(track, "min_pay") or 0)
        pay, pay_from = (
            {"amount": amount, "currency": "USD", "period": "year"},
            TYPE,
        )
    if bot is not None and get(bot, "min_pay", None) is not None:
        pay, pay_from = clean_pay(get(bot, "min_pay")), BOT
    if pay is not None and pay["amount"] <= 0:
        pay = None  # "no minimum here"

    # Place, radius, remote: bot → profile.
    place, place_from = profile_place(profile), PROFILE
    if bot is not None and get(bot, "place", None) is not None:
        own = dict(get(bot, "place") or {})
        place = None if own.get("anywhere") else own or None
        place_from = BOT
    radius = get(profile, "search_radius", None) if profile is not None else None
    unit = (get(profile, "search_radius_unit", None) if profile else None) or "mi"
    radius_from = PROFILE
    if bot is not None and get(bot, "radius", None) is not None:
        radius, unit, radius_from = (
            int(get(bot, "radius") or 0),
            get(bot, "radius_unit", None) or "mi",
            BOT,
        )
    remote = (get(profile, "remote_rule", None) if profile else None) or "any"
    remote_from = PROFILE
    if bot is not None and get(bot, "remote", None) is not None:
        remote, remote_from = get(bot, "remote"), BOT
    if remote not in REMOTE_RULES:
        remote = "any"

    # Lists add up.
    skip = (get(track, "skip_rules", None) or {}) if track is not None else {}
    rules = (get(bot, "rules", None) or {}) if bot is not None else {}
    avoid = _words(
        get(profile, "avoid_words", None) if profile is not None else None,
        skip.get("exclude") if isinstance(skip, dict) else None,
        rules.get("exclude") if isinstance(rules, dict) else None,
        cap=MAX_WORDS * 3,
    )
    # Words let through for this bot only ("Stop leaving out …").
    allowed = {
        fold(w) for w in (rules.get("allow") if isinstance(rules, dict) else None) or []
    }
    if allowed:
        avoid = [w for w in avoid if fold(w) not in allowed]
    companies = _words(
        get(profile, "skip_companies", None) if profile is not None else None,
        rules.get("skip_companies") if isinstance(rules, dict) else None,
        cap=MAX_COMPANIES * 2,
    )
    own_skills = get(track, "key_skills", None) if track is not None else None
    if track is not None and get(track, "years", None) is not None:
        years = get(track, "years")

    return Effective(
        min_pay=pay,
        min_pay_from=pay_from,
        place=place,
        place_from=place_from,
        radius=radius or None,
        radius_unit=unit if unit in ("mi", "km") else "mi",
        radius_from=radius_from,
        remote=remote,
        remote_from=remote_from,
        avoid_words=avoid,
        skip_companies=companies,
        skills=_words(own_skills, skills, cap=MAX_SKILLS),
        years=years,
        home_country=home_country(profile),
    )


def home_country(profile: Any) -> str | None:
    """The profile's own country as an ISO code (spec 082 R3): its search
    place's, else its address's. None when the profile searches anywhere
    (``{"anywhere": true}``): searches then keep to no country."""
    own = getattr(profile, "search_place", None) if profile is not None else None
    if isinstance(own, dict) and own.get("anywhere"):
        return None
    for place in (profile_place(profile), address_place(profile)):
        code = country_code((place or {}).get("country"))
        if code:
            return code
    return None


_PERIOD_WORD = {
    "hour": "an hour",
    "day": "a day",
    "week": "a week",
    "month": "a month",
    "year": "a year",
}


def pay_words(pay: dict | None) -> str | None:
    """{"amount": 50000, "currency": "EUR", "period": "year"} → "50,000 EUR a
    year"; None when there's no minimum."""
    pay = clean_pay(pay)
    if not pay or pay["amount"] <= 0:
        return None
    amount = pay["amount"]
    text = f"{amount:,.2f}".rstrip("0").rstrip(".")
    return f"{text} {pay['currency']} {_PERIOD_WORD[pay['period']]}"


def where_words(eff: Effective) -> str | None:
    """ "Denver, CO (US), within 25 mi, or remote" — or "Remote only"; None
    when nothing is set."""
    if eff.remote == "only":
        return "Remote only"
    place = eff.place_text
    if not place and not eff.country:
        return "Anywhere, on-site only" if eff.remote == "no" else None
    text = place or ""
    if eff.country:
        text = f"{text} ({eff.country})" if text else eff.country
    if eff.radius:
        text += f", within {eff.radius} {eff.radius_unit}"
    text += ", on-site only" if eff.remote == "no" else ", or remote"
    return text


def default_currency(profile: Any) -> str:
    """The profile's money: its minimum's currency, else its country's."""
    pay = clean_pay(getattr(profile, "min_pay", None)) if profile else None
    if pay:
        return pay["currency"]
    place = profile_place(profile)
    return currency_of((place or {}).get("country")) or "USD"


async def load_profile(
    db: AsyncSession, user_id: uuid.UUID
) -> ApplicationProfile | None:
    """The profile row, or the same shape from the career profile store when
    it serves the user (spec 083, R8): every search caller reads it here."""
    from app.profile.read import legacy_profile

    return await legacy_profile(db, user_id)


async def my_skills(db: AsyncSession, user_id: uuid.UUID) -> list[str]:
    """ "Skills I have" answered have or some, A to Z."""
    rows = await db.scalars(
        select(SkillInventory.skill)
        .where(
            SkillInventory.user_id == user_id,
            SkillInventory.level.in_(("have", "some")),
        )
        .order_by(SkillInventory.skill)
    )
    return list(rows)


async def effective_settings(
    db: AsyncSession,
    user_id: uuid.UUID,
    track: Any = None,
    bot: Any = None,
    *,
    profile: ApplicationProfile | None = None,
    about: bool = False,
) -> Effective:
    """What ``track`` / ``bot`` (or the profile alone) really use. ``about``
    also reads skills and years (an extra query or two)."""
    if profile is None:
        profile = await load_profile(db, user_id)
    skills: list[str] = []
    years = None
    if about:
        from app.services.master_profile import master_resume

        skills = await my_skills(db, user_id)
        resume = await master_resume(db, user_id)
        years = years_from_history(resume.parsed_history) if resume else None
    return resolve(profile, track, bot, skills=skills, years=years)
