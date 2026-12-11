"""Where it's been (spec 070 A): every stage move of a saved job, with when,
from, to and why.

Rows are written by :func:`record_move` (called only from
``services/tracker.move_job_to_stage``, on a real change) and
:func:`record_saved` (called from ``services/saved_jobs.save_job``, the one
place a saved job is made). Read back newest first by :func:`history`, each
with a ready sentence: "Moved to Interview by an email: "Next steps" ·
Tue, Dec 8, 3:14 PM".
"""

import uuid
from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import (
    ORIGIN_CLAUDE,
    ORIGIN_EMAIL,
    ORIGIN_EXTENSION,
    ORIGIN_SCOUT,
    SavedJob,
)
from app.models.stage_change import (
    SOURCE_ASSISTANT,
    SOURCE_BOT,
    SOURCE_EMAIL,
    SOURCE_JOB_CATCHER,
    SOURCE_YOU,
    SOURCES,
    StageChange,
)

# A move from no stage: the job showed in the first stage; with no stages at
# all, this.
NO_STAGE = "No stage"
DETAIL_MAX = 500

# What a saved job's origin says saved it.
_SAVED_BY = {
    ORIGIN_SCOUT: SOURCE_BOT,
    ORIGIN_EMAIL: SOURCE_EMAIL,
    ORIGIN_EXTENSION: SOURCE_JOB_CATCHER,
    ORIGIN_CLAUDE: SOURCE_ASSISTANT,
}

# "Moved to X <by …>"
_BY = {
    "you": "by you",
    "email": "by an email",
    "job_catcher": "by Job Catcher",
    "apply_for_me": "by Apply for me",
    "assistant": "by the assistant",
    "sync": "from a job site's list",
    "undo": "by Undo",
    "bot": "by a bot",
}
# "Saved <by …>"
_SAVED = {
    "you": "by you",
    "email": "from an email",
    "job_catcher": "with Job Catcher",
    "apply_for_me": "by Apply for me",
    "assistant": "by the assistant",
    "sync": "from a job site's list",
    "undo": "by Undo",
    "bot": "by a bot",
}


def source_for_origin(origin: str | None) -> str:
    """Who saved a job, from how it got here: the user when it doesn't say."""
    return _SAVED_BY.get(origin or "", SOURCE_YOU)


def _check(source: str) -> None:
    if source not in SOURCES:  # a programming error, never the user's
        raise ValueError(f"unknown stage-change source {source!r}")


def _detail(detail: str | None) -> str | None:
    text = " ".join((detail or "").split())
    return text[:DETAIL_MAX] or None


async def _first_stage(db: AsyncSession, user_id: uuid.UUID) -> PipelineStage | None:
    return await db.scalar(
        select(PipelineStage)
        .where(PipelineStage.user_id == user_id)
        .order_by(PipelineStage.sort_order)
        .limit(1)
    )


async def _shown_name(
    db: AsyncSession, user_id: uuid.UUID, stage_id: uuid.UUID | None
) -> str:
    """The stage's name, or for no stage the first one (where it shows)."""
    stage = (
        await db.get(PipelineStage, stage_id)
        if stage_id is not None
        else await _first_stage(db, user_id)
    )
    return stage.name if stage is not None else NO_STAGE


async def record_move(
    db: AsyncSession,
    sj: SavedJob,
    from_stage_id: uuid.UUID | None,
    to_stage_id: uuid.UUID | None,
    *,
    source: str,
    detail: str | None = None,
    at: datetime | None = None,
) -> StageChange:
    """One real move (the caller has checked the stage changed)."""
    _check(source)
    row = StageChange(
        id=uuid.uuid4(),
        user_id=sj.user_id,
        saved_job_id=sj.id,
        from_stage_id=from_stage_id,
        to_stage_id=to_stage_id,
        from_name=await _shown_name(db, sj.user_id, from_stage_id),
        to_name=await _shown_name(db, sj.user_id, to_stage_id),
        source=source,
        detail=_detail(detail),
        at=at or datetime.now(UTC),
    )
    db.add(row)
    return row


async def record_saved(
    db: AsyncSession, sj: SavedJob, *, source: str, detail: str | None = None
) -> StageChange:
    """The first row: the job saved, in the stage it shows in."""
    _check(source)
    row = StageChange(
        id=uuid.uuid4(),
        user_id=sj.user_id,
        saved_job_id=sj.id,
        from_stage_id=None,
        to_stage_id=sj.pipeline_stage_id,
        from_name=None,
        to_name=await _shown_name(db, sj.user_id, sj.pipeline_stage_id),
        source=source,
        detail=_detail(detail),
        at=datetime.now(UTC),
    )
    db.add(row)
    return row


def _zone(tz: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(tz) if tz else ZoneInfo("UTC")
    except (ZoneInfoNotFoundError, ValueError, OSError):
        # Not a zone ("America" is a folder of them, which raises an OSError).
        return ZoneInfo("UTC")


def when_text(at: datetime, tz: str | None = None) -> str:
    """ "Tue, Dec 8, 3:14 PM" in the reader's time zone (UTC when unknown)."""
    if at.tzinfo is None:  # SQLite hands back naive UTC
        at = at.replace(tzinfo=UTC)
    local = at.astimezone(_zone(tz))
    hour = local.hour % 12 or 12
    return (
        f"{local:%a}, {local:%b} {local.day}, "
        f"{hour}:{local:%M} {'AM' if local.hour < 12 else 'PM'}"
    )


def sentence(row: StageChange, tz: str | None = None) -> str:
    """ "Moved to Interview by an email: "Next steps" · Tue, Dec 8, 3:14 PM"."""
    if row.from_name is None:
        what = f"Saved {_SAVED.get(row.source, '')}".rstrip()
        if row.to_name and row.to_name != NO_STAGE:
            what += f" in {row.to_name}"
    else:
        what = f"Moved to {row.to_name} {_BY.get(row.source, '')}".rstrip()
    if row.detail and row.source == "email":
        # The email's subject. Other details (a run's id) are for the app,
        # not for reading.
        what += f": “{row.detail}”"
    return f"{what} · {when_text(row.at, tz)}"


async def history(
    db: AsyncSession,
    saved_job_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    tz: str | None = None,
) -> list[dict]:
    """The job's moves, newest first; only its owner may read them (404)."""
    owned = await db.scalar(
        select(SavedJob.id).where(
            SavedJob.id == saved_job_id, SavedJob.user_id == user_id
        )
    )
    if owned is None:
        raise HTTPException(status_code=404, detail="Saved job not found")
    rows = (
        await db.scalars(
            select(StageChange)
            .where(
                StageChange.saved_job_id == saved_job_id,
                StageChange.user_id == user_id,
            )
            .order_by(StageChange.at.desc(), StageChange.id.desc())
        )
    ).all()
    out = []
    for r in rows:
        at = r.at if r.at.tzinfo is not None else r.at.replace(tzinfo=UTC)
        out.append(
            {
                "id": r.id,
                "at": at,
                "from_stage_id": r.from_stage_id,
                "to_stage_id": r.to_stage_id,
                "from_name": r.from_name,
                "to_name": r.to_name,
                "source": r.source,
                "detail": r.detail,
                "sentence": sentence(r, tz),
            }
        )
    return out
