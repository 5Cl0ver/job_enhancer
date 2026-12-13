"""Site health: per user and site, whether the bot can read it now (spec 046,
data-model "State: SiteHealth").

- ok → needs_you: a site showed a check (captcha, sign-in wall, too many
  requests). Only the user's Continue brings it back.
- ok → not_reading: ``NOT_READING_AFTER`` problems in a row. The bot tries
  again after ``RETRY_AFTER``; the next good read makes it ok.
- ok → limit_reached: the day's limit is used; ok again the next day.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import (
    BOARDS,
    HEALTH_LIMIT,
    HEALTH_NEEDS_YOU,
    HEALTH_NOT_READING,
    HEALTH_OK,
    SiteHealth,
)
from app.models.user import User

NOT_READING_AFTER = 2
RETRY_AFTER = timedelta(hours=6)


def _now() -> datetime:
    return datetime.now(UTC)


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


async def all_sites(db: AsyncSession, user_id: uuid.UUID) -> list[SiteHealth]:
    return list(
        await db.scalars(
            select(SiteHealth)
            .where(SiteHealth.user_id == user_id)
            .order_by(SiteHealth.site)
        )
    )


async def boards_on(db: AsyncSession, user_id: uuid.UUID) -> bool:
    """The account's "Job boards in your browser" switch (spec 082)."""
    return bool(await db.scalar(select(User.browser_boards).where(User.id == user_id)))


async def shown_sites(db: AsyncSession, user_id: uuid.UUID) -> list[SiteHealth]:
    """The sites whose health the user sees (app, Job Catcher, needs-you):
    with the switch off the boards are left out, so an old check on Indeed
    never asks for anything (spec 082)."""
    rows = await all_sites(db, user_id)
    if await boards_on(db, user_id):
        return rows
    return [h for h in rows if h.site not in BOARDS]


async def row(db: AsyncSession, user_id: uuid.UUID, site: str) -> SiteHealth:
    found = await db.scalar(
        select(SiteHealth).where(SiteHealth.user_id == user_id, SiteHealth.site == site)
    )
    if found is None:
        found = SiteHealth(
            id=uuid.uuid4(),
            user_id=user_id,
            site=site[:30],
            status=HEALTH_OK,
            failures_in_row=0,
        )
        db.add(found)
        await db.flush()
    return found


def skip_reason(health: SiteHealth | None, now: datetime | None = None) -> str | None:
    """Why the bot leaves this site out right now, or None."""
    if health is None:
        return None
    now = now or _now()
    if health.status == HEALTH_NEEDS_YOU:
        return "waiting for you to clear a check"
    last = _utc(health.last_problem_at)
    if health.status == HEALTH_NOT_READING and last and now - last < RETRY_AFTER:
        return "not reading right"
    if health.status == HEALTH_LIMIT and last and last.date() == now.date():
        return "today's limit is used"
    return None


async def mark_ok(db: AsyncSession, user_id: uuid.UUID, site: str) -> None:
    h = await row(db, user_id, site)
    if h.status != HEALTH_NEEDS_YOU:
        h.status = HEALTH_OK
    h.last_ok_at = _now()
    h.failures_in_row = 0
    h.problem = None


async def mark_problem(
    db: AsyncSession,
    user_id: uuid.UUID,
    site: str,
    problem: str,
    *,
    status: str | None = None,
) -> SiteHealth:
    """One problem reading a site. ``status`` forces a state (a check →
    needs_you, a used limit → limit_reached); otherwise problems in a row
    make it not_reading."""
    h = await row(db, user_id, site)
    now = _now()
    h.failures_in_row = int(h.failures_in_row or 0) + (
        0 if status == HEALTH_LIMIT else 1
    )
    h.last_problem_at = now
    h.problem = problem[:200]
    if status is not None:
        h.status = status
        if status == HEALTH_NEEDS_YOU and h.waiting_since is None:
            h.waiting_since = now
    elif h.failures_in_row >= NOT_READING_AFTER and h.status != HEALTH_NEEDS_YOU:
        h.status = HEALTH_NOT_READING
    return h


async def cleared(db: AsyncSession, user_id: uuid.UUID, site: str) -> SiteHealth:
    """The user pressed Continue: the site is ok to read again."""
    h = await row(db, user_id, site)
    h.status = HEALTH_OK
    h.waiting_since = None
    h.failures_in_row = 0
    h.problem = None
    return h
