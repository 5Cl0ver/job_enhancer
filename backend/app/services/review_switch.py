"""Who gets Job Catcher's "Review this application" (spec 086 part C).

The ``AppSetting`` row ``review_sources`` holds ``{"mode": "off" | "pilot" |
"on", "pilot_users": [user ids], "ai": "on" | "off"}`` (the shape every 086
switch shares; C sends nothing to an AI, so it ignores ``ai``).

A missing row means ``on`` (with ``ai`` on) for everyone (spec 088; it was
``pilot``). ``pilot`` is on for the owner, the user whose email is
``settings.admin_email`` (case and spaces ignored), and the listed pilot
users; everyone else is off, never a shadow mode. A stored value that isn't
one of the modes reads as off.
"""

from typing import Literal

from app.config import settings
from app.models.usage import AppSetting

SETTING_KEY = "review_sources"
MODES = ("off", "pilot", "on")
AI_MODES = ("off", "on")
MAX_PILOT_USERS = 50
DEFAULT = {"mode": "on", "pilot_users": [], "ai": "on"}  # spec 088


def _clean(value) -> dict:
    """The stored value with defaults: no row is on for everyone (spec 088);
    a broken mode reads as off."""
    if not isinstance(value, dict):
        return dict(DEFAULT, pilot_users=[])
    mode = value.get("mode", DEFAULT["mode"])
    ai = value.get("ai", "on")
    pilot = value.get("pilot_users")
    if not isinstance(pilot, list):
        pilot = []
    return {
        "mode": mode if mode in MODES else "off",
        "pilot_users": [str(u) for u in pilot if isinstance(u, str)][:MAX_PILOT_USERS],
        "ai": ai if ai in AI_MODES else "off",
    }


async def setting(db) -> dict:
    row = await db.get(AppSetting, SETTING_KEY)
    return _clean(row.value if row is not None else None)


async def set_setting(db, *, mode=None, pilot_users=None, ai=None) -> dict:
    """Change the parts given, keep the rest. The caller checks that
    ``pilot_users`` exist."""
    if mode is not None and mode not in MODES:
        raise ValueError(f"review_sources mode must be one of {MODES}")
    if ai is not None and ai not in AI_MODES:
        raise ValueError(f"review_sources ai must be one of {AI_MODES}")
    if pilot_users is not None and len(pilot_users) > MAX_PILOT_USERS:
        raise ValueError(f"at most {MAX_PILOT_USERS} pilot users")
    value = await setting(db)
    if mode is not None:
        value["mode"] = mode
    if pilot_users is not None:
        value["pilot_users"] = [str(u) for u in pilot_users]
    if ai is not None:
        value["ai"] = ai
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        db.add(AppSetting(key=SETTING_KEY, value=value))
    else:
        row.value = value
    await db.flush()
    return dict(value)


def is_owner(user) -> bool:
    """The user whose email is ``settings.admin_email`` (trimmed, any case).
    An empty ``admin_email`` names no one."""
    owner = (settings.admin_email or "").strip().lower()
    return bool(owner) and (getattr(user, "email", "") or "").strip().lower() == owner


async def mode_for(db, user, s: dict | None = None) -> Literal["off", "on"]:
    """This user's mode. ``s``: the ``setting`` if already read."""
    s = s if s is not None else await setting(db)
    if s["mode"] == "pilot":
        return "on" if is_owner(user) or str(user.id) in s["pilot_users"] else "off"
    return "on" if s["mode"] == "on" else "off"
