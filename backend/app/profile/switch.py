"""Who the profile store serves (spec 083, research D18).

The ``AppSetting`` row ``profile_store`` holds ``{"mode": "off" | "shadow" |
"on"}``; a missing row means ``off``. A user is served by the store only
when the mode is ``on`` AND ``users.profile_store_since`` is set (the import's
apply sets it, its rollback clears it). ``shadow`` serves everyone from the
legacy code and compares the store's answer in the background (T015).
"""

from app.models.usage import AppSetting

SETTING_KEY = "profile_store"
MODES = ("off", "shadow", "on")


async def mode(db) -> str:
    row = await db.get(AppSetting, SETTING_KEY)
    value = (row.value or {}).get("mode") if row is not None else None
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
