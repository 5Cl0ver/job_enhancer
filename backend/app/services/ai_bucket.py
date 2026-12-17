"""One shared AI rate bucket for every AI helper (spec 087, FR-19, D9).

The NVIDIA key allows 40 requests a minute for the whole app. Before 087
only the career profile's AI fallback (``app/profile/suggest``) counted its
requests; answer once and the other Smart boost helpers did not, so a few
pages a minute could hit 429 for everyone. Now every request to a model
takes one token here first.

- **One bucket, under 40 a minute**: ``settings.ai_match_rpm`` tokens a
  minute (never more than ``CEILING``), refilled smoothly, full at the start.
  One uvicorn process, so one bucket is the server.
- **Priority**: ``map`` (page mapping, spec 087 PR 6) may take the last
  token; ``checker`` (answer once's AI cards) leaves ``RESERVE`` of the
  minute for ``map``; ``suggest`` (the matcher's AI fallback and every other
  Smart boost helper) leaves twice that. With a small rate (under 10 a
  minute) nobody holds anything back.
- **Breaker**: a refused key (401, 403) shuts every helper for an hour; a
  rate limit (429) for its ``Retry-After`` (at most an hour) or 60 seconds.
  In memory: a restart closes it. The matcher's fallback also keeps its own
  breaker row (``suggest.BREAKER_KEY``, with the owner's Reset), which closes
  this one too.

Pure bookkeeping: no I/O, no text. Logs say why a token was refused, never
what would have been sent.
"""

from __future__ import annotations

import logging
import math
import time
from typing import Literal

from app.config import settings

logger = logging.getLogger(__name__)

Priority = Literal["map", "checker", "suggest"]
PRIORITIES: tuple[Priority, ...] = ("map", "checker", "suggest")
CEILING = 39  # under the key's 40 a minute, always
RESERVE = 0.10  # of the minute: kept for each higher priority
AUTH_HOLD_S = 3600.0
RATE_HOLD_S = 60.0
MAX_HOLD_S = 3600.0

# Which priority each Smart boost helper (ai_boost.HELPERS) takes.
HELPER_PRIORITY: dict[str, Priority] = {
    "fill_map": "map",
    "answer_once": "checker",
}


def priority_of(helper: str) -> Priority:
    return HELPER_PRIORITY.get(helper, "suggest")


def _clock() -> float:
    return time.monotonic()


def rate() -> float:
    """Requests a minute for the whole server."""
    return float(max(1, min(int(settings.ai_match_rpm), CEILING)))


def _held(priority: Priority, r: float) -> int:
    """Tokens a priority leaves for the ones above it."""
    step = math.floor(r * RESERVE)
    return {"map": 0, "checker": step, "suggest": 2 * step}[priority]


class _Bucket:
    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self._tokens: float | None = None
        self._at = 0.0
        self._shut_until = 0.0
        self._why: str | None = None

    # ── tokens ──────────────────────────────────────────────────────────
    def _refill(self, now: float) -> float:
        r = rate()
        if self._tokens is None:
            self._tokens = r
        else:
            self._tokens = min(r, self._tokens + (now - self._at) * r / 60)
        self._at = now
        return r

    def take(
        self,
        priority: Priority = "suggest",
        now: float | None = None,
        *,
        breaker: bool = True,
    ) -> bool:
        """One request's token, or False (busy, or the breaker is open).
        ``breaker=False``: a caller with a breaker of its own (the matcher's
        fallback keeps one in the database) still shares the tokens."""
        now = _clock() if now is None else now
        if breaker and self.open(now):
            return False
        r = self._refill(now)
        assert self._tokens is not None
        if self._tokens >= 1 + _held(priority, r):
            self._tokens -= 1
            return True
        logger.info("AI bucket: %s refused (busy)", priority)
        return False

    def give_back(self) -> None:
        """A token taken for a request that was never sent."""
        if self._tokens is not None:
            self._tokens = min(rate(), self._tokens + 1)

    def left(self, now: float | None = None) -> float:
        self._refill(_clock() if now is None else now)
        return float(self._tokens or 0.0)

    # ── breaker ─────────────────────────────────────────────────────────
    def trip(
        self,
        status: int | None,
        retry_after: str | int | None = None,
        now: float | None = None,
    ) -> bool:
        """Open the breaker for a refused key or a rate limit. True when
        it opened (any other status: nothing)."""
        now = _clock() if now is None else now
        if status in (401, 403):
            hold, why = AUTH_HOLD_S, "auth"
        elif status == 429:
            hold, why = _retry_after(retry_after), "rate"
        else:
            return False
        until = now + hold
        if until > self._shut_until:
            self._shut_until, self._why = until, why
        logger.info("AI bucket: breaker open (%s) for %ds", why, int(hold))
        return True

    def open(self, now: float | None = None) -> str | None:
        """Why the breaker is open ("auth" / "rate"), or None."""
        now = _clock() if now is None else now
        if self._shut_until and now < self._shut_until:
            return self._why
        if self._shut_until:
            self._shut_until, self._why = 0.0, None
        return None

    def close(self) -> None:
        self._shut_until, self._why = 0.0, None


def _retry_after(value: str | int | None) -> float:
    try:
        secs = float(str(value).strip())
    except (TypeError, ValueError):
        return RATE_HOLD_S
    if not math.isfinite(secs) or secs <= 0:
        return RATE_HOLD_S
    return min(secs, MAX_HOLD_S)


bucket = _Bucket()


def take(priority: Priority = "suggest", now: float | None = None) -> bool:
    return bucket.take(priority, now)


def give_back() -> None:
    bucket.give_back()


def trip(status: int | None, retry_after: str | int | None = None) -> bool:
    return bucket.trip(status, retry_after)


def is_open() -> str | None:
    return bucket.open()


def reset() -> None:
    bucket.reset()
