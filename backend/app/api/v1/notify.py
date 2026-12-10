"""Morning summary endpoints (spec 046 E): settings, push devices, the
in-app "Today" card, and the two signed links an email carries (unsubscribe,
one-tap keep).

The signed links open a small page with one button: the change happens only
on the press (a POST), so a mail scanner that opens links changes nothing.
"""

import html
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.scout import ScoutFinding
from app.models.user import User
from app.schemas.notify import (
    DeviceIn,
    DeviceOut,
    PrefsIn,
    PrefsOut,
    RemoveDeviceIn,
    TodayOut,
)
from app.schemas.scout import SaveFindingIn
from app.services import scout_review as review
from app.services.notify import service, tokens
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)
logger = logging.getLogger(__name__)


async def _prefs_out(db: AsyncSession, user: User) -> PrefsOut:
    p = await service.prefs(db, user.id)
    return PrefsOut(
        time=p.digest_time,
        tz=p.tz,
        push_on=p.push_on,
        email_on=p.email_on,
        push_ready=service.push_ready(),
        email_ready=service.email_ready(),
        vapid_key=settings.vapid_public_key.strip() or None,
        devices=await service.device_count(db, user.id),
    )


@router.get("/prefs", response_model=PrefsOut)
async def get_prefs(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> PrefsOut:
    return await _prefs_out(db, user)


@router.put("/prefs", response_model=PrefsOut)
async def put_prefs(
    data: PrefsIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PrefsOut:
    await service.save_prefs(
        db,
        user.id,
        time=data.time,
        tz=data.tz,
        push_on=data.push_on,
        email_on=data.email_on,
    )
    await db.commit()
    return await _prefs_out(db, user)


@router.post("/push/devices", response_model=DeviceOut, status_code=201)
@_limiter.limit("20/minute")
async def add_device(
    request: Request,
    data: DeviceIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DeviceOut:
    if not service.push_ready():
        raise HTTPException(status_code=422, detail="Push isn't set up on this server")
    row = await service.add_device(
        db,
        user.id,
        endpoint=data.endpoint,
        p256dh=data.keys.p256dh,
        auth=data.keys.auth,
        label=data.label,
    )
    await db.commit()
    return DeviceOut(id=row.id, label=row.label)


@router.post("/push/devices/remove", status_code=204)
async def remove_device(
    data: RemoveDeviceIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await service.remove_device(db, user.id, data.endpoint)
    await db.commit()


@router.get("/today", response_model=TodayOut)
async def today(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    out = await service.today(db, user.id)
    await db.commit()  # keep any scores refreshed (050 C)
    return out


# --------------------------------------------------------------------------- #
# Signed links (no sign-in: the link itself is the proof)
# --------------------------------------------------------------------------- #
def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    e = html.escape
    return HTMLResponse(
        "<!doctype html><html><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{e(title)}</title></head>"
        "<body style='font-family:system-ui,sans-serif;max-width:420px;"
        f"margin:48px auto;padding:0 16px;color:#111827'><h1 style='font-size:20px'>"
        f"{e(title)}</h1>{body}</body></html>",
        status_code=status,
    )


def _button(label: str, token: str) -> str:
    return (
        "<form method='post'>"
        f"<input type='hidden' name='t' value='{html.escape(token)}'>"
        "<button style='padding:10px 18px;border-radius:8px;border:0;"
        f"background:#111827;color:#fff;font-size:16px'>{html.escape(label)}</button>"
        "</form>"
    )


def _read(token: str, purpose: str):
    try:
        return tokens.read(settings.notify_secret, token, purpose)
    except tokens.BadToken as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


async def _token(request: Request, t: str | None) -> str:
    if t:
        return t
    form = await request.form()
    value = form.get("t")
    return str(value) if value else ""


@router.get("/unsubscribe", response_class=HTMLResponse)
async def unsubscribe_page(t: str = Query("", max_length=300)) -> HTMLResponse:
    try:
        tokens.read(settings.notify_secret, t, tokens.UNSUBSCRIBE)
    except tokens.BadToken as exc:
        return _page("That link doesn't work", f"<p>{html.escape(str(exc))}.</p>", 400)
    return _page(
        "Stop the morning summary emails?",
        "<p>You can turn them back on any time on the Bots page.</p>"
        + _button("Stop the emails", t),
    )


@router.post("/unsubscribe", response_class=HTMLResponse)
@_limiter.limit("30/minute")
async def unsubscribe(
    request: Request,
    t: str | None = Query(None, max_length=300),
    db: AsyncSession = Depends(get_db),
) -> HTMLResponse:
    """The button, and mail apps' one-click unsubscribe (RFC 8058)."""
    user_id, _ = _read(await _token(request, t), tokens.UNSUBSCRIBE)
    p = await service.prefs(db, user_id)
    if p.email_on:
        await service.save_prefs(db, user_id, email_on=False)
        await db.commit()
    return _page("Done — no more summary emails", "<p>The app still shows Today.</p>")


@router.get("/keep", response_class=HTMLResponse)
async def keep_page(
    t: str = Query("", max_length=300), db: AsyncSession = Depends(get_db)
) -> HTMLResponse:
    try:
        user_id, finding_id = tokens.read(settings.notify_secret, t, tokens.KEEP)
    except tokens.BadToken as exc:
        return _page("That link doesn't work", f"<p>{html.escape(str(exc))}.</p>", 400)
    finding = await db.get(ScoutFinding, finding_id) if finding_id else None
    if finding is None or finding.user_id != user_id:
        return _page("That job is gone", "<p>It may have been cleared.</p>", 404)
    e = html.escape
    return _page(
        "Save this job?",
        f"<p><b>{e(finding.title)}</b><br>{e(finding.company)}</p>"
        "<p>It goes to My Jobs.</p>" + _button("Save", t),
    )


@router.post("/keep", response_class=HTMLResponse)
@_limiter.limit("30/minute")
async def keep(
    request: Request,
    t: str | None = Query(None, max_length=300),
    db: AsyncSession = Depends(get_db),
) -> HTMLResponse:
    user_id, finding_id = _read(await _token(request, t), tokens.KEEP)
    if finding_id is None:
        raise HTTPException(status_code=400, detail="Bad link")
    out = await review.save_one(db, user_id, finding_id, SaveFindingIn())
    await db.commit()
    app = html.escape(service.app_url())
    # Straight to the job's own page when it's known (spec 066).
    where = f"/jobs/{out.job_listing_id}" if out.job_listing_id else "/jobs"
    return _page(
        "Already in My Jobs"
        if out.already
        else f"Saved to My Jobs › {out.folder.name}",
        f"<p><a href='{app}{where}'>Open the job</a></p>",
    )
