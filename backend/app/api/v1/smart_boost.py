"""Smart boost switch (spec 049 US9, contracts/smart-boost.md).

GET/PATCH /v1/me/smart-boost. Off by default. Turning it on records when the
person agreed to what is sent to NVIDIA; turning it off stops every call at
once (``ai_boost.ask`` reads the switch before anything else).

The account's other opt-in, "Job boards in your browser" (spec 082), is read
and written here too: ``browser_boards`` and its one-time note.
"""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, StrictBool, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.user import User
from app.services import allowance
from app.services.bots import engine as bot_engine

router = APIRouter()


class SmartBoostIn(BaseModel):
    model_config = {"extra": "forbid"}

    # Each part is optional: only what's sent changes.
    on: StrictBool | None = None
    # Job boards in your browser (spec 082). Touching it clears the note.
    browser_boards: StrictBool | None = None
    # false = the one-time note was dismissed.
    browser_boards_notice: Literal[False] | None = None

    @model_validator(mode="after")
    def _something(self) -> "SmartBoostIn":
        if not self.model_fields_set:
            raise ValueError("nothing to change")
        # Sent but empty is a mistake, never "leave it as it is".
        if any(getattr(self, f) is None for f in self.model_fields_set):
            raise ValueError("a value can't be null")
        return self


class SmartBoostOut(BaseModel):
    on: bool
    consented_at: datetime | None
    # Each helper's calls left today: titles, look, answer, reword, suggest,
    # letter.
    caps_left: dict[str, int]
    # Each helper's calls a day, so the app can say "2 of 3 AI letters left
    # today" before the last one is used (spec 069 B).
    caps: dict[str, int]
    # The owner is counted, never stopped: no "left today" for them.
    exempt: bool
    # Letter drafts also need the server's AI writing on (settings).
    writing_on: bool
    # False when the server has no AI key: the switch is shown greyed.
    available: bool
    # Job boards in your browser (spec 082), off by default ...
    browser_boards: bool = False
    # ... and its one-time "now off" note, for accounts whose bots used them.
    browser_boards_notice: bool = False


async def _out(db: AsyncSession, user: User) -> SmartBoostOut:
    left = await allowance.boost_left(db, user)
    cfg = await allowance.limits(db)
    return SmartBoostOut(
        on=bool(user.smart_boost),
        consented_at=user.smart_boost_consented_at,
        caps_left={k.removeprefix("boost_"): v for k, v in left.items()},
        caps={k.removeprefix("boost_"): cfg[k] for k in allowance.SMART_BOOST_KINDS},
        exempt=user.role == "admin",
        writing_on=settings.ai_writing_on,
        available=bool(settings.nvidia_api_key.strip()),
        browser_boards=bool(user.browser_boards),
        browser_boards_notice=bool(user.browser_boards_notice),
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
    if data.on is not None:
        if data.on and not user.smart_boost:
            user.smart_boost_consented_at = datetime.now(UTC)
        elif not data.on:
            user.smart_boost_consented_at = None
        user.smart_boost = data.on
    if data.browser_boards is not None:
        user.browser_boards = data.browser_boards
        user.browser_boards_notice = False
        if not data.browser_boards:
            # Searches already handed out or waiting end now (spec 082).
            await bot_engine.boards_turned_off(db, user.id)
    if data.browser_boards_notice is False:
        user.browser_boards_notice = False
    await db.commit()
    await db.refresh(user)
    return await _out(db, user)
