"""Shared know-how (spec 085 C, delivery 085-D): how a tricky box on one
hiring system is worked, learned from everyone's fill records, so the next
person's fill there takes the way that holds first.

Job Catcher's write ladder (071 A) starts every box at rung 1 ("set", as a
script does) and climbs to rung 2 ("typed", key by key like a person) only
when the page didn't keep it. On some systems a kind of box never keeps
rung 1: each fill there wastes a try. A hint says "on system S, a box of
widget W (driver D) holds when typed": Job Catcher then types it first, and
falls back to the usual ladder when it doesn't hold.

What a hint is made of, and nothing else: the system id, the widget word,
the driver id (or none) and the rung to start at. Never a host (a generic
site's host can single out a person), a meaning, a field, a label or a
value. Only "typed" is ever served: rung 3 ("trusted", Chrome's own keys)
needs the user's own "Allow typing", so it is never a starting point.

A hint is served only when:

- the switch is on (``AppSetting`` ``fill_know_how``; ON with no row since
  spec 088, the owner can turn it off),
- at least ``MIN_PEOPLE`` (3) different people had a box of that kind held
  by typing in the last ``DAYS`` (30) days, counting only accounts at least
  ``MIN_AGE_DAYS`` (7) old and not deleted (as shared meaning votes),
- at least ``MIN_SHARE`` (60%) of the held boxes of that kind needed typing,
- and the owner hasn't blocked it (Admin).

Consent: only records made while the person shared count. Job Catcher's
Settings switch "Help others fill faster" (the one shared meaning votes
obey, ``je_share_meanings_off``) is said on every record (``shared``); a
record that doesn't say True (sharing off, or a Job Catcher before 085-D
that never said) is never counted, and a person with any record made with
sharing off in the window counts for nothing at all, not even their
earlier shared records.

No echo: a box typed first because a hint said so (``hinted``) holds as
"typed" whatever the truth, so counting it would keep a hint on for ever.
Only boxes filled without a hint decide (Job Catcher holds the hints back
on some fills, ``HOLD_OUT`` in ``autofill/knowHow.js``, so there are some).

A bad hint can only cost time: the fill still reads the box back and
climbs or undoes as before (extension ``autofill/knowHow.js``).
"""

import hashlib
import json
import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.usage import AppSetting
from app.models.user import User
from app.services.fill_rules import service as fill_rules

SETTING_KEY = "fill_know_how"
DAYS = 30
MIN_PEOPLE = 3
MIN_AGE_DAYS = 7
MIN_SHARE = 0.6
# The widgets a typed start can help (the record's words for Job Catcher's
# typed kinds: text, textarea, and a spin date part).
WIDGETS = ("text", "textarea", "date")
START = "typed"
MAX_HINTS = 500
MAX_BLOCKED = 500
DRIVER = re.compile(r"^[a-z][a-z0-9_]{0,23}$")
KEY = re.compile(r"^[a-z][a-z0-9_]{0,31}:[a-z]{1,16}:([a-z][a-z0-9_]{0,23}|-)$")


def hint_key(system: str, widget: str, driver: str | None) -> str:
    """How the owner names one hint to block it."""
    return f"{system}:{widget}:{driver or '-'}"


def _clean_setting(value: object) -> dict:
    """ON with no row (spec 088: on for everyone; it was off until the owner
    turned it on); a stored row is on only when it says so. Blocked keys that
    aren't keys dropped."""
    if value is None:
        value = {"enabled": True}
    v = value if isinstance(value, dict) else {}
    blocked = v.get("blocked")
    keys = blocked if isinstance(blocked, list) else []
    return {
        "enabled": v.get("enabled") is True,
        "blocked": sorted({k for k in keys if isinstance(k, str) and KEY.match(k)})[
            :MAX_BLOCKED
        ],
    }


async def setting(db: AsyncSession) -> dict:
    row = await db.get(AppSetting, SETTING_KEY)
    return _clean_setting(row.value if row else None)


async def save_setting(
    db: AsyncSession, enabled: bool, blocked: list[str] | None = None
) -> dict:
    if blocked is None:  # not said: as it was
        blocked = (await setting(db))["blocked"]
    clean = _clean_setting({"enabled": enabled, "blocked": blocked})
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        db.add(AppSetting(key=SETTING_KEY, value=clean))
    else:
        row.value = clean
    await db.flush()
    return clean


def _systems() -> set[str]:
    """The named hiring systems (the rule map's): never ``generic``, where
    one rule would stand for every unknown site."""
    return {s.id for s in fill_rules.curated().systems}


async def tallies(db: AsyncSession, now: datetime | None = None) -> list[dict]:
    """Held boxes of the typed widgets per (system, widget, driver), with how
    many needed typing and how many different people that was. Counts only:
    who, where and what are never read out."""
    now = now or datetime.now(UTC)
    since = now - timedelta(days=DAYS)
    old_enough = now - timedelta(days=MIN_AGE_DAYS)
    # Anyone who filled with sharing off in the window: none of theirs count.
    opted_out = select(FillRecord.user_id).where(
        FillRecord.created_at >= since, FillRecord.shared.is_(False)
    )
    rows = (
        await db.execute(
            select(
                FillRecord.system,
                FillBoxOutcome.widget,
                FillBoxOutcome.driver,
                FillBoxOutcome.method,
                func.count(FillBoxOutcome.id),
                func.count(func.distinct(FillRecord.user_id)),
            )
            .join(FillRecord, FillRecord.id == FillBoxOutcome.fill_record_id)
            .join(User, User.id == FillRecord.user_id)
            .where(
                FillRecord.created_at >= since,
                FillRecord.shared.is_(True),
                FillRecord.user_id.not_in(opted_out),
                # Typed because a hint said so: the hint's own echo.
                FillBoxOutcome.hinted.is_not(True),
                FillBoxOutcome.outcome == "verified",
                FillBoxOutcome.method.is_not(None),
                FillBoxOutcome.widget.in_(WIDGETS),
                User.deleted_at.is_(None),
                User.created_at <= old_enough,
            )
            .group_by(
                FillRecord.system,
                FillBoxOutcome.widget,
                FillBoxOutcome.driver,
                FillBoxOutcome.method,
            )
        )
    ).all()
    systems = _systems()
    groups: dict[tuple[str, str, str | None], dict] = {}
    for system, widget, driver, method, boxes, people in rows:
        # Only words of Job Catcher's own vocabulary ever leave this module.
        if system not in systems or widget not in WIDGETS:
            continue
        if driver is not None and not DRIVER.match(driver):
            continue
        g = groups.setdefault(
            (system, widget, driver),
            {
                "system": system,
                "widget": widget,
                "driver": driver,
                "held": 0,
                "typed": 0,
                "people": 0,
            },
        )
        g["held"] += int(boxes)
        if method == START:
            g["typed"] += int(boxes)
            g["people"] = int(people)
    return list(groups.values())


def judge(rows: list[dict], blocked: set[str]) -> list[dict]:
    """Each tally with its verdict: served, or why not."""
    out = []
    for r in rows:
        key = hint_key(r["system"], r["widget"], r["driver"])
        share = r["typed"] / r["held"] if r["held"] else 0.0
        if key in blocked:
            why = "blocked"
        elif r["people"] < MIN_PEOPLE:
            why = "too_few"
        elif share < MIN_SHARE:
            why = "set_holds"
        else:
            why = ""
        out.append(
            {**r, "key": key, "share": round(share, 3), "served": not why, "why": why}
        )
    return out


def _order(r: dict) -> tuple:
    return (r["system"], r["widget"], r["driver"] or "")


async def build(db: AsyncSession) -> tuple[dict, str]:
    """What Job Catcher is served, and its ETag. Off: no hints at all."""
    switch = await setting(db)
    hints: list[dict] = []
    if switch["enabled"]:
        judged = judge(await tallies(db), set(switch["blocked"]))
        hints = [
            {
                "system": r["system"],
                "widget": r["widget"],
                "driver": r["driver"],
                "start": START,
            }
            for r in sorted(judged, key=_order)
            if r["served"]
        ][:MAX_HINTS]
    body = {"enabled": switch["enabled"], "hints": hints}
    raw = json.dumps(body, sort_keys=True, separators=(",", ":"))
    return body, '"' + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32] + '"'


async def admin_view(db: AsyncSession) -> dict:
    """The Admin card: the switch, the blocked hints, and every tally with
    its verdict (counts only, never who or where)."""
    switch = await setting(db)
    judged = judge(await tallies(db), set(switch["blocked"]))
    return {
        "enabled": switch["enabled"],
        "blocked": switch["blocked"],
        "min_people": MIN_PEOPLE,
        "min_share": MIN_SHARE,
        "days": DAYS,
        "hints": [
            {
                k: r[k]
                for k in (
                    "key",
                    "system",
                    "widget",
                    "driver",
                    "held",
                    "typed",
                    "people",
                    "share",
                    "served",
                    "why",
                )
            }
            for r in sorted(
                judged, key=lambda r: (not r["served"], -r["typed"], _order(r))
            )
        ][:MAX_HINTS],
    }
