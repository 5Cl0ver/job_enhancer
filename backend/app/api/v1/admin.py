"""Admin dashboard endpoints (US6 — Admin Dashboard)."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import require_admin
from app.models.user import User
from app.schemas.user import AdminUserRow, AdminUserUpdate, AllowancesIn, UserProfile
from app.services import (
    admin_service,
    ai_boost,
    allowance,
    fill_know_how,
    fill_score,
    ssn_scrub,
)
from app.services.fill_rules import service as fill_rules
from app.services.users import soft_delete_user

router = APIRouter()


async def _get_active_user_or_404(db: AsyncSession, user_id: uuid.UUID) -> User:
    """Load a non-deleted user by id, or raise 404."""
    target = await db.scalar(
        select(User).where(User.id == user_id, User.deleted_at.is_(None))
    )
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")
    return target


@router.get("/stats", response_model=admin_service.PlatformStats)
async def get_stats(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> admin_service.PlatformStats:
    return await admin_service.get_platform_stats(db)


@router.get("/health", response_model=list[admin_service.ServiceStatus])
async def get_health(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[admin_service.ServiceStatus]:
    statuses = await admin_service.check_service_health(db)
    # Each AI model's daily "say OK" check (spec 049 FR-018). Kept out of the
    # 15-minute health watch: a retired model is reported by the check itself.
    models = await ai_boost.model_statuses(db)
    return (
        statuses
        + [admin_service.ServiceStatus(**m) for m in models]
        + [admin_service.ServiceStatus(**(await ssn_scrub.health_line(db)))]
    )


@router.get("/ssn-check")
async def get_ssn_check(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Spec 093, the standing proof: how many saved answers hold a Social
    Security number right now. A count only, never a value. Always 0: the
    app refuses them, the database refuses them, and a clean-up runs at
    every start and once a day."""
    n = await ssn_scrub.count_in(db)
    return {"stored": n, "line": ssn_scrub.line(n)}


@router.get("/users", response_model=list[AdminUserRow])
async def list_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[AdminUserRow]:
    offset = (page - 1) * page_size
    result = await db.execute(
        select(User)
        .where(User.deleted_at.is_(None))
        .order_by(User.created_at.desc())
        .offset(offset)
        .limit(page_size)
    )
    # Setup progress, Job Catcher, last active and use (spec 019 part C).
    return await admin_service.user_rows(db, list(result.scalars().all()))


@router.patch("/users/{user_id}", response_model=UserProfile)
async def update_user_role(
    user_id: uuid.UUID,
    data: AdminUserUpdate,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> UserProfile:
    """Promote/demote another user. An admin cannot change their own role
    (guards against accidentally locking the last admin out of the console)."""
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot change your own role")
    target = await _get_active_user_or_404(db, user_id)
    target.role = data.role
    await db.commit()
    await db.refresh(target)
    return UserProfile.model_validate(target)


@router.delete("/users/{user_id}", status_code=204)
async def remove_user(
    user_id: uuid.UUID,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Soft-delete another user's account (moderation). Reuses the same
    soft-delete + 30-day purge path as self-service deletion. Admins must use
    account settings to delete their own account, not this endpoint."""
    if user_id == admin.id:
        raise HTTPException(
            status_code=400,
            detail="Use account settings to delete your own account",
        )
    target = await _get_active_user_or_404(db, user_id)
    await soft_delete_user(db, target)


@router.get("/allowances")
async def get_allowances(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    """The daily free allowances and the shared live-search month (spec 019)."""
    return await allowance.limits(db)


@router.put("/allowances")
async def put_allowances(
    data: AllowancesIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    """Change them; the new numbers apply from each person's next use."""
    current = await allowance.limits(db)
    try:
        return await allowance.save_limits(
            db, current | data.model_dump(exclude_none=True)
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


class FillRulesIn(BaseModel):
    """The owner's switches over the shared rule map (072 D1)."""

    model_config = ConfigDict(extra="forbid")

    enabled: StrictBool
    disabled_ids: list[Annotated[str, StringConstraints(max_length=64)]] = Field(
        default_factory=list, max_length=2000
    )
    # Promoted meaning votes to keep out of the map (072 D4); None: as they were.
    blocked_votes: (
        list[
            Annotated[
                str,
                StringConstraints(
                    pattern=r"^[0-9a-f]{64}:([0-9a-f]{64})?:[a-z_0-9]{1,40}$"
                ),
            ]
        ]
        | None
    ) = Field(None, max_length=2000)


@router.get("/fill-rules")
async def get_fill_rules(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Job Catcher's rule map: its version, the switches, each rule and how
    its fills went. Rules change by pull request only, never here."""
    return await fill_rules.admin_view(db)


@router.put("/fill-rules")
async def put_fill_rules(
    data: FillRulesIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Turn the whole map, or single rules, off or on again. Every Job
    Catcher picks it up on its next bundle check (about a minute)."""
    await fill_rules.save_setting(
        db, data.enabled, data.disabled_ids, data.blocked_votes
    )
    await db.commit()
    return await fill_rules.admin_view(db)


# --------------------------------------------------------------------------- #
# Learning (spec 085-D): shared know-how's switch and the "boxes touched" score.
# --------------------------------------------------------------------------- #
class FillKnowHowIn(BaseModel):
    """The owner's switch over shared know-how, and the hints kept out."""

    model_config = ConfigDict(extra="forbid")

    enabled: StrictBool
    # None: as they were.
    blocked: (
        list[
            Annotated[
                str,
                StringConstraints(pattern=fill_know_how.KEY.pattern, max_length=80),
            ]
        ]
        | None
    ) = Field(None, max_length=fill_know_how.MAX_BLOCKED)


@router.get("/fill-know-how")
async def get_fill_know_how(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Shared know-how: the switch (off by default) and every tally with its
    verdict. Counts only, never who or which site."""
    return await fill_know_how.admin_view(db)


@router.put("/fill-know-how")
async def put_fill_know_how(
    data: FillKnowHowIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Turn shared know-how on or off, or block single hints. Job Catcher
    picks it up on its next ask (every 6 hours, and when the browser starts)."""
    await fill_know_how.save_setting(db, data.enabled, data.blocked)
    await db.commit()
    return await fill_know_how.admin_view(db)


@router.get("/fill-score")
async def get_fill_score(
    days: int = Query(fill_score.DEFAULT_DAYS, ge=1, le=fill_score.MAX_DAYS),
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Boxes the user had to touch per application, per hiring system and
    day (aiming at zero), and today's fill-rate drops. Counts only."""
    return await fill_score.summary(db, days)


# --------------------------------------------------------------------------- #
# Career profile import and switch (spec 083): the owner only.
# --------------------------------------------------------------------------- #
class ProfileImportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["dry_run", "apply", "rollback"]
    user_id: uuid.UUID | None = None


class ProfileStoreIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "shadow", "on"]


@router.post("/profile-import")
async def start_profile_import(
    body: ProfileImportIn,
    background: BackgroundTasks,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """A dry run, an import or a rollback: for one user now, or for every
    user in the background (one run row each; ids handed back at once)."""
    from app.profile import migrate

    if body.user_id is not None:
        user = await db.get(User, body.user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="No such user")
        run = await migrate.run_user(db, user, body.mode)
        await db.commit()
        return {"run_ids": [str(run.id)]}
    if migrate.busy():
        raise HTTPException(status_code=409, detail="An import is already running")
    pairs = [(uid, uuid.uuid4()) for uid in await migrate.user_ids(db)]
    background.add_task(migrate.run_all, body.mode, pairs)
    return {"run_ids": [str(run_id) for _, run_id in pairs]}


@router.get("/profile-import/{run_id}")
async def get_profile_import(
    run_id: uuid.UUID,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """One run with its report (where each old row went; never a value)."""
    from app.profile.models import ProfileImportRun

    run = await db.get(ProfileImportRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="No such run")
    return {
        "id": str(run.id),
        "user_id": str(run.user_id) if run.user_id else None,
        "mode": run.mode,
        "catalog_version": run.catalog_version,
        "code_version": run.code_version,
        "counts": run.counts,
        "report": run.report,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
        "error": run.error,
    }


@router.put("/profile-store")
async def set_profile_store(
    body: ProfileStoreIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The career profile switch: off, shadow or on (research D18)."""
    from app.profile import switch

    mode = await switch.set_mode(db, body.mode)
    await db.commit()
    return {"mode": mode}


# --------------------------------------------------------------------------- #
# The rules matcher's switch (spec 084, research D41): the owner only.
# --------------------------------------------------------------------------- #
class ProfileMatcherIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "shadow", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=50)
    ai: Literal["off", "on"] | None = None


async def _profile_matcher_view(db: AsyncSession) -> dict:
    from app.profile import matcher, matcher_switch, shadow, suggest

    return {
        "setting": await matcher_switch.setting(db),
        # The AI fallback's breaker ({until, why} while open), today's calls
        # (everyone's) and the last 7 days of shadow reports per hiring
        # system (contracts/api.md section 6).
        "breaker": await suggest.breaker(db),
        "ai_today": {"calls": await suggest.calls_today(db)},
        "data_version": matcher.data().version,
        "shadow": await shadow.summary(db, 7),
    }


@router.get("/profile-matcher")
async def get_profile_matcher(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The matcher switch, its AI switch and how they are doing."""
    return await _profile_matcher_view(db)


@router.put("/profile-matcher")
async def put_profile_matcher(
    body: ProfileMatcherIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Change the matcher's mode, its pilot users or its AI switch. Every
    Job Catcher picks it up on its next bundle check."""
    from app.profile import matcher_switch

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
    if body.ai == "on" and not matcher_switch.has_key():
        raise HTTPException(status_code=422, detail={"code": "NO_AI_KEY"})
    setting = await matcher_switch.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        ai=body.ai,
    )
    await db.commit()
    return {"setting": setting}


@router.get("/profile-matcher/shadow")
async def get_profile_matcher_shadow(
    days: int = Query(7, ge=1, le=30),
    system: str | None = Query(None, pattern=r"^[a-z0-9_]{1,24}$"),
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Shadow reports of the last ``days``, per hiring system (084 D42):
    pages, boxes, the agree rate and the disagreeing wordings seen most.
    Never who sent them, never a value."""
    from app.profile import shadow

    return await shadow.summary(db, days, system=system)


@router.post("/profile-matcher/breaker/reset")
async def reset_profile_matcher_breaker(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Close the AI fallback's breaker now (a new key is in, say). The next
    question that needs the AI tries it again."""
    from app.profile import suggest

    await suggest.reset_breaker(db)
    await db.commit()
    return {"breaker": None}


# --------------------------------------------------------------------------- #
# Work experience (spec 085 part C): off, a pilot, or on.


class WorkExperienceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=50)


@router.get("/work-experience")
async def get_work_experience(
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Who gets the one-tap résumé choice and the answers kept per past job."""
    from app.services import work_switch

    return {"setting": await work_switch.setting(db)}


@router.put("/work-experience")
async def put_work_experience(
    body: WorkExperienceIn,
    _user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Change the mode or the pilot users. Every Job Catcher picks it up on
    its next bundle check (about a minute)."""
    from app.services import work_switch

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
    setting = await work_switch.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
    )
    await db.commit()
    return {"setting": setting}
