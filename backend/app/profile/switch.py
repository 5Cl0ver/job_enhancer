"""Who the profile store serves (spec 083, research D18).

The ``AppSetting`` row ``profile_store`` holds ``{"mode": "off" | "shadow" |
"on"}``; a missing row means ``on`` (spec 088: on for everyone; admin can
still turn it off, and a stored value that isn't a mode reads as ``off``).
A user is served by the store only
when the mode is ``on`` AND ``users.profile_store_since`` is set (the import's
apply sets it, its rollback clears it). ``shadow`` serves everyone from the
legacy code and compares the store's answer in the background (T015).
"""

import logging

from fastapi import Request

from app.models.usage import AppSetting

log = logging.getLogger(__name__)

SETTING_KEY = "profile_store"
MODES = ("off", "shadow", "on")


async def mode(db) -> str:
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        return "on"  # spec 088: on for everyone unless admin turned it off
    value = (row.value or {}).get("mode") if isinstance(row.value, dict) else None
    return value if value in MODES else "off"


async def set_mode(db, value: str) -> str:
    if value not in MODES:
        raise ValueError(f"profile_store mode must be one of {MODES}")
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        db.add(AppSetting(key=SETTING_KEY, value={"mode": value}))
    else:
        row.value = {"mode": value}
    await db.flush()
    return value


async def uses_store(db, user) -> bool:
    if user is None or getattr(user, "profile_store_since", None) is None:
        return False
    return await mode(db) == "on"


async def shadowing(db, user) -> bool:
    """Shadow mode for a user whose data has moved: the store's answer is
    worked out after the legacy one and compared, never served (T015).
    Users not moved yet have nothing in the store to compare."""
    if user is None or getattr(user, "profile_store_since", None) is None:
        return False
    return await mode(db) == "shadow"


def _diff(a, b, path: str = "") -> list[str]:
    """The keys (paths) where two JSON-like values differ."""
    if isinstance(a, dict) and isinstance(b, dict):
        out: list[str] = []
        for k in sorted(set(a) | set(b), key=str):
            out += _diff(a.get(k), b.get(k), f"{path}.{k}" if path else str(k))
        return out
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        out = []
        for i, (x, y) in enumerate(zip(a, b, strict=True)):
            out += _diff(x, y, f"{path}[{i}]")
        return out
    return [] if a == b else [path or "(value)"]


def compare(what: str, user_id, legacy_value, store_value) -> list[str]:
    """Log where the store path differs from the legacy one: key paths only,
    never a value (FR-007)."""
    keys = _diff(legacy_value, store_value)
    if keys:
        log.info("profile shadow %s for %s differs at %s", what, user_id, keys[:50])
    return keys


def source_of(request: Request) -> str:
    """``form`` for a save through Job Catcher's pass (typed on a page),
    ``you`` from the app (research D14)."""
    from app.services.extension_connect import TOKEN_PREFIX

    auth = (request.headers.get("authorization") or "") if request else ""
    token = auth.split(" ", 1)[1] if " " in auth else ""
    return "form" if token.startswith(TOKEN_PREFIX) else "you"
