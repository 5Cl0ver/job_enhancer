"""Tracker service — pipeline stage CRUD and job movement."""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pipeline_stage import DEFAULT_STAGES, PipelineStage
from app.models.saved_job import SavedJob
from app.schemas.pipeline_stage import PipelineStageCreate, PipelineStageUpdate
from app.services import stage_history


async def seed_default_stages(
    db: AsyncSession, user_id: uuid.UUID
) -> list[PipelineStage]:
    """Create the 8 default Kanban stages for a new user."""
    stages = []
    for stage_data in DEFAULT_STAGES:
        stage = PipelineStage(
            id=uuid.uuid4(),
            user_id=user_id,
            is_default=True,
            **stage_data,
        )
        db.add(stage)
        stages.append(stage)
    await db.flush()
    return stages


async def list_stages(db: AsyncSession, user_id: uuid.UUID) -> Sequence[PipelineStage]:
    result = await db.execute(
        select(PipelineStage)
        .where(PipelineStage.user_id == user_id)
        .order_by(PipelineStage.sort_order)
    )
    return result.scalars().all()


async def get_stage(
    db: AsyncSession, stage_id: uuid.UUID, user_id: uuid.UUID
) -> PipelineStage:
    stage = await db.scalar(
        select(PipelineStage).where(
            PipelineStage.id == stage_id, PipelineStage.user_id == user_id
        )
    )
    if not stage:
        raise HTTPException(status_code=404, detail="Pipeline stage not found")
    return stage


async def _refuse_same_name(
    db: AsyncSession, user_id: uuid.UUID, name: str, keep: uuid.UUID | None = None
) -> None:
    """One stage per name, whatever its capitals or spaces (069 A): "Phone
    screen" next to "Phone Screen" is refused, naming the one there."""
    want = " ".join(name.split()).casefold()
    for stage in await list_stages(db, user_id):
        if stage.id != keep and " ".join(stage.name.split()).casefold() == want:
            raise HTTPException(
                status_code=409,
                detail=f"You already have a stage called {stage.name}",
            )


async def create_stage(
    db: AsyncSession, user_id: uuid.UUID, data: PipelineStageCreate
) -> PipelineStage:
    values = data.model_dump()
    values["name"] = " ".join(values["name"].split())
    if not values["name"]:
        raise HTTPException(status_code=422, detail="Give the stage a name")
    await _refuse_same_name(db, user_id, values["name"])
    if values.get("sort_order") is None:
        # No place given: after the last stage, so the first stage (where
        # new saves land) stays first.
        top = await db.scalar(
            select(func.max(PipelineStage.sort_order)).where(
                PipelineStage.user_id == user_id
            )
        )
        values["sort_order"] = (top or 0) + 1
    stage = PipelineStage(id=uuid.uuid4(), user_id=user_id, **values)
    db.add(stage)
    try:
        await db.flush()
    except Exception:
        raise HTTPException(
            status_code=409, detail="A stage with that name already exists"
        ) from None
    return stage


async def update_stage(
    db: AsyncSession,
    stage_id: uuid.UUID,
    user_id: uuid.UUID,
    data: PipelineStageUpdate,
) -> PipelineStage:
    stage = await get_stage(db, stage_id, user_id)
    values = data.model_dump(exclude_unset=True)
    if values.get("name") is not None:
        values["name"] = " ".join(values["name"].split())
        if not values["name"]:
            raise HTTPException(status_code=422, detail="Give the stage a name")
        await _refuse_same_name(db, user_id, values["name"], keep=stage.id)
    for key, value in values.items():
        setattr(stage, key, value)
    await db.flush()
    return stage


async def delete_stage(
    db: AsyncSession, stage_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    stage = await get_stage(db, stage_id, user_id)
    if stage.is_default:
        raise HTTPException(
            status_code=400, detail="Cannot delete a default pipeline stage"
        )
    await db.delete(stage)
    await db.flush()


async def _applied_order(db: AsyncSession, user_id: uuid.UUID) -> int | None:
    return await db.scalar(
        select(PipelineStage.sort_order).where(
            PipelineStage.user_id == user_id, PipelineStage.name == "Applied"
        )
    )


async def move_job_to_stage(
    db: AsyncSession,
    saved_job_id: uuid.UUID,
    stage_id: uuid.UUID | None,
    user_id: uuid.UUID,
    *,
    source: str,
    detail: str | None = None,
) -> SavedJob:
    """Move a saved job to a new pipeline stage, tracking timestamps.

    The one place a stage changes (spec 070 A): a real change also writes a
    row to the job's history, saying what moved it (``source``, one of
    ``models.stage_change.SOURCES``) and why (``detail``: an email's subject,
    a run's id). A move to where it already is writes nothing."""
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    if not sj:
        raise HTTPException(status_code=404, detail="Saved job not found")

    now = datetime.now(tz=UTC)

    stage = None
    if stage_id is not None:
        # Validate stage belongs to this user
        stage = await get_stage(db, stage_id, user_id)
        # Set applied_at once when moving to "Applied"
        if stage.name == "Applied" and sj.applied_at is None:
            sj.applied_at = now
    if sj.applied_at is not None:
        # Back before Applied (or to no stage, which shows as the first):
        # it isn't applied any more.
        applied = await _applied_order(db, user_id)
        order = stage.sort_order if stage is not None else None
        if applied is not None and (order is None or order < applied):
            sj.applied_at = None

    if sj.pipeline_stage_id != stage_id:
        await stage_history.record_move(
            db, sj, sj.pipeline_stage_id, stage_id, source=source, detail=detail, at=now
        )
        sj.pipeline_stage_id = stage_id
        sj.last_stage_change = now
    await db.flush()
    return sj


async def advance_to(
    db: AsyncSession,
    sj: SavedJob,
    stage: PipelineStage,
    user_id: uuid.UUID,
    *,
    source: str,
    detail: str | None = None,
) -> bool:
    """Move a job to ``stage`` only if that is further on than where it is
    (the same rule email updates use): never backwards. True if it moved."""
    if sj.pipeline_stage_id is not None:
        current = await db.scalar(
            select(PipelineStage.sort_order).where(
                PipelineStage.id == sj.pipeline_stage_id
            )
        )
        if current is not None and stage.sort_order <= current:
            return False
    await move_job_to_stage(db, sj.id, stage.id, user_id, source=source, detail=detail)
    return True
