"""What I'm looking for (spec 049 D), owner only.

GET/PUT /users/me/looking-for: minimum pay, where I want to work (place,
radius, remote), avoid words and skipped companies — set here once, used by
every bot, Claude Scout, scoring, Apply for me and Claude's profile text
(through ``services/effective_settings.py``). Résumé types and bots only
override them.
"""

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.application_profile import ApplicationProfile
from app.models.user import User
from app.profile import legacy, switch
from app.schemas.looking_for import LookingForIn, LookingForOut
from app.services import effective_settings as eff_svc

logger = logging.getLogger(__name__)

router = APIRouter()


async def _out(db: AsyncSession, user: User, profile) -> LookingForOut:
    eff = eff_svc.resolve(profile, skills=await eff_svc.my_skills(db, user.id))
    p = profile
    return LookingForOut(
        min_pay=eff_svc.clean_pay(p.min_pay) if p else None,
        search_place=(p.search_place or None) if p else None,
        search_radius=p.search_radius if p else None,
        search_radius_unit=(p.search_radius_unit if p else None) or "mi",
        remote_rule=eff.remote,
        avoid_words=list((p.avoid_words if p else None) or []),
        skip_companies=list((p.skip_companies if p else None) or []),
        address_place=eff_svc.address_place(p),
        place=eff.place,
        pay_words=eff_svc.pay_words(eff.min_pay),
        where_words=eff_svc.where_words(eff),
        skills=eff.skills,
    )


@router.get("/me/looking-for", response_model=LookingForOut)
async def get_looking_for(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LookingForOut:
    return await _out(db, user, await eff_svc.load_profile(db, user.id))


@router.put("/me/looking-for", response_model=LookingForOut)
async def put_looking_for(
    data: LookingForIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LookingForOut:
    """Only the fields sent change; null clears one (no minimum, the address
    as the place, the board's radius, remote any, no words)."""
    if await switch.uses_store(db, user):
        # The career profile store (spec 083, W3): wants.* and pay.expected.
        values = {}
        for key in data.model_fields_set:
            value = getattr(data, key)
            if key == "min_pay":
                value = value.model_dump() if value and value.amount > 0 else None
            elif key == "search_place":
                value = value.model_dump(exclude_none=True) if value else None
            values[key] = value or None
        await legacy.save_profile_fields(db, user, values, source="you")
        await db.commit()
        logger.info("looking-for saved fields=%s", sorted(data.model_fields_set))
        return await _out(db, user, await eff_svc.load_profile(db, user.id))
    profile = await eff_svc.load_profile(db, user.id)
    if profile is None:
        profile = ApplicationProfile(user_id=user.id)
        db.add(profile)
    for key in data.model_fields_set:
        value = getattr(data, key)
        if key == "min_pay":
            value = value.model_dump() if value and value.amount > 0 else None
        elif key == "search_place":
            value = value.model_dump(exclude_none=True) if value else None
            value = value or None
        elif key == "search_radius" or key in ("avoid_words", "skip_companies"):
            value = value or None
        setattr(profile, key, value)
    await db.commit()
    await db.refresh(profile)
    logger.info("looking-for saved fields=%s", sorted(data.model_fields_set))
    return await _out(db, user, profile)
