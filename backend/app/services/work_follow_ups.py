"""Answers kept per past job (spec 085 part C): read, merge and export.

"Reason for leaving", "Supervisor", "Supervisor's phone" and "May we
contact?" belong to ONE job of the user's, so they are kept per job
(``WorkFollowUp``), never as a custom answer that would fill any question
on any site. Nothing here logs a value or a job's name: counts and ids only.
"""

import logging
import re
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.work_follow_up import WorkFollowUp
from app.services import work_switch

logger = logging.getLogger(__name__)

KINDS = ("reason_leaving", "supervisor", "supervisor_phone", "may_contact")
MAX_LEN = {
    "reason_leaving": 200,
    "supervisor": 200,
    "supervisor_phone": 40,
    # Yes, No, or the user's own exact choice ("N/A", "Prefer not to say"):
    # never read as Yes or No.
    "may_contact": 100,
}
# One line of text: no line breaks or other control characters.
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def one_line(value: str) -> bool:
    return not _CONTROL.search(value)


async def mine(db: AsyncSession, user_id: uuid.UUID) -> list[WorkFollowUp]:
    rows = await db.scalars(
        select(WorkFollowUp)
        .where(WorkFollowUp.user_id == user_id)
        .order_by(WorkFollowUp.updated_at, WorkFollowUp.job_key)
    )
    return list(rows)


async def save(
    db: AsyncSession,
    user_id: uuid.UUID,
    job_key: str,
    job_label: str,
    answers: dict[str, str],
) -> WorkFollowUp:
    """Merge ``answers`` into the job's row (made when new). An empty answer
    takes that one back; a label given replaces the old one."""
    row = await db.scalar(
        select(WorkFollowUp).where(
            WorkFollowUp.user_id == user_id, WorkFollowUp.job_key == job_key
        )
    )
    if row is None:
        row = WorkFollowUp(
            id=uuid.uuid4(),
            user_id=user_id,
            job_key=job_key,
            job_label=job_label or "",
            answers={},
        )
        db.add(row)
    kept = dict(row.answers or {})
    for kind, value in answers.items():
        value = value.strip()
        if value:
            kept[kind] = value
        else:
            kept.pop(kind, None)
    row.answers = kept
    if job_label:
        row.job_label = job_label
    await db.flush()
    logger.info("work follow-up saved: row=%s answers=%d", row.id, len(kept))
    return row


async def bundle_part(db: AsyncSession, user) -> dict:
    """The bundle's ``work`` part: this user's mode and, only when it is
    ``on``, their kept answers by job key."""
    mode = await work_switch.mode_for(db, user)
    if mode != "on":
        return {"mode": "off", "follow_ups": []}
    rows = await mine(db, user.id)
    return {
        "mode": "on",
        "follow_ups": [
            {"job_key": r.job_key, "answers": dict(r.answers)}
            for r in rows
            if r.answers
        ],
    }


async def export_rows(db: AsyncSession, user_id: uuid.UUID) -> list[dict]:
    """The data export's ``work_follow_ups``: every kept answer, per job."""
    return [
        {
            "job_key": r.job_key,
            "job_label": r.job_label,
            "answers": dict(r.answers or {}),
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in await mine(db, user_id)
    ]
