"""AI page mapping (spec 087 PR 6): what each box of an unseen form asks
for, as cards. The AI never fills (``app.profile.fill_map``).

POST /v1/fill-map: the page's outline (labels, kinds, choices; Job Catcher
already cleaned it, the server cleans it again) gives per box ``fill``
(this user's confirmed map, or an owner-promoted one), ``card`` or
``blocked``.
POST /v1/fill-map/confirm: "Use it", the map is the user's from now on.
POST /v1/fill-map/reject: "Not this", never offered again for that box.
POST /v1/fill-map/failed: a write from a map didn't hold (2 turn it off).
GET / PUT /v1/fill-map/switch: the switch (``off`` / ``pilot`` / ``on``,
``ai``); PUT is admin only.
GET /v1/fill-map/shared, PUT /v1/fill-map/shared/{id}: admin, the shared
maps people agree on, and the owner's promotion.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass, require_admin
from app.models.user import User
from app.profile import answer_once_switch as sw
from app.profile import fill_map as svc
from app.profile import map_sanitize as ms
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


class CandIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    t: str = Field(max_length=1000)
    # Checked by the sanitizer: a place it doesn't know is dropped.
    from_: str = Field(alias="from", max_length=20)


class BoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    kind: str = Field(max_length=20)
    tag: str = Field(default="", max_length=20)
    type: str = Field(default="", max_length=20)
    role: str = Field(default="", max_length=20)
    q: list[CandIn] = Field(default_factory=list, max_length=12)
    opts: list[str] = Field(default_factory=list, max_length=ms.MAX_OPTIONS)
    more_opts: int = Field(default=0, ge=0, le=100_000)
    req: bool = False
    attr: dict[str, str] = Field(default_factory=dict, max_length=6)
    known: str = Field(default="", max_length=40)

    def raw(self) -> dict:
        return self.model_dump(by_alias=True)


class Where(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system: str = Field(default="generic", max_length=32)
    host: str = Field(default="", max_length=255)


class PageIn(Where):
    boxes: list[BoxIn] = Field(min_length=1, max_length=ms.MAX_BOXES)


class ConfirmIn(Where):
    box: BoxIn
    key: str = Field(min_length=1, max_length=40)
    widget: str = Field(default="unknown", max_length=24)


class RejectIn(Where):
    box: BoxIn


class FailedIn(Where):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{32}$")


@router.post("")
@_limiter.limit("30/minute")
async def fill_map(
    request: Request,
    body: PageIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    # Read at every call: admin's switch or the AI kill takes effect at once.
    state = await svc.state_for(db, user)
    out = await svc.run(
        db,
        user,
        system=body.system,
        host=body.host,
        boxes=[b.raw() for b in body.boxes],
        on=state["on"],
        ai=state["ai"],
    )
    await db.commit()
    return {"on": state["on"], **out}


@router.post("/confirm")
@_limiter.limit("120/minute")
async def fill_map_confirm(
    request: Request,
    body: ConfirmIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ok = await svc.confirm(
        db,
        user,
        system=body.system,
        host=body.host,
        box=body.box.raw(),
        key=body.key,
        widget=body.widget,
    )
    await db.commit()
    return {"ok": ok}


@router.post("/reject")
@_limiter.limit("120/minute")
async def fill_map_reject(
    request: Request,
    body: RejectIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ok = await svc.reject(
        db, user, system=body.system, host=body.host, box=body.box.raw()
    )
    await db.commit()
    return {"ok": ok}


@router.post("/failed")
@_limiter.limit("120/minute")
async def fill_map_failed(
    request: Request,
    body: FailedIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    n = await svc.failed(
        db, user, system=body.system, host=body.host, fingerprint_=body.fingerprint
    )
    await db.commit()
    return {"fails": n, "off": n >= svc.MAX_FAILS}


class SwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["off", "pilot", "on"] | None = None
    pilot_users: list[uuid.UUID] | None = Field(None, max_length=sw.MAX_PILOT_USERS)
    ai: Literal["off", "on"] | None = None


@router.get("/switch")
async def get_fill_map_switch(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    out = await svc.state_for(db, user)
    if user.role == "admin":
        out["setting"] = await sw.setting(db, svc.SWITCH_KEY)
    return out


@router.put("/switch")
async def put_fill_map_switch(
    body: SwitchIn,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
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
    setting = await sw.set_setting(
        db,
        mode=body.mode,
        pilot_users=[str(u) for u in pilot] if pilot is not None else None,
        ai=body.ai,
        key=svc.SWITCH_KEY,
    )
    await db.commit()
    return {"setting": setting}


@router.get("/shared")
async def get_shared_maps(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return {"maps": await svc.shared_maps(db)}


class PromoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    promoted: bool


@router.put("/shared/{map_id}")
async def put_shared_map(
    map_id: uuid.UUID,
    body: PromoteIn,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        out = await svc.promote(db, map_id, body.promoted)
    except ValueError:
        raise HTTPException(
            status_code=422, detail={"code": "NOT_PROMOTABLE"}
        ) from None
    if out is None:
        raise HTTPException(status_code=404, detail="Not found")
    await db.commit()
    return out
