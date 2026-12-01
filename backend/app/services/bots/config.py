"""A bot's settings made safe (spec 046, FR-001/011): limits clamped to safe
ranges, sources with LinkedIn off unless the user turned it on, pay made
yearly. Pure.
"""

from __future__ import annotations

from app.models.bots import BOARDS, DEFAULT_SOURCES, FEEDS, LOCAL, SOURCE_ORDER

# Per site: (default, lowest, highest).
LIMIT_RANGES = {
    # Company feeds read per run.
    "companies_per_run": (25, 1, 60),
    # Board postings opened per day, and results pages read per run.
    "postings_per_day": (40, 0, 80),
    "pages_per_run": (3, 1, 5),
    # The browser's waits between pages and between postings (046 C).
    "min_wait_ms_page": (8000, 5000, 60000),
    "min_wait_ms_posting": (6000, 4000, 60000),
}
# LinkedIn stays well under the others.
LINKEDIN_RANGES = {"postings_per_day": (20, 0, 30), "pages_per_run": (2, 1, 3)}
# Local companies' own sites are visited a few pages each: fewer per run.
LOCAL_RANGES = {"companies_per_run": (10, 1, 25)}
SITE_KEYS = {
    FEEDS: ("companies_per_run",),
    "apis": (),
    LOCAL: ("companies_per_run",),
    **{
        site: (
            "postings_per_day",
            "pages_per_run",
            "min_wait_ms_page",
            "min_wait_ms_posting",
        )
        for site in BOARDS
    },
}
MAX_TITLES = 10
MAX_RADIUS = {"mi": 300, "km": 500}
POSTED_RANGE = (1, 60)
KM_PER_MILE = 1.609344
PER_YEAR = {"hour": 2080, "day": 260, "week": 52, "month": 12, "year": 1}
# The bar a bot's results are grouped against (best / possible / long shot).
MIN_FIT = 6


def _range(site: str, key: str) -> tuple[int, int, int]:
    if site == "linkedin" and key in LINKEDIN_RANGES:
        return LINKEDIN_RANGES[key]
    if site == LOCAL and key in LOCAL_RANGES:
        return LOCAL_RANGES[key]
    return LIMIT_RANGES[key]


def clamp(value, low: int, high: int, default: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, n))


def limits(raw: dict | None) -> dict:
    """Every site's limits, each clamped into its safe range."""
    raw = dict(raw or {})
    out: dict[str, dict[str, int]] = {}
    for site, keys in SITE_KEYS.items():
        given = raw.get(site) if isinstance(raw.get(site), dict) else {}
        site_out = {}
        for key in keys:
            default, low, high = _range(site, key)
            site_out[key] = clamp(given.get(key, default), low, high, default)
        if site_out:
            out[site] = site_out
    return out


def sources(raw: dict | None, *, current: dict | None = None) -> dict:
    """On/off per source, every source named. LinkedIn is never switched on
    here: only ``turn_on_linkedin`` does that, with the user's own say."""
    base = {**DEFAULT_SOURCES, **dict(current or {})}
    for key in SOURCE_ORDER:
        if raw and key in raw and key != "linkedin":
            base[key] = bool(raw[key])
    if raw and raw.get("linkedin") is False:
        base["linkedin"] = False
    return {k: bool(base.get(k)) for k in SOURCE_ORDER}


def yearly(min_pay: dict | None) -> tuple[float | None, str | None]:
    """(yearly amount, currency) from {"amount", "currency", "period"}."""
    if not min_pay:
        return None, None
    try:
        amount = float(min_pay.get("amount") or 0)
    except (TypeError, ValueError):
        return None, None
    if amount <= 0:
        return None, None
    per = PER_YEAR.get(str(min_pay.get("period") or "year"), 1)
    currency = str(min_pay.get("currency") or "").upper() or None
    return round(amount * per), currency


def radius_miles(radius: int | None, unit: str) -> int | None:
    if not radius:
        return None
    return max(1, round(radius / KM_PER_MILE)) if unit == "km" else int(radius)
