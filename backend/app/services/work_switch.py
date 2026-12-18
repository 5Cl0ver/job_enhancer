"""Who gets Job Catcher's work-experience handling (spec 085 part C).

The ``AppSetting`` row ``work_experience`` holds ``{"mode": "off" | "pilot"
| "on", "pilot_users": [user ids]}``. A missing row means ``on`` for
everyone (spec 088); a broken value means ``off``: Job Catcher fills past
jobs exactly as before 085.

With a user's mode ``on``, Job Catcher asks once per application which
job's résumé fills it (the tied job pre-selected, one tap), never fills a
job's rows or files before that tap, and asks "Reason for leaving",
"Supervisor" and "May we contact?" once per past job, keeping each answer
for that job only (``work_follow_ups``). ``pilot`` gives ``on`` to the
listed users and ``off`` to everyone else.
"""

from typing import Literal

from app.models.usage import AppSetting

SETTING_KEY = "work_experience"
MODES = ("off", "pilot", "on")
MAX_PILOT_USERS = 50


def _clean(value) -> dict:
    """The stored value with defaults: no row is ``on`` (spec 088), anything
    unexpected reads as off."""
    if value is None:
        return {"mode": "on", "pilot_users": []}
    value = value if isinstance(value, dict) else {}
    mode = value.get("mode")
    pilot = value.get("pilot_users")
    if not isinstance(pilot, list):
        pilot = []
    return {
        "mode": mode if mode in MODES else "off",
        "pilot_users": [str(u) for u in pilot if isinstance(u, str)][:MAX_PILOT_USERS],
    }


async def setting(db) -> dict:
    row = await db.get(AppSetting, SETTING_KEY)
    return _clean(row.value if row is not None else None)


async def set_setting(db, *, mode=None, pilot_users=None) -> dict:
    """Change the parts given, keep the rest. The caller checks that
    ``pilot_users`` exist."""
    if mode is not None and mode not in MODES:
        raise ValueError(f"work_experience mode must be one of {MODES}")
    if pilot_users is not None and len(pilot_users) > MAX_PILOT_USERS:
        raise ValueError(f"at most {MAX_PILOT_USERS} pilot users")
    value = await setting(db)
    if mode is not None:
        value["mode"] = mode
    if pilot_users is not None:
        value["pilot_users"] = [str(u) for u in pilot_users]
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        db.add(AppSetting(key=SETTING_KEY, value=value))
    else:
        row.value = value
    await db.flush()
    return dict(value)


async def mode_for(db, user, s: dict | None = None) -> Literal["off", "on"]:
    """This user's mode. ``s``: the ``setting`` if already read."""
    s = s if s is not None else await setting(db)
    if s["mode"] == "pilot":
        return "on" if str(user.id) in s["pilot_users"] else "off"
    return "on" if s["mode"] == "on" else "off"
