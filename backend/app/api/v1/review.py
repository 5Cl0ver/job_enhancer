"""Job Catcher's "Review this application" switch (spec 086 part C).

``GET /v1/review/switch``: whether this user's Job Catcher keeps the
application's review log (asked once by its background, then cached); the
admin also gets the stored setting. ``PUT``: the admin changes it. The log
itself never leaves the user's browser: nothing else is stored here.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass, require_admin
from app.models.user import User
from app.services import review_switch

router = APIRouter()


class ReviewSwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(
        None, max_length=review_switch.MAX_PILOT_USERS
    )
    ai: Literal["off", "on"] | None = None


@router.get("/switch")
async def get_switch(
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    s = await review_switch.setting(db)
    out: dict = {"on": await review_switch.mode_for(db, user, s) == "on"}
    if user.role == "admin":
        out["setting"] = s
    return out


@router.put("/switch")
async def put_switch(
    body: ReviewSwitchIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Change the mode, the pilot users or ``ai``. Every Job Catcher picks
    it up within 30 minutes (its cached answer)."""
    pilot = None
    if body.pilot_users is not None:
        pilot = list(dict.fromkeys(body.pilot_users))
        found = set(
            await db.scalars(
                select(User.id).where(User.id.in_(pilot), User.deleted_at.is_(None))
            )
        )
        if len(found) != len(pilot):
            raise HTTPException(status_code=422, detail={"code": "UNKNOWN_USER"})
    setting = await review_switch.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        ai=body.ai,
    )
    await db.commit()
    return {"setting": setting}
