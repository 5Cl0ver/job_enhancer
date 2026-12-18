"""Who gets "Write it for me" (spec 086 B): the essay drafts switch.

The ``AppSetting`` row ``essay_drafts`` holds ``{"mode": "off" | "pilot" |
"on", "pilot_users": [user ids], "ai": "on" | "off"}``. A missing row (or a
broken value) reads as mode ``on`` with ``ai`` on (spec 088: on for
everyone; it was ``pilot``). Admin can still turn it off or back to a pilot.

``pilot`` is on for the owner (``settings.admin_email``, set, equal to the
account's email once both are trimmed and lowercased) and for the user ids
in ``pilot_users``; for everyone else it is OFF (never a shadow mode).
``ai`` off stops the AI call without hiding the switch's own state. The AI
step also needs the person's own Smart boost (``ai_boost.is_on``): the
route checks that.
"""

from typing import Literal

from app.config import settings
from app.models.usage import AppSetting

SETTING_KEY = "essay_drafts"
MODES = ("off", "pilot", "on")
AI_MODES = ("off", "on")
MAX_PILOT_USERS = 50
DEFAULT = {"mode": "on", "pilot_users": [], "ai": "on"}  # spec 088


def _clean(value) -> dict:
    """The stored value with defaults. No row (``None``) is the default:
    on, AI on (spec 088). A broken part reads as its default."""
    if not isinstance(value, dict):
        return {**DEFAULT, "pilot_users": []}
    mode = value.get("mode")
    ai = value.get("ai")
    pilot = value.get("pilot_users")
    if not isinstance(pilot, list):
        pilot = []
    return {
        "mode": mode if mode in MODES else DEFAULT["mode"],
        "pilot_users": [str(u) for u in pilot if isinstance(u, str)][:MAX_PILOT_USERS],
        "ai": ai if ai in AI_MODES else DEFAULT["ai"],
    }


async def setting(db) -> dict:
    row = await db.get(AppSetting, SETTING_KEY)
    return _clean(row.value if row is not None else None)


async def set_setting(db, *, mode=None, pilot_users=None, ai=None) -> dict:
    """Change the parts given, keep the rest."""
    if mode is not None and mode not in MODES:
        raise ValueError(f"essay_drafts mode must be one of {MODES}")
    if ai is not None and ai not in AI_MODES:
        raise ValueError(f"essay_drafts ai must be one of {AI_MODES}")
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
    """The account whose email is the server's ``admin_email`` (both
    trimmed and lowercased). An unset ``admin_email`` is nobody."""
    owner = (settings.admin_email or "").strip().lower()
    mine = (getattr(user, "email", None) or "").strip().lower()
    return bool(owner) and owner == mine


def on_for_setting(s: dict, user) -> bool:
    if s["mode"] == "on":
        return True
    if s["mode"] == "pilot":
        return is_owner(user) or str(user.id) in s["pilot_users"]
    return False


async def mode_for(db, user, s: dict | None = None) -> Literal["off", "on"]:
    s = s if s is not None else await setting(db)
    return "on" if on_for_setting(s, user) else "off"


async def ai_on(db, s: dict | None = None) -> bool:
    """The switch's own AI part (the person's Smart boost is checked apart)."""
    s = s if s is not None else await setting(db)
    return s["ai"] == "on"
