"""Company job feeds a bot reads (spec 046, FR-015).

``detect`` reads a posting or careers link and says which applicant system
hosts it and the company's board there ("greenhouse", "acme"). Feeds come
from the user's saved jobs' apply links, jobs Scout kept, and companies the
user adds; they grow on every run (``seed``).
"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from urllib.parse import parse_qsl, urlsplit

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bots import ATS, CompanyFeed
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.scout import PICKED, SAVED, ScoutFinding

# Feeds one user may have, and new ones a run adds from saved jobs.
MAX_FEEDS = 200
SEED_LOOK = 500
_SLUG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")
_LOCALE = re.compile(r"^[a-z]{2}(?:-[A-Za-z]{2})?$")
_WD_HOST = re.compile(
    r"^([a-z0-9][a-z0-9-]*)\.(wd\d{1,3})\.myworkday(?:jobs|site)\.com$", re.I
)
_RECRUITEE = re.compile(r"^([a-z0-9][a-z0-9-]{0,62})\.recruitee\.com$", re.I)


def _slug(value: str | None) -> str | None:
    value = (value or "").strip()
    return value if _SLUG.match(value) else None


def detect(url: str | None) -> tuple[str, str] | None:
    """(ats, board) for a link on a known applicant system, else None."""
    try:
        parts = urlsplit((url or "").strip())
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    host = parts.hostname.lower().removeprefix("www.")
    segs = [s for s in parts.path.split("/") if s]
    query = dict(parse_qsl(parts.query))
    first = segs[0] if segs else ""

    if host in ("boards.greenhouse.io", "job-boards.greenhouse.io"):
        board = query.get("for") if first == "embed" else first
        return ("greenhouse", b) if (b := _slug(board)) else None
    if host in ("jobs.lever.co", "jobs.eu.lever.co"):
        board = _slug(first)
        if not board:
            return None
        return ("lever", f"eu:{board}" if ".eu." in host else board)
    if host == "jobs.ashbyhq.com":
        return ("ashby", b) if (b := _slug(first)) else None
    if host in ("jobs.smartrecruiters.com", "careers.smartrecruiters.com"):
        return ("smartrecruiters", b) if (b := _slug(first)) else None
    if m := _RECRUITEE.match(host):
        return ("recruitee", m.group(1).lower())
    if m := _WD_HOST.match(host):
        rest = segs[1:] if segs and _LOCALE.match(segs[0]) else segs
        site = _slug(rest[0]) if rest else None
        if site and site.lower() not in ("wday", "job"):
            return ("workday", f"{m.group(1).lower()}|{m.group(2).lower()}|{site}")
    return None


def valid_board(ats: str, board: str) -> bool:
    if ats not in ATS:
        return False
    if ats == "workday":
        parts = board.split("|")
        return (
            len(parts) == 3
            and bool(_slug(parts[0]))
            and bool(re.match(r"^wd\d{1,3}$", parts[1]))
            and bool(_slug(parts[2]))
        )
    if ats == "lever":
        board = board.removeprefix("eu:")
    if ats == "recruitee":
        return bool(_RECRUITEE.match(f"{board}.recruitee.com"))
    return bool(_slug(board))


async def list_feeds(db: AsyncSession, user_id: uuid.UUID) -> list[CompanyFeed]:
    return list(
        await db.scalars(
            select(CompanyFeed)
            .where(CompanyFeed.user_id == user_id)
            .order_by(func.lower(CompanyFeed.company), CompanyFeed.created_at)
        )
    )


async def _count(db: AsyncSession, user_id: uuid.UUID) -> int:
    return (
        await db.scalar(select(func.count()).where(CompanyFeed.user_id == user_id)) or 0
    )


async def add(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    company: str,
    ats: str,
    board: str,
    found_from: str = "user",
) -> tuple[CompanyFeed, bool]:
    """The feed (new or already there) and whether it was added."""
    if not valid_board(ats, board):
        raise HTTPException(status_code=422, detail="That isn't a job list we can read")
    have = await db.scalar(
        select(CompanyFeed).where(
            CompanyFeed.user_id == user_id,
            CompanyFeed.ats == ats,
            CompanyFeed.board == board,
        )
    )
    if have is not None:
        return have, False
    if await _count(db, user_id) >= MAX_FEEDS:
        raise HTTPException(
            status_code=422, detail=f"You can follow up to {MAX_FEEDS} companies"
        )
    name = " ".join((company or "").split())[:255] or board.split("|")[0]
    feed = CompanyFeed(
        id=uuid.uuid4(),
        user_id=user_id,
        company=name,
        ats=ats,
        board=board,
        found_from=found_from,
        created_at=datetime.now(UTC),
    )
    db.add(feed)
    await db.flush()
    return feed, True


async def add_link(
    db: AsyncSession, user_id: uuid.UUID, url: str, company: str = ""
) -> CompanyFeed:
    found = detect(url)
    if found is None:
        raise HTTPException(
            status_code=422,
            detail=(
                "That link isn't on Greenhouse, Lever, Ashby, SmartRecruiters, "
                "Recruitee or Workday."
            ),
        )
    feed, _ = await add(db, user_id, company=company, ats=found[0], board=found[1])
    return feed


async def remove(db: AsyncSession, user_id: uuid.UUID, feed_id: uuid.UUID) -> None:
    feed = await db.scalar(
        select(CompanyFeed).where(
            CompanyFeed.id == feed_id, CompanyFeed.user_id == user_id
        )
    )
    if feed is None:
        raise HTTPException(status_code=404, detail="Company not found")
    await db.delete(feed)
    await db.flush()


async def seed(db: AsyncSession, user_id: uuid.UUID) -> int:
    """Add the feeds behind the user's saved jobs and Scout's kept jobs.
    Returns how many were added."""
    have = {
        (a, b)
        for a, b in (
            await db.execute(
                select(CompanyFeed.ats, CompanyFeed.board).where(
                    CompanyFeed.user_id == user_id
                )
            )
        ).all()
    }
    room = MAX_FEEDS - len(have)
    if room <= 0:
        return 0
    saved = (
        await db.execute(
            select(
                func.coalesce(SavedJob.custom_company, JobListing.company),
                func.coalesce(SavedJob.custom_apply_url, JobListing.apply_url),
            )
            .join(JobListing, SavedJob.job_listing_id == JobListing.id)
            .where(SavedJob.user_id == user_id)
            .order_by(SavedJob.created_at.desc())
            .limit(SEED_LOOK)
        )
    ).all()
    scout = (
        await db.execute(
            select(ScoutFinding.company, ScoutFinding.url)
            .where(
                ScoutFinding.user_id == user_id,
                ScoutFinding.outcome.in_((PICKED, SAVED)),
            )
            .order_by(ScoutFinding.created_at.desc())
            .limit(SEED_LOOK)
        )
    ).all()
    added = 0
    for found_from, rows in (("saved_job", saved), ("scout", scout)):
        for company, url in rows:
            found = detect(url)
            if found is None or found in have or not valid_board(*found):
                continue
            have.add(found)
            db.add(
                CompanyFeed(
                    id=uuid.uuid4(),
                    user_id=user_id,
                    company=" ".join((company or "").split())[:255]
                    or found[1].split("|")[0],
                    ats=found[0],
                    board=found[1],
                    found_from=found_from,
                    created_at=datetime.now(UTC),
                )
            )
            added += 1
            if added >= room:
                break
        if added >= room:
            break
    if added:
        await db.flush()
    return added
