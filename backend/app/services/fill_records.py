"""Fill records: store one, list a user's, and work out the real fill rate
(spec 060). Never a value, a label or a question: see ``models/fill_record``.
"""

import uuid
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import noload, selectinload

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
# History never reaches further back than this, whatever is asked.
MAX_DAYS = 90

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
        shared=data.get("shared"),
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
            method=b.get("method") or None,
            driver=b.get("driver") or None,
            field_key=b.get("field_key") or None,
            match_layer=b.get("match_layer") or None,
            hinted=b.get("hinted"),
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
    with_boxes: bool = False,
) -> dict[str, Any]:
    """The user's records since ``since`` (30 days by default, never more
    than 90 days back), newest first, with totals and the fill rate per
    system, per version and per match layer (084). The rate is verified
    boxes over boxes Job Catcher had an answer for. The totals are summed by
    the database; only ``limit`` records are read, and their boxes only when
    ``with_boxes`` asks."""
    oldest = datetime.now(UTC) - timedelta(days=MAX_DAYS)
    since = max(_aware(since), oldest) if since else default_since()
    where = [FillRecord.user_id == user_id, FillRecord.created_at >= since]
    if system:
        where.append(FillRecord.system == system)
    if version:
        where.append(FillRecord.version == version)
    rows = list(
        (
            await db.scalars(
                select(FillRecord)
                .where(*where)
                .options(
                    selectinload(FillRecord.boxes)
                    if with_boxes
                    else noload(FillRecord.boxes)
                )
                .order_by(FillRecord.created_at.desc(), FillRecord.id.desc())
                .limit(max(1, min(limit, LIST_MAX)))
            )
        ).all()
    )
    return {
        "since": since,
        "records": rows,
        "summary": {
            "totals": (await _rollups(db, where))[0],
            "by_system": await _rollups(db, where, FillRecord.system),
            "by_version": await _rollups(db, where, FillRecord.version),
            "by_layer": await _by_layer(db, where),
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


async def _rollups(
    db: AsyncSession, where: list[Any], by: Any = None
) -> list[dict[str, Any]]:
    """Counts summed in SQL: one row for everything, or one per ``by`` value
    (most records first)."""
    sums = [func.coalesce(func.sum(getattr(FillRecord, n)), 0).label(n) for n in _SUMS]
    q = select(func.count(FillRecord.id).label("records"), *sums).where(*where)
    if by is not None:
        q = q.add_columns(by.label("key")).group_by(by)
    out = []
    for row in (await db.execute(q)).mappings():
        item: dict[str, Any] = {} if by is None else {by.key: row["key"]}
        item["records"] = int(row["records"])
        for name in _SUMS:
            item[name] = int(row[name])
        known = item["answer_known"]
        # None while nothing was written: never a made-up 0% or 100%.
        item["verified_rate"] = round(item["verified"] / known, 3) if known else None
        out.append(item)
    if by is None:
        return out
    return sorted(out, key=lambda g: (-g["records"], g[by.key]))


async def _by_layer(db: AsyncSession, where: list[Any]) -> list[dict[str, Any]]:
    """The fill rate per match layer (084, contracts section 8), over the
    boxes of the same records: verified boxes over boxes written. ``None``
    is today's path (a box no layer named). Most boxes first."""
    wrote = case((FillBoxOutcome.outcome.in_(_WROTE), 1), else_=0)
    held = case((FillBoxOutcome.outcome == "verified", 1), else_=0)
    rows = await db.execute(
        select(
            FillBoxOutcome.match_layer,
            func.count(FillBoxOutcome.id),
            func.coalesce(func.sum(wrote), 0),
            func.coalesce(func.sum(held), 0),
        )
        .join(FillRecord, FillRecord.id == FillBoxOutcome.fill_record_id)
        .where(*where)
        .group_by(FillBoxOutcome.match_layer)
    )
    out = []
    for layer, boxes, known, verified in rows.all():
        known, verified = int(known), int(verified)
        out.append(
            {
                "match_layer": layer,
                "boxes": int(boxes),
                "answer_known": known,
                "verified": verified,
                "verified_rate": round(verified / known, 3) if known else None,
            }
        )
    return sorted(out, key=lambda g: (-g["boxes"], g["match_layer"] or ""))
