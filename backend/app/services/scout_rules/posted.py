"""How many days ago a job was posted, from what a row shows: a number of
days, a date, or words ("Just posted", "3 days ago", "30+ days ago",
"vor 2 Tagen", "il y a 3 jours", "hace 5 días"). None when it can't tell."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime

from app.services.scout_rules.text import fold

_NOW_WORDS = re.compile(
    r"\b(?:just posted|just now|today|new|heute|aujourd hui|hoy|nuevo|neu|nouveau"
    r"|active today|posted today|moments? ago)\b"
)
_YESTERDAY = re.compile(r"\b(?:yesterday|gestern|hier|ayer)\b")
_AGO = re.compile(
    r"(\d{1,3})\s*\+?\s*(minutes?|mins?|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?"
    r"|mos?|stunden?|tagen?|wochen?|monaten?|heures?|jours?|semaines?|mois|horas?"
    r"|d[ií]as|dias|semanas?|meses?|mes)\b"
)
_UNIT_DAYS = {
    "minute": 0, "min": 0, "hour": 0, "hr": 0, "h": 0, "stunde": 0, "heure": 0,
    "hora": 0, "day": 1, "d": 1, "tag": 1, "jour": 1, "dia": 1, "week": 7, "wk": 7,
    "w": 7, "woche": 7, "semaine": 7, "semana": 7, "month": 30, "mo": 30,
    "monat": 30, "mois": 30, "mes": 30,
}  # fmt: skip


def _unit(word: str) -> int | None:
    w = word.lower()
    for key in sorted(_UNIT_DAYS, key=len, reverse=True):
        if w.startswith(key):
            return _UNIT_DAYS[key]
    return None


def days_ago(posted, today: date | None = None) -> int | None:
    if posted is None or posted == "":
        return None
    if isinstance(posted, bool):
        return None
    if isinstance(posted, int | float):
        return max(0, int(posted))
    now = today or datetime.now(UTC).date()
    if isinstance(posted, datetime):
        return max(0, (now - posted.date()).days)
    if isinstance(posted, date):
        return max(0, (now - posted).days)
    text = fold(str(posted))
    m = _AGO.search(text)
    if m:
        unit = _unit(m.group(2))
        if unit is not None:
            return int(m.group(1)) * unit
    if _YESTERDAY.search(text):
        return 1
    if _NOW_WORDS.search(text):
        return 0
    try:
        return max(0, (now - date.fromisoformat(str(posted).strip()[:10])).days)
    except ValueError:
        return None
