"""Fill records: store one, list a user's, and work out the real fill rate
(spec 060). Never a value, a label or a question: see ``models/fill_record``.
"""

import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.saved_job import SavedJob

OUTCOMES = (
    "verified",
    "did_not_stick",
    "invalid",
    "left_no_answer",
    "left_risky",
    "left_unsure",
    "changed_by_user",
)

MAX_BOXES = 300
LIST_MAX = 200
DEFAULT_DAYS = 30

# Job Catcher had an answer and wrote it: what the fill rate is measured over.
_WROTE = ("verified", "did_not_stick", "invalid", "changed_by_user")


def _counts(boxes: Iterable[dict[str, Any]]) -> dict[str, int]:
    n = dict.fromkeys(OUTCOMES, 0)
    for b in boxes:
        n[b["outcome"]] += 1
    return {
        "answer_known": sum(n[o] for o in _WROTE),
        "verified": n["verified"],
        "did_not_stick": n["did_not_stick"],
        "invalid": n["invalid"],
        "left_for_user": n["left_no_answer"] + n["left_risky"],
        "left_unsure": n["left_unsure"],
        "changed_by_user": n["changed_by_user"],
    }


async def _find(
    db: AsyncSession, user_id: uuid.UUID, install_id: str, client_record_id: str
) -> FillRecord | None:
    return await db.scalar(
        select(FillRecord).where(
            FillRecord.user_id == user_id,
            FillRecord.install_id == install_id,
            FillRecord.client_record_id == client_record_id,
        )
    )


async def store(
    db: AsyncSession, user_id: uuid.UUID, data: dict[str, Any]
) -> tuple[FillRecord, bool]:
    """Keep one fill record. The same (install, client record id) sent again
    is the record already kept: ``(record, False)``, nothing written."""
    existing = await _find(db, user_id, data["install_id"], data["client_record_id"])
    if existing is not None:
        return existing, False
    # Only the user's own saved job is ever linked; anything else is no job.
    job_id = data.get("saved_job_id")
    if job_id is not None:
        job_id = await db.scalar(
            select(SavedJob.id).where(
                SavedJob.id == job_id, SavedJob.user_id == user_id
            )
        )
    boxes = data["boxes"]
    record = FillRecord(
        user_id=user_id,
        install_id=data["install_id"],
        client_record_id=data["client_record_id"],
        version=data["version"],
        saved_job_id=job_id,
        job_confidence=data["job_confidence"] if job_id else "none",
        system=data["system"],
        host=data["host"],
        step_index=data["step_index"],
        step_kind=data["step_kind"],
        trigger=data["trigger"],
        duration_ms=data["duration_ms"],
        boxes_seen=max(data.get("boxes_seen") or 0, len(boxes)),
        created_at=datetime.now(UTC),
        **_counts(boxes),
    )
    record.boxes = [
        FillBoxOutcome(
            position=i,
            meaning=b["meaning"],
            widget=b["widget"],
            source=b["source"],
            outcome=b["outcome"],
            reason_code=b.get("reason_code") or None,
        )
        for i, b in enumerate(boxes)
    ]
    try:
        async with db.begin_nested():
            db.add(record)
    except IntegrityError:
        # The same record arriving twice at once: the first one stands.
        again = await _find(db, user_id, data["install_id"], data["client_record_id"])
        if again is None:
            raise
        return again, False
    return record, True


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def default_since() -> datetime:
    return datetime.now(UTC) - timedelta(days=DEFAULT_DAYS)


async def history(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    since: datetime | None = None,
    system: str | None = None,
    version: str | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    """The user's records since ``since`` (30 days by default), newest first,
    with totals and the fill rate per system and per version. The rate is
    verified boxes over boxes Job Catcher had an answer for."""
    since = _aware(since) if since else default_since()
    q = select(FillRecord).where(
        FillRecord.user_id == user_id, FillRecord.created_at >= since
    )
    if system:
        q = q.where(FillRecord.system == system)
    if version:
        q = q.where(FillRecord.version == version)
    rows = list(
        (
            await db.scalars(
                q.order_by(FillRecord.created_at.desc(), FillRecord.id.desc())
            )
        ).all()
    )
    return {
        "since": since,
        "records": rows[: max(1, min(limit, LIST_MAX))],
        "summary": {
            "totals": _rollup(rows),
            "by_system": _grouped(rows, "system"),
            "by_version": _grouped(rows, "version"),
        },
    }


_SUMS = (
    "boxes_seen",
    "answer_known",
    "verified",
    "did_not_stick",
    "invalid",
    "left_for_user",
    "left_unsure",
    "changed_by_user",
)


def _rollup(rows: list[FillRecord]) -> dict[str, Any]:
    out: dict[str, Any] = {"records": len(rows)}
    for name in _SUMS:
        out[name] = sum(getattr(r, name) for r in rows)
    known = out["answer_known"]
    # None while nothing was written: never a made-up 0% or 100%.
    out["verified_rate"] = round(out["verified"] / known, 3) if known else None
    return out


def _grouped(rows: list[FillRecord], attr: str) -> list[dict[str, Any]]:
    groups: dict[str, list[FillRecord]] = {}
    for r in rows:
        groups.setdefault(getattr(r, attr), []).append(r)
    out = [{attr: key} | _rollup(group) for key, group in groups.items()]
    return sorted(out, key=lambda g: (-g["records"], g[attr]))
