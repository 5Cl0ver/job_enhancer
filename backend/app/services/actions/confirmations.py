"""The user's OK on an action an AI asked for (spec 048, FR-004).

    AI asks ──► ask() ──► pending row (nothing happens yet)
                              │
         user taps in the app ├─► confirm() ─► the action runs once ─► done
                              ├─► decline()  ─► declined
                              └─► 30 minutes ─► expired

- Only the user's own app session confirms or declines (the route refuses
  Job Catcher's pass and connector tokens; ``via`` must be app, panel or
  phone). No connector tool confirms anything.
- The same request asked again while it is pending is the same row.
- ``confirm`` locks the row: two taps at once run the action once; a tap on a
  done row says so and does nothing.
- The payload's hash is checked again before it runs.
- Rows are kept (declined and expired too): the audit log.
"""

from __future__ import annotations

import hashlib
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select, update

from app.models.action_confirmation import (
    CONFIRM_CONFIRMED,
    CONFIRM_DECLINED,
    CONFIRM_DONE,
    CONFIRM_EXPIRED,
    CONFIRM_PENDING,
    CONFIRM_VIA,
    ActionConfirmation,
)
from app.services.actions.base import Action, Ctx, get, out

logger = logging.getLogger(__name__)

EXPIRES_AFTER = timedelta(minutes=30)
MAX_PENDING = 20
MAX_PAYLOAD = 4000  # characters of JSON


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime | None) -> datetime | None:
    # SQLite hands back naive times.
    return dt.replace(tzinfo=UTC) if dt is not None and dt.tzinfo is None else dt


def payload_of(data) -> dict[str, Any]:
    return out(data.model_dump(exclude_defaults=True))


def payload_hash(action: str, payload: dict[str, Any]) -> str:
    text = json.dumps(
        {"action": action, "payload": payload}, sort_keys=True, ensure_ascii=False
    )
    return hashlib.sha256(text.encode()).hexdigest()


async def expire_old(db, user_id: uuid.UUID) -> None:
    await db.execute(
        update(ActionConfirmation)
        .where(
            ActionConfirmation.user_id == user_id,
            ActionConfirmation.status == CONFIRM_PENDING,
            ActionConfirmation.expires_at <= _now(),
        )
        .values(status=CONFIRM_EXPIRED)
        .execution_options(synchronize_session="fetch")
    )


async def summary_of(ctx: Ctx, row: ActionConfirmation) -> str:
    """The row's plain words, as of now (the job's name may have changed)."""
    a = get(row.action)
    try:
        return await a.summary(ctx, a.input.model_validate(row.payload))
    except HTTPException as exc:
        return f"Can't be done any more: {exc.detail}"


def _card(row: ActionConfirmation, summary: str) -> dict[str, Any]:
    return out(
        {
            "confirm_id": row.id,
            "action": row.action,
            "summary": summary,
            "status": row.status,
            "created_at": _aware(row.created_at),
            "expires_at": _aware(row.expires_at),
            "confirmed_at": _aware(row.confirmed_at),
            "via": row.via,
        }
    )


async def ask(ctx: Ctx, a: Action, data) -> dict[str, Any]:
    """Keep the request for the user's OK; nothing else happens. The summary
    is made first, which also checks it can be done (the job is theirs)."""
    summary = await a.summary(ctx, data)
    payload = payload_of(data)
    if len(json.dumps(payload, ensure_ascii=False)) > MAX_PAYLOAD:
        raise HTTPException(status_code=422, detail="That's too long to confirm.")
    digest = payload_hash(a.name, payload)
    await expire_old(ctx.db, ctx.user_id)
    row = await ctx.db.scalar(
        select(ActionConfirmation).where(
            ActionConfirmation.user_id == ctx.user_id,
            ActionConfirmation.status == CONFIRM_PENDING,
            ActionConfirmation.payload_hash == digest,
        )
    )
    if row is None:
        waiting = await ctx.db.scalar(
            select(func.count()).where(
                ActionConfirmation.user_id == ctx.user_id,
                ActionConfirmation.status == CONFIRM_PENDING,
            )
        )
        if (waiting or 0) >= MAX_PENDING:
            raise HTTPException(
                status_code=429,
                detail="Too many things are waiting for the user's OK already.",
            )
        now = _now()
        row = ActionConfirmation(
            id=uuid.uuid4(),
            user_id=ctx.user_id,
            action=a.name,
            payload_hash=digest,
            payload=payload,
            status=CONFIRM_PENDING,
            created_at=now,
            expires_at=now + EXPIRES_AFTER,
        )
        ctx.db.add(row)
        await ctx.db.flush()
        logger.info("action waiting for the user's OK action=%s", a.name)
    return {
        "needs_confirm": True,
        **_card(row, summary),
        "next": (
            "Nothing has happened yet. Ask the user to confirm it in the Job "
            "Enhancer app; it runs once they tap Confirm there."
        ),
    }


async def pending(ctx: Ctx) -> list[dict[str, Any]]:
    """The user's requests waiting for their OK, oldest first."""
    await expire_old(ctx.db, ctx.user_id)
    rows = await ctx.db.scalars(
        select(ActionConfirmation)
        .where(
            ActionConfirmation.user_id == ctx.user_id,
            ActionConfirmation.status == CONFIRM_PENDING,
        )
        .order_by(ActionConfirmation.created_at)
    )
    return [_card(r, await summary_of(ctx, r)) for r in rows.all()]


async def _own_locked(ctx: Ctx, confirm_id: uuid.UUID) -> ActionConfirmation:
    await ctx.db.flush()
    row = await ctx.db.scalar(
        select(ActionConfirmation)
        .where(
            ActionConfirmation.id == confirm_id,
            ActionConfirmation.user_id == ctx.user_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Nothing to confirm")
    if row.status == CONFIRM_PENDING and _aware(row.expires_at) <= _now():
        row.status = CONFIRM_EXPIRED
        await ctx.db.flush()
    return row


def _user_via(via: str) -> None:
    if via not in CONFIRM_VIA:
        raise HTTPException(
            status_code=403, detail="Only you can confirm this, in the app."
        )


async def confirm(ctx: Ctx, confirm_id: uuid.UUID) -> dict[str, Any]:
    """The user's OK: the action runs, once. The caller commits."""
    _user_via(ctx.via)
    row = await _own_locked(ctx, confirm_id)
    if row.status == CONFIRM_DONE:
        return {**_card(row, await summary_of(ctx, row)), "already": True}
    if row.status == CONFIRM_EXPIRED:
        raise HTTPException(
            status_code=410, detail="That waited too long. Ask for it again."
        )
    if row.status != CONFIRM_PENDING:
        raise HTTPException(status_code=409, detail=f"That was {row.status} already.")
    if payload_hash(row.action, row.payload) != row.payload_hash:
        logger.error("confirmation payload changed id=%s", row.id)
        raise HTTPException(status_code=409, detail="That request changed. Not run.")
    a = get(row.action)
    data = a.input.model_validate(row.payload)
    summary = await summary_of(ctx, row)
    row.status, row.confirmed_at, row.via = CONFIRM_CONFIRMED, _now(), ctx.via
    await ctx.db.flush()
    try:
        async with ctx.db.begin_nested():
            result = await a.run(ctx, data)
    except HTTPException:
        # Nothing it did is kept (the savepoint); the row stays confirmed (OK'd,
        # not done) when the caller commits, and the user sees why.
        logger.info("confirmed action failed action=%s", row.action)
        raise
    row.status = CONFIRM_DONE
    await ctx.db.flush()
    logger.info("confirmed action done action=%s via=%s", row.action, ctx.via)
    return {**_card(row, summary), "result": result}


async def decline(ctx: Ctx, confirm_id: uuid.UUID) -> dict[str, Any]:
    _user_via(ctx.via)
    row = await _own_locked(ctx, confirm_id)
    if row.status != CONFIRM_PENDING:
        raise HTTPException(status_code=409, detail=f"That was {row.status} already.")
    row.status, row.via = CONFIRM_DECLINED, ctx.via
    await ctx.db.flush()
    return _card(row, await summary_of(ctx, row))
