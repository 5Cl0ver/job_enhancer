"""Signed links for the morning summary (spec 046 E): unsubscribe and one-tap
keep. Pure: no database.

A token is ``<purpose>.<user>.<subject>.<expires>.<signature>``, the
signature an HMAC-SHA256 of the rest with the server's ``notify_secret``.
Each token does one thing for one user (``purpose``), and stops working at
``expires``. Nothing in it is secret; it only can't be forged or changed.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import time
import uuid

UNSUBSCRIBE = "unsub"
KEEP = "keep"
PURPOSES = (UNSUBSCRIBE, KEEP)
# Unsubscribe links work for a year; keep links for three days.
TTL = {UNSUBSCRIBE: 365 * 86400, KEEP: 3 * 86400}


class BadToken(ValueError):
    """The link is changed, expired or for something else."""


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _sign(secret: str, body: str) -> str:
    return _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())


def make(
    secret: str,
    purpose: str,
    user_id: uuid.UUID,
    subject: uuid.UUID | None = None,
    *,
    now: float | None = None,
    ttl: int | None = None,
) -> str:
    if not secret:
        raise ValueError("No secret to sign with")
    if purpose not in PURPOSES:
        raise ValueError("Unknown purpose")
    expires = int((now if now is not None else time.time()) + (ttl or TTL[purpose]))
    body = ".".join(
        (purpose, user_id.hex, subject.hex if subject else "-", str(expires))
    )
    return f"{body}.{_sign(secret, body)}"


def read(
    secret: str, token: str, purpose: str, *, now: float | None = None
) -> tuple[uuid.UUID, uuid.UUID | None]:
    """The user and subject a token is for; raises ``BadToken`` otherwise."""
    if not secret or not token or len(token) > 300:
        raise BadToken("Bad link")
    parts = token.split(".")
    if len(parts) != 5:
        raise BadToken("Bad link")
    kind, user, subject, expires, signature = parts
    body = ".".join(parts[:4])
    if not hmac.compare_digest(signature, _sign(secret, body)):
        raise BadToken("Bad link")
    if kind != purpose:
        raise BadToken("Bad link")
    try:
        if int(expires) < (now if now is not None else time.time()):
            raise BadToken("This link has expired")
        return uuid.UUID(hex=user), (None if subject == "-" else uuid.UUID(hex=subject))
    except ValueError as exc:
        if isinstance(exc, BadToken):
            raise
        raise BadToken("Bad link") from None
