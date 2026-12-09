"""Smart boost switch (spec 049 US9, contracts/smart-boost.md).

GET/PATCH /v1/me/smart-boost. Off by default. Turning it on records when the
person agreed to what is sent to NVIDIA; turning it off stops every call at
once (``ai_boost.ask`` reads the switch before anything else).
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, StrictBool
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.user import User
from app.services import allowance

router = APIRouter()


class SmartBoostIn(BaseModel):
    model_config = {"extra": "forbid"}

    on: StrictBool


class SmartBoostOut(BaseModel):
    on: bool
    consented_at: datetime | None
    # Each helper's calls left today: titles, look, answer, reword, suggest.
    caps_left: dict[str, int]
    # False when the server has no AI key: the switch is shown greyed.
    available: bool


async def _out(db: AsyncSession, user: User) -> SmartBoostOut:
    left = await allowance.boost_left(db, user)
    return SmartBoostOut(
        on=bool(user.smart_boost),
        consented_at=user.smart_boost_consented_at,
        caps_left={k.removeprefix("boost_"): v for k, v in left.items()},
        available=bool(settings.nvidia_api_key.strip()),
    )


@router.get("/smart-boost", response_model=SmartBoostOut)
async def get_smart_boost(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SmartBoostOut:
    return await _out(db, user)


@router.patch("/smart-boost", response_model=SmartBoostOut)
async def set_smart_boost(
    data: SmartBoostIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SmartBoostOut:
    if data.on and not user.smart_boost:
        user.smart_boost_consented_at = datetime.now(UTC)
    elif not data.on:
        user.smart_boost_consented_at = None
    user.smart_boost = data.on
    await db.commit()
    await db.refresh(user)
    return await _out(db, user)
