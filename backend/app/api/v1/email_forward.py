"""Forward your job emails: any email, no password (spec 070).

- ``GET/POST /v1/email/forward``: the user's private forwarding address (made
  on POST), what last came to it, and a Gmail/Yahoo confirmation code if one
  came. ``POST /forward/rotate`` replaces the address; ``PATCH /forward``
  sets whether sure updates move jobs (while no inbox is connected).
- ``POST /v1/email/inbound``: the mail service (Cloudflare Email Worker, or
  Mailgun / Postmark / Forward Email, or Resend's signed webhook) posts each
  received email here. No user
  sign-in: the shared secret proves the caller (``email_forward.authorized``)
  and the token in the recipient says whose email it is.

All of it answers 404 while ``INBOUND_DOMAIN`` / ``INBOUND_SECRET`` are unset.
"""

import json
import logging
from urllib.parse import parse_qsl

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.email_forward import EmailForward
from app.models.user import User
from app.schemas.email_account import (
    EmailForwardOut,
    EmailForwardSettings,
    InboundOut,
)
from app.services import email_accounts
from app.services import email_forward as fwd_svc

logger = logging.getLogger("app.email_inbound")

router = APIRouter()

_OFF = "Forwarding isn't set up on this server"


def _require_on() -> None:
    if not fwd_svc.enabled():
        raise HTTPException(status_code=404, detail=_OFF)


async def _out(
    db: AsyncSession, user: User, row: EmailForward | None
) -> EmailForwardOut:
    connected = await email_accounts.get_account(db, user.id) is not None
    if row is None:
        return EmailForwardOut(inbox_connected=connected)
    return EmailForwardOut(
        address=fwd_svc.address_of(row.token),
        last_received_at=row.last_received_at,
        last_result=row.last_result,
        received_count=row.received_count,
        auto_move=row.auto_move,
        inbox_connected=connected,
        confirm_code=row.confirm_code,
        confirm_link=row.confirm_link,
        confirm_from=row.confirm_from,
        confirm_at=row.confirm_at,
    )


@router.get("/forward", response_model=EmailForwardOut)
async def get_forward(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailForwardOut:
    """The user's forwarding address (``address`` null until made)."""
    _require_on()
    return await _out(db, user, await fwd_svc.get_forward(db, user.id))


@router.post("/forward", response_model=EmailForwardOut)
async def make_forward(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailForwardOut:
    """Make the user's forwarding address (the same one if it exists)."""
    _require_on()
    row = await fwd_svc.get_or_create(db, user.id)
    await db.commit()
    return await _out(db, user, row)


@router.post("/forward/rotate", response_model=EmailForwardOut)
async def rotate_forward(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailForwardOut:
    """A new address; the old one stops working. Updates found are kept."""
    _require_on()
    row = await fwd_svc.rotate(db, user.id)
    await db.commit()
    return await _out(db, user, row)


@router.patch("/forward", response_model=EmailForwardOut)
async def forward_settings(
    data: EmailForwardSettings,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmailForwardOut:
    _require_on()
    row = await fwd_svc.get_or_create(db, user.id)
    row.auto_move = data.auto_move
    await db.commit()
    return await _out(db, user, row)


async def _read_body(request: Request) -> bytes:
    """The request body, refused past the size limit without reading it all."""
    limit = fwd_svc.MAX_INBOUND_BYTES
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > limit:
        raise HTTPException(status_code=413, detail="Email too big")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > limit:
            raise HTTPException(status_code=413, detail="Email too big")
    return bytes(body)


async def _read_form(request: Request, body: bytes) -> dict[str, str] | None:
    """Text fields of a form post (Mailgun, SendGrid); None if not a form."""
    ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if ctype == "application/x-www-form-urlencoded":
        return dict(parse_qsl(body.decode("utf-8", "replace")))
    if ctype != "multipart/form-data":
        return None

    async def replay() -> dict:
        return {"type": "http.request", "body": body, "more_body": False}

    try:
        form = await Request(request.scope, replay).form(
            max_part_size=fwd_svc.MAX_INBOUND_BYTES
        )
    except Exception as e:  # noqa: BLE001 — a broken form is a bad request
        raise HTTPException(status_code=400, detail="Bad form") from e
    # Text fields only: attachments are never read, never stored.
    return {k: v for k, v in form.multi_items() if isinstance(v, str)}


@router.post("/inbound", response_model=InboundOut)
async def inbound(request: Request, db: AsyncSession = Depends(get_db)) -> InboundOut:
    """One received email from the mail service. 404 while forwarding is
    off; 413 too big; 401 without the shared secret; 400 not an email; 404
    for an address no one has (the Worker then bounces it)."""
    _require_on()
    body = await _read_body(request)
    form = await _read_form(request, body)
    # Resend Receiving (spec 070, the no-domain option): a Svix-signed webhook
    # with metadata only; the email is fetched from Resend.
    svix = fwd_svc.is_svix(request.headers)
    if svix:
        ok = fwd_svc.svix_authorized(request.headers, body)
    else:
        ok = fwd_svc.authorized(request.headers, body, form)
    if not ok:
        raise HTTPException(status_code=401, detail="Not authorized")
    try:
        if svix:
            try:
                event = json.loads(body)
            except ValueError as e:
                raise fwd_svc.NotAnEmail("bad JSON") from e
            if not isinstance(event, dict) or event.get("type") != "email.received":
                return InboundOut(result="ignored")
            payload = await fwd_svc.resend_payload(event)
        else:
            payload = fwd_svc.read_payload(
                request.headers.get("content-type", ""), body, request.headers, form
            )
        got = await fwd_svc.receive(db, payload)
        await db.commit()
    except fwd_svc.TooBig as e:
        await db.rollback()
        raise HTTPException(status_code=413, detail="Email too big") from e
    except fwd_svc.NotAnEmail as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail="Not an email") from e
    except fwd_svc.UnknownAddress as e:
        await db.rollback()
        if svix:
            # Resend would retry a 404 for days: nothing to bounce there.
            return InboundOut(result="unknown_address")
        raise HTTPException(status_code=404, detail="Unknown address") from e
    except IntegrityError:
        # The same email delivered twice at once: the other request stored it.
        await db.rollback()
        return InboundOut(result=fwd_svc.RESULT_DUPLICATE)
    logger.info(
        "inbound email: %s, %d stored, %d moved", got.result, got.stored, got.moved
    )
    return InboundOut(result=got.result, stored=got.stored, moved=got.moved)
