"""Assistant confirmations (spec 048 A): what an AI asked for that waits for
the user's OK, and the user's Confirm or No.

Only the user's own app session gets here, checked positively: the token
must be a signed-in session's (Supabase puts ``session_id`` in those) and
not an OAuth client's (a connector's token carries ``client_id``). Job
Catcher's pass is refused by ``get_current_user``. An AI can ask, never
confirm.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.user import User
from app.services.actions import Ctx, call, confirmations

router = APIRouter()
_bearer = HTTPBearer(auto_error=False)


def is_app_session(token: str) -> bool:
    """A token from the user's own sign-in to the app: a session, and not one
    an OAuth client (the AI connector) got for them. Anything else, or a token
    that can't be read, is refused. Read without checking the signature:
    ``get_current_user`` has checked it."""
    try:
        claims = jwt.get_unverified_claims(token)
    except JWTError:
        return False
    return bool(claims.get("session_id")) and not claims.get("client_id")


async def app_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    user: Annotated[User, Depends(get_current_user)],
) -> User:
    if credentials is None or not is_app_session(credentials.credentials):
        raise HTTPException(
            status_code=403, detail="Only you can confirm this, in the app."
        )
    return user


class ConfirmIn(BaseModel):
    via: Literal["app", "panel", "phone"] = "app"


@router.get("/pending")
async def pending(
    user: User = Depends(app_user), db: AsyncSession = Depends(get_db)
) -> list[dict]:
    """The requests waiting for the user's OK, oldest first."""
    out = await confirmations.pending(Ctx(db=db, user=user))
    await db.commit()  # keep any just expired
    return out


@router.get("/needs-you")
async def needs_you(
    user: User = Depends(app_user), db: AsyncSession = Depends(get_db)
) -> dict:
    """Everything waiting on the user (the ``needs_you`` action), for the
    Ask bar's "what needs me?" and the daily check-in (spec 048 B)."""
    out = await call(Ctx(db=db, user=user), "needs_you")
    await db.commit()  # keep any just expired
    return out


async def _commit_and_run(db: AsyncSession, ctx: Ctx) -> None:
    await db.commit()
    for later in ctx.after_commit:
        later()


@router.post("/confirm/{confirm_id}")
async def confirm(
    confirm_id: uuid.UUID,
    data: ConfirmIn | None = None,
    user: User = Depends(app_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user's OK: the action runs once."""
    ctx = Ctx(db=db, user=user, via=(data or ConfirmIn()).via)
    try:
        out = await confirmations.confirm(ctx, confirm_id)
    except HTTPException:
        # Keep what changed on the row (expired, or OK'd but not done); the
        # action's own changes were already undone.
        await db.commit()
        raise
    await _commit_and_run(db, ctx)
    return out


@router.post("/decline/{confirm_id}")
async def decline(
    confirm_id: uuid.UUID,
    data: ConfirmIn | None = None,
    user: User = Depends(app_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ctx = Ctx(db=db, user=user, via=(data or ConfirmIn()).via)
    try:
        out = await confirmations.decline(ctx, confirm_id)
    except HTTPException:
        await db.commit()
        raise
    await db.commit()
    return out
