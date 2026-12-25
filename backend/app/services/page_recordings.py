"""Saved test pages (spec 053): Job Catcher's "Save this page for testing".

A recording arrives gzip-compressed, already scrubbed in the browser (every
value from the sender's profile, answers and résumé replaced by a
placeholder). Here it is checked before it is kept: it must unpack to at most
``RAW_MAX_BYTES`` (never unpacked whole first: a small upload that would
unpack into gigabytes is refused part-way), be a Job Catcher recording, and
its page address is kept as site and path only. The bytes are stored as they
came; only the owner reads them back.

A tester sends one page per step of each application (spec 055: 8
applications of 5 steps in a session), so the limits are by the hour
(``HOURLY_MAX``, counted from what was kept, so a refusal can say when the
next one fits) and by what one person keeps at once (``PER_USER_MAX`` pages,
``PER_USER_BYTES`` in all). Each page is at most ``MAX_BYTES``.

Nothing here logs a recording's content: only its size and site.
"""

import gzip
import json
import logging
import uuid
import zlib
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.models.page_recording import PageRecording
from app.services.ssn_guard import scrub_deep, scrub_html

logger = logging.getLogger(__name__)

KIND = "job_catcher_recording"
MAX_BYTES = 3_000_000  # compressed, as sent
RAW_MAX_BYTES = 25_000_000  # unpacked
PER_USER_MAX = 150  # kept at once from one person; the owner deletes to make room
PER_USER_BYTES = 75_000_000  # all of one person's kept pages, compressed
HOURLY_MAX = 60  # sent by one person in any hour: a whole test session fits
HOUR = timedelta(hours=1)


class BadRecording(ValueError):
    """Not a Job Catcher recording, or not one that unpacks."""


class TooBig(ValueError):
    """Over the size limits."""


class TooMany(ValueError):
    """The sender has the most recordings kept at once."""


class TooManyThisHour(ValueError):
    """The sender sent ``HOURLY_MAX`` in the last hour: ``retry_at`` is when
    the next one fits."""

    def __init__(self, retry_at: datetime) -> None:
        super().__init__("You've sent a lot of pages this hour.")
        self.retry_at = retry_at


def _utc(at: datetime) -> datetime:
    # SQLite hands back times without a zone: they were written in UTC.
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def place_of(url: Any) -> str:
    """A page address as its site and path: no query, no fragment."""
    try:
        u = urlsplit(str(url or ""))
    except ValueError:
        return ""
    if u.scheme not in ("http", "https") or not u.hostname:
        return ""
    host = u.hostname.removeprefix("www.")
    return f"{host}{u.path}"[:300]


def unpack(data: bytes) -> dict[str, Any]:
    """The recording inside the gzip bytes, checked. Raises ``TooBig`` or
    ``BadRecording``."""
    if len(data) > MAX_BYTES:
        raise TooBig("A saved page must be under 3 MB.")
    if data[:2] != b"\x1f\x8b":
        raise BadRecording("Send the saved page gzip-compressed.")
    unzip = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        raw = unzip.decompress(data, RAW_MAX_BYTES + 1)
    except zlib.error as exc:
        raise BadRecording("The saved page couldn't be unpacked.") from exc
    if len(raw) > RAW_MAX_BYTES or unzip.unconsumed_tail:
        raise TooBig("That page is too big to save.")
    try:
        body = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BadRecording("The saved page isn't readable.") from exc
    if not isinstance(body, dict) or body.get("kind") != KIND:
        raise BadRecording("That isn't a Job Catcher saved page.")
    frames = body.get("frames")
    if not isinstance(frames, list) or not frames:
        raise BadRecording("The saved page has no page in it.")
    if not all(isinstance(f, dict) and isinstance(f.get("html"), str) for f in frames):
        raise BadRecording("The saved page has no page in it.")
    body["_raw_size"] = len(raw)
    return body


def _without_ssn(data: bytes, body: dict[str, Any]) -> bytes:
    """Spec 092: a saved page never holds anything shaped like a Social
    Security number, even when Job Catcher's own scrub missed it. The same
    bytes when there was none."""
    page = {k: v for k, v in body.items() if k != "_raw_size"}
    clean = _clean(page)
    if clean == page:
        return data
    packed = gzip.compress(json.dumps(clean).encode())
    for k, v in clean.items():
        body[k] = v
    return packed


def scrubbed(data: bytes) -> bytes:
    """A stored recording's bytes with anything shaped like a Social
    Security number replaced (spec 092): what leaves, and what the one-time
    pass of alembic n092a1b2c3d4 keeps. The same bytes when there was none,
    or when they cannot be read."""
    try:
        body = json.loads(gzip.decompress(data))
    except (OSError, EOFError, ValueError, zlib.error):
        return data
    clean = _clean(body)
    if clean == body:
        return data
    return gzip.compress(json.dumps(clean).encode())


def _clean(page: Any) -> Any:
    """A saved page with no number in it (spec 093): every text of it, a
    listed box's value judged with its label; each frame's HTML also as it
    READS (a number split over tags, a label and its value in two cells,
    nine digits standing alone) and a box's typed value that is nine
    digits. The page's own ids and links are left whole."""
    clean = scrub_deep(page)
    frames = clean.get("frames") if isinstance(clean, dict) else None
    if not isinstance(frames, list):
        return clean
    fixed = [
        {**f, "html": scrub_html(f["html"])}
        if isinstance(f, dict) and isinstance(f.get("html"), str)
        else f
        for f in frames
    ]
    return clean if fixed == frames else {**clean, "frames": fixed}


def _int(v: Any) -> int:
    return v if isinstance(v, int) and 0 <= v < 1_000_000 else 0


async def add(db: AsyncSession, user_id: uuid.UUID, data: bytes) -> PageRecording:
    """Keep one recording from ``user_id``."""
    body = unpack(data)
    data = _without_ssn(data, body)
    now = datetime.now(UTC)
    recent = (
        await db.scalars(
            select(PageRecording.created_at)
            .where(
                PageRecording.user_id == user_id,
                PageRecording.created_at > now - HOUR,
            )
            .order_by(PageRecording.created_at)
        )
    ).all()
    if len(recent) >= HOURLY_MAX:
        # The next one fits when the oldest of the hour's pages is an hour old.
        raise TooManyThisHour(_utc(recent[-HOURLY_MAX]) + HOUR)
    kept, kept_bytes = (
        await db.execute(
            select(func.count(), func.coalesce(func.sum(PageRecording.size), 0)).where(
                PageRecording.user_id == user_id
            )
        )
    ).one()
    if (kept or 0) >= PER_USER_MAX or (kept_bytes or 0) + len(data) > PER_USER_BYTES:
        raise TooMany("You've saved a lot of pages. Thanks! That's enough for now.")
    frames = body["frames"]
    rec = PageRecording(
        user_id=user_id,
        place=place_of(body.get("url")),
        job_catcher=str(body.get("version") or "")[:80],
        frames=len(frames),
        boxes=sum(len(f.get("boxes") or []) for f in frames),
        replaced=_int(body.get("replaced")),
        size=len(data),
        raw_size=body["_raw_size"],
        data=data,
        # Set here, not by the database: the hourly count reads it back.
        created_at=now,
    )
    db.add(rec)
    await db.flush()
    logger.info("Saved test page kept: %s, %d bytes", rec.place.split("/")[0], rec.size)
    return rec


def _row(r: PageRecording) -> dict[str, Any]:
    return {
        "id": str(r.id),
        "place": r.place,
        "job_catcher": r.job_catcher,
        "frames": r.frames,
        "boxes": r.boxes,
        "replaced": r.replaced,
        "size": r.size,
        "raw_size": r.raw_size,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "file_name": file_name(r),
    }


def file_name(r: PageRecording) -> str:
    """``<site>-<yyyymmdd>-<id8>.json.gz``: safe on every system."""
    site = (r.place.split("/")[0] or "page").replace(":", "-")
    site = "".join(c for c in site if c.isalnum() or c in ".-")[:60] or "page"
    when = (r.created_at or datetime.now(UTC)).strftime("%Y%m%d")
    return f"{site}-{when}-{str(r.id)[:8]}.json.gz"


async def listing(db: AsyncSession, limit: int = 100) -> dict[str, Any]:
    rows = (
        await db.scalars(
            select(PageRecording).order_by(PageRecording.created_at.desc()).limit(limit)
        )
    ).all()
    total = await db.scalar(select(func.count()).select_from(PageRecording))
    return {"items": [_row(r) for r in rows], "total": total or 0}


async def file(db: AsyncSession, rec_id: uuid.UUID) -> tuple[str, bytes]:
    rec = await db.scalar(
        select(PageRecording)
        .where(PageRecording.id == rec_id)
        .options(undefer(PageRecording.data))
    )
    if rec is None:
        raise LookupError("That saved page is gone.")
    # Spec 092: a page saved before the guard never leaves with one in it.
    return file_name(rec), scrubbed(rec.data)


async def remove(db: AsyncSession, rec_id: uuid.UUID) -> None:
    gone = await db.execute(delete(PageRecording).where(PageRecording.id == rec_id))
    if not gone.rowcount:
        raise LookupError("That saved page is gone.")
