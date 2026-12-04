"""Saved test pages (spec 053).

``POST /v1/recordings``: anyone signed in (the app, or Job Catcher with its
pass) sends one real application page, gzip-compressed and already scrubbed,
at most 3 MB and 10 an hour. Nothing comes back but its id: the store is the
owner's to read.

``/v1/admin/recordings``: the owner lists, downloads and deletes them. Anyone
else gets 403 and sees nothing. Downloads are never cached.
"""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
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


@router.post("", status_code=201)
@_limiter.limit("10/hour")
async def add_recording(
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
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
