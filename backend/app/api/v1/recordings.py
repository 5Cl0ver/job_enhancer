"""Saved test pages (spec 053).

``POST /v1/recordings``: anyone signed in (the app, or Job Catcher with its
pass) sends one real application page, gzip-compressed and already scrubbed,
at most 3 MB, 10 a minute and 60 an hour (spec 055: a whole test session).
Nothing comes back but its id: the store is the owner's to read. Over the
hour's limit: 429 with plain words and ``retry_at`` (when the next one fits,
UTC) for the sender to show in their own time.

``/v1/admin/recordings``: the owner lists, downloads and deletes them. Anyone
else gets 403 and sees nothing. Downloads are never cached.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import AdminUser, get_user_or_pass
from app.models.user import User
from app.services import page_recordings as svc
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
admin_router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


@router.post("", status_code=201, response_model=None)
@_limiter.limit("10/minute")  # a burst guard; the hour's limit is counted in svc
async def add_recording(
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any] | JSONResponse:
    """One saved page, sent as gzip bytes (``application/gzip``)."""
    mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if mime != "application/gzip":
        raise HTTPException(status_code=415, detail="Send the page gzip-compressed.")
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > svc.MAX_BYTES:
            raise HTTPException(
                status_code=413, detail="A saved page must be under 3 MB."
            )
    try:
        rec = await svc.add(db, user.id, body)
    except svc.TooBig as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except svc.TooManyThisHour as exc:
        wait = max(1, int((exc.retry_at - datetime.now(UTC)).total_seconds()))
        return JSONResponse(
            status_code=429,
            content={
                "detail": str(exc),
                "retry_at": exc.retry_at.isoformat().replace("+00:00", "Z"),
            },
            headers={"Retry-After": str(wait)},
        )
    except svc.TooMany as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except svc.BadRecording as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    await db.commit()
    return {"id": str(rec.id)}


@admin_router.get("")
async def list_recordings(
    _user: AdminUser,
    limit: int = Query(100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Newest first: site and path, size, boxes, details replaced."""
    return await svc.listing(db, limit)


@admin_router.get("/{rec_id}/file")
async def download_recording(
    rec_id: uuid.UUID, _user: AdminUser, db: AsyncSession = Depends(get_db)
) -> Response:
    try:
        name, data = await svc.file(db, rec_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(
        content=data,
        media_type="application/gzip",
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_router.delete("/{rec_id}", status_code=204)
async def delete_recording(
    rec_id: uuid.UUID, _user: AdminUser, db: AsyncSession = Depends(get_db)
) -> Response:
    try:
        await svc.remove(db, rec_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    await db.commit()
    return Response(status_code=204)
