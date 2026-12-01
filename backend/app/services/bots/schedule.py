"""When a bot runs by itself (spec 046, FR-001). Pure: no database.

A schedule is ``{"mode": "off" | "daily" | "weekdays", "time": "HH:MM",
"tz": "<IANA zone>"}``. A bot is due when its latest scheduled time has
passed and it hasn't run for that time yet. Times missed while the server
slept come down to the latest one: it runs once on wake, never once per
missed time. A time before the schedule was set is never due.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

OFF, DAILY, WEEKDAYS = "off", "daily", "weekdays"
MODES = (OFF, DAILY, WEEKDAYS)
_TIME = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
DEFAULT_TIME = "08:00"
DEFAULT_TZ = "UTC"


def zone(name: str | None) -> ZoneInfo | None:
    try:
        return ZoneInfo(str(name or ""))
    except (ZoneInfoNotFoundError, ValueError):
        return None


def parse_time(value: str | None) -> time | None:
    m = _TIME.match(str(value or ""))
    return time(int(m.group(1)), int(m.group(2))) if m else None


def clean(schedule: dict | None) -> dict:
    """A schedule with every part valid; raises ValueError naming the bad
    part (the API turns it into a 422)."""
    s = dict(schedule or {})
    mode = str(s.get("mode") or OFF)
    if mode not in MODES:
        raise ValueError("Schedule must be off, daily or weekdays")
    if mode == OFF:
        return {"mode": OFF}
    at = str(s.get("time") or DEFAULT_TIME)
    if parse_time(at) is None:
        raise ValueError("Schedule time must be HH:MM, 24-hour")
    tz = str(s.get("tz") or DEFAULT_TZ)
    if zone(tz) is None:
        raise ValueError("Unknown time zone")
    return {"mode": mode, "time": at, "tz": tz}


def _runs_on(mode: str, day: datetime) -> bool:
    return mode == DAILY or (mode == WEEKDAYS and day.weekday() < 5)


def latest_slot(schedule: dict | None, now: datetime) -> datetime | None:
    """The latest scheduled time at or before ``now`` (UTC), or None."""
    s = schedule or {}
    mode = s.get("mode")
    at, tz = parse_time(s.get("time")), zone(s.get("tz") or DEFAULT_TZ)
    if mode not in (DAILY, WEEKDAYS) or at is None or tz is None:
        return None
    local = now.astimezone(tz)
    for back in range(8):
        day = (local - timedelta(days=back)).date()
        slot = datetime.combine(day, at, tzinfo=tz)
        if slot <= local and _runs_on(mode, slot):
            return slot.astimezone(UTC)
    return None


def next_slot(schedule: dict | None, now: datetime) -> datetime | None:
    """The next scheduled time after ``now`` (UTC), or None."""
    s = schedule or {}
    mode = s.get("mode")
    at, tz = parse_time(s.get("time")), zone(s.get("tz") or DEFAULT_TZ)
    if mode not in (DAILY, WEEKDAYS) or at is None or tz is None:
        return None
    local = now.astimezone(tz)
    for later in range(8):
        day = (local + timedelta(days=later)).date()
        slot = datetime.combine(day, at, tzinfo=tz)
        if slot > local and _runs_on(mode, slot):
            return slot.astimezone(UTC)
    return None


def due(
    schedule: dict | None,
    now: datetime,
    *,
    paused: bool = False,
    last_scheduled_for: datetime | None = None,
    since: datetime | None = None,
) -> datetime | None:
    """The scheduled time to run for now, or None. ``since``: when the
    schedule was set (an earlier time is never due)."""
    if paused:
        return None
    slot = latest_slot(schedule, now)
    if slot is None:
        return None
    if last_scheduled_for is not None and _utc(last_scheduled_for) >= slot:
        return None
    if since is not None and _utc(since) > slot:
        return None
    return slot


def _utc(dt: datetime) -> datetime:
    """SQLite hands back naive times: they're UTC."""
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
