"""The fill-rate watch (spec 085 B2): a hiring system whose fill rate drops
within a day is reported once, so a site changing its pages (Workday, say)
is noticed the day it happens, not after weeks of empty boxes.

Daily, from the fill records Job Catcher already sends (spec 060,
``models/fill_record.py``): for each hiring system, the verified fill rate
(boxes that held what Job Catcher wrote, over boxes it wrote) over the last
day is compared with the 7 days before. A drop of at least ``MIN_DROP``, with
at least ``MIN_BOXES`` boxes written on BOTH sides (a quiet system swings by
chance), files one report in Bugs & ideas (kind ``fill_rate_drop``, section
``job_catcher``, place = the system) per system per day; a second run the
same day changes nothing.

Reads counts only. The report holds the system's name, the two rates and the
two box counts: never a site, a user, a question or a value. Nothing is
stored besides the report; no table or column is added.
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select

from app.models.fill_record import FillRecord

logger = logging.getLogger(__name__)

# A system needs this many boxes written in each window to be judged.
MIN_BOXES = 50
# A drop this big (0.15 = 15 points) is no ordinary swing.
MIN_DROP = 0.15
RECENT = timedelta(days=1)
BASELINE = timedelta(days=7)
KIND = "fill_rate_drop"
SECTION = "job_catcher"


async def _rates(db: Any, start: datetime, end: datetime) -> dict[str, tuple[int, int]]:
    """Each system's (boxes written, boxes that held) between two times."""
    rows = await db.execute(
        select(
            FillRecord.system,
            func.coalesce(func.sum(FillRecord.answer_known), 0),
            func.coalesce(func.sum(FillRecord.verified), 0),
        )
        .where(FillRecord.created_at >= start, FillRecord.created_at < end)
        .group_by(FillRecord.system)
    )
    return {system: (int(wrote), int(held)) for system, wrote, held in rows}


def drops(
    recent: dict[str, tuple[int, int]], baseline: dict[str, tuple[int, int]]
) -> list[dict[str, Any]]:
    """The systems whose rate dropped clearly, with enough boxes on both sides."""
    out = []
    for system, (n1, held1) in sorted(recent.items()):
        n0, held0 = baseline.get(system, (0, 0))
        if n1 < MIN_BOXES or n0 < MIN_BOXES:
            continue
        r1, r0 = held1 / n1, held0 / n0
        if r0 - r1 >= MIN_DROP:
            out.append(
                {
                    "system": system,
                    "recent": r1,
                    "recent_boxes": n1,
                    "before": r0,
                    "before_boxes": n0,
                }
            )
    return out


def _pct(rate: float) -> str:
    return f"{round(rate * 100)}%"


def _message(d: dict[str, Any]) -> str:
    """The report's words: the system, its two rates and box counts, nothing else."""
    return (
        f"Verified fill rate on {d['system']}: {_pct(d['recent'])} over the last "
        f"day ({d['recent_boxes']} boxes) vs {_pct(d['before'])} the 7 days "
        f"before ({d['before_boxes']} boxes)."
    )


async def check_drops(session_factory: Any, *, now: datetime | None = None) -> None:
    """Daily: one report per hiring system whose fill rate dropped in the
    last day (see the module's words). Never raises; logs counts only."""
    from app.services import bug_reports

    now = now or datetime.now(UTC)
    day = now.date().isoformat()
    try:
        async with session_factory() as db:
            recent = await _rates(db, now - RECENT, now)
            baseline = await _rates(db, now - RECENT - BASELINE, now - RECENT)
            found = drops(recent, baseline)
            filed = 0
            for d in found:
                system = d["system"]
                fp = bug_reports.caught_fingerprint(SECTION, KIND, system, day)
                # One report a system a day: a rerun never counts it up.
                if await bug_reports._by_fingerprint(db, fp) is not None:
                    continue
                kept = await bug_reports.catch_safely(
                    db,
                    section=SECTION,
                    kind=KIND,
                    place=system,
                    key=day,
                    message=_message(d),
                )
                filed += 1 if kept else 0
            await db.commit()
        logger.info(
            "Fill rate watch: %d systems, %d dropped, %d reported",
            len(recent),
            len(found),
            filed,
        )
    except Exception:  # noqa: BLE001 — a scheduled check never raises
        logger.warning("Fill rate watch failed", exc_info=True)
