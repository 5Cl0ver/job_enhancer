"""Answers kept per past job (spec 085 part C), under ``/v1/autofill``.

Job Catcher asks "Reason for leaving", "Supervisor", "Supervisor's phone"
and "May we contact?" once per job of the user's résumé and keeps the
answer here; the bundle carries them back while the ``work_experience``
switch is on for the user (``services/work_switch.py``). Only ever the
user's own rows: another user's id is "not found".
"""

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.user import User
from app.models.work_follow_up import WorkFollowUp
from app.services import work_follow_ups as svc

router = APIRouter()


class WorkFollowUpIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_key: str = Field(min_length=1, max_length=255)
    job_label: str = Field("", max_length=300)
    # Some of reason_leaving, supervisor, supervisor_phone, may_contact; an
    # empty string takes that answer back.
    answers: dict[str, str] = Field(min_length=1, max_length=len(svc.KINDS))

    @field_validator("job_key", "job_label")
    @classmethod
    def _one_line(cls, v: str) -> str:
        if not svc.one_line(v):
            raise ValueError("one line only")
        return v.strip()

    @field_validator("answers")
    @classmethod
    def _answers(cls, v: dict[str, str]) -> dict[str, str]:
        for kind, value in v.items():
            if kind not in svc.KINDS:
                raise ValueError(f"unknown question {kind!r}")
            if len(value) > svc.MAX_LEN[kind] or not svc.one_line(value):
                raise ValueError(f"{kind}: one short line")
            if kind == "may_contact" and value.strip() not in ("", "Yes", "No"):
                raise ValueError("may_contact: Yes or No")
        return v


class WorkFollowUpOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    job_key: str
    job_label: str
    answers: dict[str, str]
    updated_at: datetime | None = None


@router.get("/work-follow-ups", response_model=list[WorkFollowUpOut])
async def list_work_follow_ups(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[WorkFollowUpOut]:
    """The user's kept answers, one row per past job (the app; Job Catcher
    gets them in the bundle)."""
    return [WorkFollowUpOut.model_validate(r) for r in await svc.mine(db, user.id)]


@router.put("/work-follow-ups", response_model=WorkFollowUpOut)
async def put_work_follow_up(
    data: WorkFollowUpIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> WorkFollowUpOut:
    """Keep answers for one past job (Job Catcher's card, or the app)."""
    row = await svc.save(db, user.id, data.job_key, data.job_label, data.answers)
    await db.commit()
    await db.refresh(row)
    return WorkFollowUpOut.model_validate(row)


@router.delete("/work-follow-ups/{row_id}", status_code=204)
async def delete_work_follow_up(
    row_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Forget one job's kept answers (in the app)."""
    row = await db.get(WorkFollowUp, row_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="Not found")
    await db.delete(row)
    await db.commit()
    return Response(status_code=204)
