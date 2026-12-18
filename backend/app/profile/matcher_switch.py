"""Who the rules matcher serves, and whether its AI fallback may run (spec
084, research D41, data-model 1.3, contracts/api.md 1.4).

The ``AppSetting`` row ``profile_matcher`` holds ``{"mode": "off" | "shadow"
| "pilot" | "on", "pilot_users": [user ids], "ai": "off" | "on"}``. A
missing row means mode ``on`` (spec 088: on for everyone) with AI ``off``;
a broken value means mode ``off`` and AI ``off``. The AI part stays off
until admin turns it on: unlike the 086/087 AI it asks with the app's key
without the person's own Smart boost.

A user's own mode (``mode_for``) is ``off`` whenever 083's store doesn't
serve them (``switch.uses_store``). Otherwise ``pilot`` gives ``on`` to the
users listed and ``shadow`` to everyone else, so the owner goes first while
everyone else sends comparison data.
"""

from typing import Literal

from app.config import settings
from app.models.usage import AppSetting
from app.profile import switch

SETTING_KEY = "profile_matcher"
MODES = ("off", "shadow", "pilot", "on")
AI_MODES = ("off", "on")
MAX_PILOT_USERS = 50

UserMode = Literal["off", "shadow", "on"]


def _clean(value) -> dict:
    """The stored value with defaults: no row is ``on`` (spec 088), anything
    unexpected reads as off."""
    if value is None:
        return {"mode": "on", "pilot_users": [], "ai": "off"}
    value = value if isinstance(value, dict) else {}
    mode = value.get("mode")
    ai = value.get("ai")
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
    ``pilot_users`` exist and that a key is set before turning ``ai`` on."""
    if mode is not None and mode not in MODES:
        raise ValueError(f"profile_matcher mode must be one of {MODES}")
    if ai is not None and ai not in AI_MODES:
        raise ValueError(f"profile_matcher ai must be one of {AI_MODES}")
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


async def mode_for(
    db, user, *, store_on: bool | None = None, s: dict | None = None
) -> UserMode:
    """The data-model 1.3 table: what this user's Job Catcher runs.
    ``store_on`` (``switch.uses_store`` for this user) and ``s`` (the
    ``setting``) when the caller already has them."""
    if store_on is None:
        store_on = await switch.uses_store(db, user)
    if not store_on:
        return "off"
    s = s if s is not None else await setting(db)
    if s["mode"] == "pilot":
        return "on" if str(user.id) in s["pilot_users"] else "shadow"
    return s["mode"]


def has_key() -> bool:
    return bool((settings.nvidia_api_key or "").strip())


_UNREAD = object()


async def key_refused(db, breaker=_UNREAD) -> bool:
    """The match breaker (``suggest.BREAKER_KEY``, its own row) is open for
    a refused key, until its ``until``. A rate limit's hold is not a
    refusal: the AI stays on and each call answers ``busy`` without sending
    (D31). ``suggest`` opens and closes the breaker. ``breaker``: the open
    breaker (``suggest.breaker``) if read."""
    from app.profile import suggest

    b = await suggest.breaker(db) if breaker is _UNREAD else breaker
    return b is not None and b.get("why") != "rate"


async def ai_for(db, s: dict | None = None, *, breaker=_UNREAD) -> Literal["off", "on"]:
    """``off`` when the matcher or its AI switch is off, no key is set, or
    the breaker is open for a refused key; ``on`` otherwise (a rate limit's
    hold included). ``s``: the ``setting`` if read; ``breaker``: the open
    breaker if read."""
    s = s if s is not None else await setting(db)
    if s["mode"] == "off" or s["ai"] != "on" or not has_key():
        return "off"
    return "off" if await key_refused(db, breaker) else "on"
