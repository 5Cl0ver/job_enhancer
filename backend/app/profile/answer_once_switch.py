"""Answer once's switch (spec 086 A, shared switch rules of spec 086).

The ``AppSetting`` row ``answer_once`` holds ``{"mode": "off" | "pilot" |
"on", "pilot_users": [user ids], "ai": "on" | "off"}``. A missing row (or a
broken value) reads as ``on`` with ``ai: on`` (spec 088: on for everyone;
it was ``pilot``). Admin can still turn it off or back to a pilot.

``pilot`` is on for the owner (``settings.admin_email``, when set, equal to
the account's email, case and spaces aside) and for the users listed;
off for everyone else, never a shadow mode.

``ai`` lets admin stop answer once sending past wordings to the AI without
turning it off: with ``ai: off`` it gives local cards only. The AI step
also needs the person's own Smart boost (``ai_boost.is_on``).
"""

from __future__ import annotations

from app.config import settings
from app.models.usage import AppSetting

SETTING_KEY = "answer_once"
# Spec 091 FR-1005: the new learning of 0.99.0 (a typed self-ID, age-gate or
# work-status answer kept on its own catalog field). Same shape and rules:
# a missing row reads as on for everyone; admin can turn it off.
CARRY_KEY = "carry_091"
MODES = ("off", "pilot", "on")
AI_MODES = ("off", "on")
MAX_PILOT_USERS = 50
DEFAULT = {"mode": "on", "pilot_users": [], "ai": "on"}  # spec 088


def clean(value) -> dict:
    """The stored value with defaults (``matcher_switch._clean``'s way)."""
    if not isinstance(value, dict):
        return dict(DEFAULT, pilot_users=[])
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


async def setting(db, key: str = SETTING_KEY) -> dict:
    row = await db.get(AppSetting, key)
    return clean(row.value if row is not None else None)


async def set_setting(
    db, *, mode=None, pilot_users=None, ai=None, key: str = SETTING_KEY
) -> dict:
    """Change the parts given, keep the rest. The caller commits."""
    if mode is not None and mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    if ai is not None and ai not in AI_MODES:
        raise ValueError(f"ai must be one of {AI_MODES}")
    if pilot_users is not None and len(pilot_users) > MAX_PILOT_USERS:
        raise ValueError(f"at most {MAX_PILOT_USERS} pilot users")
    value = await setting(db, key)
    if mode is not None:
        value["mode"] = mode
    if pilot_users is not None:
        value["pilot_users"] = [str(u) for u in pilot_users]
    if ai is not None:
        value["ai"] = ai
    row = await db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value
    await db.flush()
    return dict(value)


def is_owner(user) -> bool:
    """The account whose email is ``settings.admin_email`` (case and spaces
    aside). Never true while no admin email is set."""
    admin = (settings.admin_email or "").strip().lower()
    email = (getattr(user, "email", None) or "").strip().lower()
    return bool(admin) and email == admin


def on_for(s: dict, user) -> bool:
    if s["mode"] == "on":
        return True
    if s["mode"] == "pilot":
        return is_owner(user) or str(user.id) in s["pilot_users"]
    return False


async def state_for(db, user, key: str = SETTING_KEY) -> dict:
    """``{"on": bool, "ai": bool}`` for this user: ``ai`` is the switch's own
    (the person's Smart boost is checked where the AI is asked)."""
    s = await setting(db, key)
    on = on_for(s, user)
    return {"on": on, "ai": on and s["ai"] == "on"}
