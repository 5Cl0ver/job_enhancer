"""The score (spec 085 C, delivery 085-D): boxes the user had to touch per
application, per hiring system and day, aiming at zero, and fill reports
(spec 085 B): a system whose fill rate dropped today is flagged.

Worked out from fill records (spec 060), read only. Which records make one
application:

- the saved job the records are linked to, when they are;
- else the same install, site and UTC day (an approximation: two
  applications on one site in one day count as one).

Within an application each step counts once: the LATEST record of a step
(a second Fill press on the same step makes another record with the same
``step_index``, and the later one says how the step was left).

A box the user had to touch: one Job Catcher left with no answer
(``left_no_answer``), left to check (``left_unsure``), wrote but the page
didn't keep (``did_not_stick``) or called invalid (``invalid``), or that
the user changed (``changed_by_user``). The boxes the "never" rules keep for
the user (Submit-like agreements, self-ID, legal questions: ``left_risky``)
are counted apart, as "kept for you": they are never Job Catcher's to fill.
A step where Fill never ran has no record, so its boxes are not counted.

Counts only: no user, install, host or saved job ever leaves this module.
"""

import statistics
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fill_record import FillBoxOutcome, FillRecord

DEFAULT_DAYS = 30
MAX_DAYS = 90
# Fill reports: today's rate this far (0.15 = 15 points) under the last 7
# days', with enough boxes on both sides to mean something.
DROP_POINTS = 0.15
DROP_MIN_BOXES = 20
BASELINE_DAYS = 7

TOUCHED = (
    "left_no_answer",
    "left_unsure",
    "did_not_stick",
    "invalid",
    "changed_by_user",
)
KEPT_FOR_YOU = ("left_risky",)
_WROTE = ("verified", "did_not_stick", "invalid", "changed_by_user")


def _day(dt: datetime) -> date:
    return (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).astimezone(UTC).date()


async def _latest_steps(db: AsyncSession, since: datetime) -> dict:
    """The record that stands for each (application, step): id → (system, app, day)."""
    rows = (
        await db.execute(
            select(
                FillRecord.id,
                FillRecord.user_id,
                FillRecord.install_id,
                FillRecord.saved_job_id,
                FillRecord.host,
                FillRecord.system,
                FillRecord.step_index,
                FillRecord.created_at,
            ).where(FillRecord.created_at >= since)
        )
    ).all()
    latest: dict[tuple, tuple] = {}
    for rid, user, install, job, host, system, step, at in rows:
        day = _day(at)
        app = (user, "job", job) if job else (user, install, host, day)
        key = (app, step)
        had = latest.get(key)
        if had is None or (at, str(rid)) > (had[0], str(had[1])):
            latest[key] = (at, rid, system, app, day)
    return {rid: (system, app, day) for at, rid, system, app, day in latest.values()}


async def _box_counts(db: AsyncSession, since: datetime) -> dict:
    """Per record, how many boxes ended each way (one grouped statement)."""
    rows = (
        await db.execute(
            select(
                FillBoxOutcome.fill_record_id,
                FillBoxOutcome.outcome,
                func.count(FillBoxOutcome.id),
            )
            .join(FillRecord, FillRecord.id == FillBoxOutcome.fill_record_id)
            .where(FillRecord.created_at >= since)
            .group_by(FillBoxOutcome.fill_record_id, FillBoxOutcome.outcome)
        )
    ).all()
    out: dict = defaultdict(dict)
    for rid, outcome, n in rows:
        out[rid][outcome] = int(n)
    return out


def _rate(verified: int, known: int) -> float | None:
    # None while nothing was written: never a made-up 0% or 100%.
    return round(verified / known, 3) if known else None


async def summary(
    db: AsyncSession, days: int = DEFAULT_DAYS, now: datetime | None = None
) -> dict:
    """Per system: a daily series of applications, boxes touched per
    application (mean and median), kept for you per application, and the
    verified rate; the window's totals; and the drop flag for today."""
    now = now or datetime.now(UTC)
    days = max(1, min(int(days), MAX_DAYS))
    today = _day(now)
    first = today - timedelta(days=days - 1)
    since = datetime(first.year, first.month, first.day, tzinfo=UTC)
    steps = await _latest_steps(db, since)
    counts = await _box_counts(db, since)

    # One application: its system (the first step's), day, and sums.
    apps: dict = {}
    for rid, (system, app, day) in steps.items():
        n = counts.get(rid, {})
        a = apps.setdefault(
            app,
            {
                "system": system,
                "day": day,
                "touched": 0,
                "kept": 0,
                "verified": 0,
                "known": 0,
            },
        )
        a["day"] = min(a["day"], day)
        a["touched"] += sum(n.get(o, 0) for o in TOUCHED)
        a["kept"] += sum(n.get(o, 0) for o in KEPT_FOR_YOU)
        a["verified"] += n.get("verified", 0)
        a["known"] += sum(n.get(o, 0) for o in _WROTE)

    by: dict = defaultdict(lambda: defaultdict(list))
    for a in apps.values():
        by[a["system"]][a["day"]].append(a)

    systems = []
    for system, days_of in by.items():
        series = []
        for day in sorted(days_of):
            group = days_of[day]
            touched = [g["touched"] for g in group]
            known = sum(g["known"] for g in group)
            series.append(
                {
                    "day": day.isoformat(),
                    "applications": len(group),
                    "touched_mean": round(statistics.fmean(touched), 2),
                    "touched_median": float(statistics.median(touched)),
                    "kept_for_you_mean": round(
                        statistics.fmean(g["kept"] for g in group), 2
                    ),
                    "answer_known": known,
                    "verified_rate": _rate(sum(g["verified"] for g in group), known),
                }
            )
        every = [g for group in days_of.values() for g in group]
        known = sum(g["known"] for g in every)
        systems.append(
            {
                "system": system,
                "applications": len(every),
                "touched_mean": round(statistics.fmean(g["touched"] for g in every), 2),
                "kept_for_you_mean": round(
                    statistics.fmean(g["kept"] for g in every), 2
                ),
                "verified_rate": _rate(sum(g["verified"] for g in every), known),
                "drop": _drop(days_of, today),
                "series": series,
            }
        )
    systems.sort(key=lambda s: (-s["applications"], s["system"]))
    every = list(apps.values())
    return {
        "days": days,
        "since": first.isoformat(),
        "applications": len(every),
        "touched_mean": round(statistics.fmean(a["touched"] for a in every), 2)
        if every
        else None,
        "systems": systems,
    }


def _drop(days_of: dict, today: date) -> dict | None:
    """Fill reports (085 B): today's verified rate at least ``DROP_POINTS``
    under the last ``BASELINE_DAYS`` days', with ``DROP_MIN_BOXES`` written
    on each side. None when there is no drop (or too little to tell)."""
    now = days_of.get(today, [])
    before = [
        g
        for d, group in days_of.items()
        if today - timedelta(days=BASELINE_DAYS) <= d < today
        for g in group
    ]
    known_now = sum(g["known"] for g in now)
    known_before = sum(g["known"] for g in before)
    if known_now < DROP_MIN_BOXES or known_before < DROP_MIN_BOXES:
        return None
    rate_now = sum(g["verified"] for g in now) / known_now
    rate_before = sum(g["verified"] for g in before) / known_before
    if rate_before - rate_now < DROP_POINTS:
        return None
    return {"today": round(rate_now, 3), "before": round(rate_before, 3)}
