"""Sending email (spec 046 E): one small interface, one free-tier provider.

``sender()`` gives the configured sender, or None when email is off (no key
set): the summary then goes by push or in the app only. Another provider is
one more class with the same ``send``.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Protocol

import httpx

from app.config import settings

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Email:
    to: str
    subject: str
    text: str
    html: str
    headers: dict[str, str] = field(default_factory=dict)


class Sender(Protocol):
    async def send(self, email: Email) -> None:
        """Send one email; raises on failure."""


class ResendSender:
    """Resend's HTTP API (a free tier of a few thousand emails a month)."""

    URL = "https://api.resend.com/emails"

    def __init__(self, api_key: str, from_address: str) -> None:
        self._key = api_key
        self._from = from_address

    async def send(self, email: Email) -> None:
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.post(
                self.URL,
                headers={"Authorization": f"Bearer {self._key}"},
                json={
                    "from": self._from,
                    "to": [email.to],
                    "subject": email.subject,
                    "text": email.text,
                    "html": email.html,
                    "headers": email.headers,
                },
            )
        if resp.status_code >= 400:
            # The status only: the body can echo the address.
            raise RuntimeError(f"email refused ({resp.status_code})")


def sender() -> Sender | None:
    key = settings.resend_api_key.strip()
    from_address = settings.digest_from.strip()
    if not key or not from_address:
        return None
    return ResendSender(key, from_address)
