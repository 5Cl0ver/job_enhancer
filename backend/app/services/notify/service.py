"""The morning summary (spec 046 E, FR-030): settings, what goes in it, and
sending it by push and email at each user's own time.

Every channel is optional: push needs VAPID keys, email a sender key and a
signing secret; the in-app "Today" card needs nothing. Logs carry counts and
ids only — never addresses, job titles or push endpoints.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.bots import HEALTH_NEEDS_YOU, ScoutDrop
from app.models.notify import DEFAULT_TIME, DEFAULT_TZ, NotifyPrefs, PushSubscription
from app.models.scout import BELOW_BAR, DRIVER_BOT, PICKED, ScoutFinding, ScoutRun
from app.models.user import User
from app.services import keep_warm, scout_results
from app.services.bots import health
from app.services.bots import schedule as sched
from app.services.bots.sources import LABELS
from app.services.notify import digest as words
from app.services.notify import mailer, tokens, webpush
from app.services.scout_results import band

logger = logging.getLogger(__name__)

# Devices a user can have on push, and failures before one is forgotten.
MAX_DEVICES = 10
MAX_FAILURES = 5
# What "today" covers when no summary went out yet.
WINDOW = timedelta(hours=24)
BOARD_LABELS = {
    "indeed": "Indeed",
    "ziprecruiter": "ZipRecruiter",
    "linkedin": "LinkedIn",
}


def _now() -> datetime:
    return datetime.now(UTC)


def site_label(site: str) -> str:
    return BOARD_LABELS.get(site) or LABELS.get(site) or site.title()


def app_url() -> str:
    own = settings.app_public_url.strip().rstrip("/")
    if own:
        return own
    origins = settings.cors_origins
    return origins[0].rstrip("/") if origins else ""


def api_url() -> str | None:
    """The server's public address, for links in an email (None: unknown)."""
    return keep_warm.public_url() or (
        settings.mcp_public_url.strip().rstrip("/") or None
    )


def push_ready() -> bool:
    return bool(
        settings.vapid_public_key.strip()
        and settings.vapid_private_key.strip()
        and settings.vapid_subject.strip()
    )


def email_ready() -> bool:
    return (
        mailer.sender() is not None and bool(settings.notify_secret) and bool(api_url())
    )


# --------------------------------------------------------------------------- #
# Settings
# --------------------------------------------------------------------------- #
async def prefs(db: AsyncSession, user_id: uuid.UUID) -> NotifyPrefs:
    """The user's settings; the defaults (not stored) when never set."""
    row = await db.get(NotifyPrefs, user_id)
    if row is None:
        row = NotifyPrefs(
            user_id=user_id,
            digest_time=DEFAULT_TIME,
            tz=DEFAULT_TZ,
            push_on=False,
            email_on=False,
        )
    return row


async def save_prefs(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    time: str | None = None,
    tz: str | None = None,
    push_on: bool | None = None,
    email_on: bool | None = None,
) -> NotifyPrefs:
    row = await db.get(NotifyPrefs, user_id)
    if row is None:
        row = NotifyPrefs(
            user_id=user_id,
            digest_time=DEFAULT_TIME,
            tz=DEFAULT_TZ,
            push_on=False,
            email_on=False,
        )
        db.add(row)
    if time is not None:
        if sched.parse_time(time) is None:
            raise HTTPException(status_code=422, detail="Time must be HH:MM, 24-hour")
        row.digest_time = time
    if tz is not None:
        if sched.zone(tz) is None:
            raise HTTPException(status_code=422, detail="Unknown time zone")
        row.tz = tz
    if push_on is not None:
        if push_on and not push_ready():
            raise HTTPException(
                status_code=422, detail="Push isn't set up on this server"
            )
        row.push_on = push_on
    if email_on is not None:
        if email_on and not email_ready():
            raise HTTPException(
                status_code=422, detail="Email isn't set up on this server"
            )
        row.email_on = email_on
    row.updated_at = _now()
    await db.flush()
    return row


# --------------------------------------------------------------------------- #
# Devices
# --------------------------------------------------------------------------- #
async def add_device(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    endpoint: str,
    p256dh: str,
    auth: str,
    label: str | None,
) -> PushSubscription:
    """Remember a device. The same device signed in as someone else now is
    theirs: whoever holds the device gets its notes."""
    if not webpush.push_host_ok(endpoint):
        raise HTTPException(status_code=422, detail="Not a known push service")
    try:
        if len(webpush.b64d(p256dh)) != 65 or len(webpush.b64d(auth)) < 16:
            raise ValueError
    except ValueError:
        raise HTTPException(status_code=422, detail="Bad push keys") from None
    row = await db.scalar(
        select(PushSubscription).where(PushSubscription.endpoint == endpoint)
    )
    if row is None:
        count = await db.scalar(
            select(func.count()).where(PushSubscription.user_id == user_id)
        )
        if (count or 0) >= MAX_DEVICES:
            raise HTTPException(
                status_code=422, detail=f"Up to {MAX_DEVICES} devices can get notes"
            )
        row = PushSubscription(id=uuid.uuid4(), endpoint=endpoint, created_at=_now())
        db.add(row)
    row.user_id = user_id
    row.p256dh = p256dh
    row.auth = auth
    row.label = (label or "")[:60] or None
    row.failures = 0
    await db.flush()
    return row


async def remove_device(db: AsyncSession, user_id: uuid.UUID, endpoint: str) -> bool:
    """Forget one of the user's own devices (never someone else's)."""
    result = await db.execute(
        delete(PushSubscription).where(
            PushSubscription.user_id == user_id, PushSubscription.endpoint == endpoint
        )
    )
    return bool(result.rowcount)


async def device_count(db: AsyncSession, user_id: uuid.UUID) -> int:
    return int(
        await db.scalar(select(func.count()).where(PushSubscription.user_id == user_id))
        or 0
    )


# --------------------------------------------------------------------------- #
# What goes in it
# --------------------------------------------------------------------------- #
def needs_you_words(site: str) -> str:
    return (
        f"{site_label(site)} wants you to confirm it's you — open it, "
        "then press Continue"
    )


async def gather(db: AsyncSession, user_id: uuid.UUID, since: datetime) -> words.Digest:
    """The new bot finds since ``since``, best first, and what waits on the
    user now."""
    rows = (
        await db.execute(
            select(ScoutFinding, ScoutRun.criteria)
            .join(ScoutRun, ScoutRun.id == ScoutFinding.run_id)
            .where(
                ScoutFinding.user_id == user_id,
                ScoutRun.driver == DRIVER_BOT,
                ScoutFinding.created_at >= since,
                ScoutFinding.outcome.in_((PICKED, BELOW_BAR)),
                ScoutFinding.saved_job_id.is_(None),
            )
            .order_by(ScoutFinding.fit_score.desc(), ScoutFinding.created_at.desc())
            .limit(500)
        )
    ).all()
    seen: set[str] = set()
    top, new, great = [], 0, 0
    for f, criteria in rows:
        if f.url_key in seen:
            continue
        seen.add(f.url_key)
        new += 1
        b = band(f.fit_score, int((criteria or {}).get("min_fit", 6)))
        if b == "best":
            great += 1
        if len(top) < words.TOP:
            top.append(
                words.TopJob(
                    id=str(f.id),
                    title=f.title,
                    company=f.company,
                    fit=f.fit_score,
                    band=b,
                    source=f.source,
                    why=words.why_chips(f.why_fit),
                    url=f.url,
                    location=f.location,
                    ai_note=f.ai_note,
                    # Fits, then the gaps (spec 082 R4): every reason.
                    reasons=words.all_reasons(f.why_fit)
                    + tuple(
                        (g, False)
                        for g in scout_results.reason_list(f.gaps, DRIVER_BOT)
                    ),
                )
            )
    filtered = await db.scalar(
        select(func.count()).where(
            ScoutDrop.user_id == user_id, ScoutDrop.created_at >= since
        )
    )
    needs = tuple(
        needs_you_words(h.site)
        for h in await health.all_sites(db, user_id)
        if h.status == HEALTH_NEEDS_YOU
    )
    return words.Digest(
        new=new,
        great=great,
        filtered=int(filtered or 0),
        needs_you=needs,
        top=tuple(top),
    )


async def today(db: AsyncSession, user_id: uuid.UUID) -> dict:
    """The in-app "Today" card: the bots' new finds of the last 24 hours, and
    ``to_review``, the one count of found jobs waiting on the user (the same
    number as the nav badge, Needs you and Results' New). Out-of-date bot
    scores are refreshed first (050 C); the caller commits."""
    await scout_results.refresh_scores(db, user_id)
    d = await gather(db, user_id, _now() - WINDOW)
    return {
        "headline": words.headline(d),
        "counts": {
            "new": d.new,
            "great": d.great,
            "filtered": d.filtered,
            "to_review": await scout_results.count_new_for_you(db, user_id),
        },
        "needs_you": list(d.needs_you),
        "top": [
            {
                "id": j.id,
                "title": j.title,
                "company": j.company,
                "fit": j.fit,
                "band": j.band,
                "source": j.source,
                "why": list(j.why),
                "url": j.url,
                "location": j.location,
                "ai_note": j.ai_note,
                "reasons": [{"text": t, "plus": p} for t, p in j.reasons],
            }
            for j in d.top
        ],
    }


# --------------------------------------------------------------------------- #
# Sending
# --------------------------------------------------------------------------- #
def _link(path: str, token: str) -> str:
    return f"{api_url()}/v1/notify/{path}?t={token}"


def unsubscribe_link(user_id: uuid.UUID) -> str:
    return _link(
        "unsubscribe", tokens.make(settings.notify_secret, tokens.UNSUBSCRIBE, user_id)
    )


def keep_link(user_id: uuid.UUID, finding_id: str) -> str:
    return _link(
        "keep",
        tokens.make(
            settings.notify_secret, tokens.KEEP, user_id, uuid.UUID(finding_id)
        ),
    )


def email_of(user: User, d: words.Digest) -> mailer.Email:
    unsub = unsubscribe_link(user.id)
    keeps = {j.id: keep_link(user.id, j.id) for j in d.top}
    kw: dict[str, Any] = {
        "app_url": app_url(),
        "keep_links": keeps,
        "unsubscribe_url": unsub,
    }
    return mailer.Email(
        to=user.email,
        subject=words.headline(d),
        text=words.text(d, **kw),
        html=words.html_body(d, **kw),
        headers={
            "List-Unsubscribe": f"<{unsub}>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
    )


PushFn = Callable[[webpush.Device, dict], Awaitable[None]]


async def _push_all(
    db: AsyncSession, user_id: uuid.UUID, note: dict, push: PushFn
) -> int:
    sent = 0
    devices = list(
        await db.scalars(
            select(PushSubscription).where(PushSubscription.user_id == user_id)
        )
    )
    for dev in devices:
        try:
            await push(webpush.Device(dev.endpoint, dev.p256dh, dev.auth), note)
        except webpush.Gone:
            await db.delete(dev)
            continue
        except Exception:  # noqa: BLE001 — one device never stops the rest
            dev.failures += 1
            logger.info("push failed device=%s failures=%s", dev.id, dev.failures)
            if dev.failures >= MAX_FAILURES:
                await db.delete(dev)
            continue
        dev.failures = 0
        dev.last_ok_at = _now()
        sent += 1
    return sent


def _local_now(p: NotifyPrefs, now: datetime) -> datetime:
    return now.astimezone(sched.zone(p.tz) or UTC)


def is_due(p: NotifyPrefs, now: datetime) -> bool:
    """Its time today has come and today's summary hasn't gone out."""
    if not (p.push_on or p.email_on):
        return False
    at = sched.parse_time(p.digest_time) or sched.parse_time(DEFAULT_TIME)
    local = _local_now(p, now)
    if (local.hour, local.minute) < (at.hour, at.minute):
        return False
    return p.last_sent_on != local.date()


async def send_one(
    db: AsyncSession,
    user: User,
    p: NotifyPrefs,
    now: datetime,
    *,
    mail: mailer.Sender | None,
    push: PushFn | None,
) -> dict:
    """Send one user's summary when there's news. Marks today as done
    either way, so a quiet day sends nothing and isn't tried again."""
    since = p.last_sent_at or (now - WINDOW)
    since = max(since, now - timedelta(days=3))
    d = await gather(db, user.id, since)
    out = {"push": 0, "email": False}
    if d.has_news:
        if p.push_on and push is not None:
            out["push"] = await _push_all(
                db, user.id, words.push_note(d, app_url()), push
            )
        if p.email_on and mail is not None and api_url() and settings.notify_secret:
            try:
                await mail.send(email_of(user, d))
                out["email"] = True
            except Exception:  # noqa: BLE001 — push still counts; log the status only
                logger.info("digest email failed user=%s", user.id, exc_info=True)
    p.last_sent_on = _local_now(p, now).date()
    p.last_sent_at = now
    return out


async def send_due(
    db: AsyncSession,
    now: datetime | None = None,
    *,
    mail: mailer.Sender | None = None,
    push: PushFn | None = None,
) -> int:
    """Every summary whose time has come. Returns how many users got one."""
    now = now or _now()
    rows = (
        await db.execute(
            select(NotifyPrefs, User)
            .join(User, User.id == NotifyPrefs.user_id)
            .where(
                (NotifyPrefs.push_on.is_(True)) | (NotifyPrefs.email_on.is_(True)),
                User.deleted_at.is_(None),
            )
        )
    ).all()
    due = [(p.user_id, _local_now(p, now).date()) for p, _ in rows if is_due(p, now)]
    done = 0
    for user_id, today in due:
        # Claim today's summary first and commit, then send: a second server,
        # or this one after a restart, finds it claimed and sends nothing.
        if not await claim(db, user_id, today):
            continue
        p = await db.get(NotifyPrefs, user_id, populate_existing=True)
        user = await db.get(User, user_id)
        if p is None or user is None:
            continue
        try:
            result = await send_one(db, user, p, now, mail=mail, push=push)
            await db.commit()
        except Exception:  # noqa: BLE001 — one user never stops the rest
            logger.exception("digest failed user=%s", user_id)
            await db.rollback()
            continue
        if result["push"] or result["email"]:
            done += 1
    return done


async def claim(db: AsyncSession, user_id: uuid.UUID, today) -> bool:
    """Mark today's summary as taken for this user — only if nobody did yet —
    and commit. True when this call took it."""
    result = await db.execute(
        update(NotifyPrefs)
        .where(
            NotifyPrefs.user_id == user_id,
            NotifyPrefs.last_sent_on.is_distinct_from(today),
        )
        .values(last_sent_on=today)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return result.rowcount == 1


async def digest_job(sessions=None) -> None:
    """The scheduler's tick. Never raises."""
    from app.services.bots import engine

    try:
        mail = mailer.sender() if email_ready() else None
        push = None
        client = None
        if push_ready():
            key = webpush.private_key(settings.vapid_private_key)
            client = httpx.AsyncClient()

            async def push(device: webpush.Device, note: dict) -> None:
                await webpush.send(
                    client, device, note, key=key, subject=settings.vapid_subject
                )

        try:
            async with (sessions or engine.session_factory())() as db:
                n = await send_due(db, mail=mail, push=push)
            if n:
                logger.info("morning summaries sent=%s", n)
        finally:
            if client is not None:
                await client.aclose()
    except Exception:  # noqa: BLE001
        logger.exception("digest tick failed")
