"""Spec 085 B2: a hiring system whose fill rate drops within a day is
reported once in Bugs & ideas (Workday changing its pages, say).

The daily watch compares each system's verified fill rate (boxes that held
what Job Catcher wrote, over boxes it wrote) for the last day with the 7 days
before. A clear drop (``MIN_DROP``) with enough boxes on both sides
(``MIN_BOXES``) files ONE report per system per day: system name, rates and
counts only, never a site, a user or a value.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.bug_report import BugReport
from app.models.fill_record import FillRecord
from app.services import fill_rate_watch
from app.services.users import create_user

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=UTC)


def _record(
    user_id, system, *, wrote, held, hours_ago, host="acme.wd5.myworkdayjobs.com"
):
    return FillRecord(
        id=uuid.uuid4(),
        user_id=user_id,
        install_id="install-1",
        client_record_id=uuid.uuid4().hex,
        version="0.84.0",
        system=system,
        host=host,
        answer_known=wrote,
        verified=held,
        boxes_seen=wrote + 2,
        created_at=NOW - timedelta(hours=hours_ago),
    )


async def _seed(db, user_id, rows):
    for system, wrote, held, hours_ago in rows:
        db.add(_record(user_id, system, wrote=wrote, held=held, hours_ago=hours_ago))
    await db.commit()


async def _reports(db):
    db.expire_all()
    return (await db.scalars(select(BugReport))).all()


async def test_a_clear_drop_files_one_report_with_counts_only(engine, db_session):
    user_id = (
        await create_user(db_session, email="fill@example.com", name="Fill User")
    ).id
    other_id = (
        await create_user(db_session, email="fill2@example.com", name="Fill Two")
    ).id
    await _seed(
        db_session,
        user_id,
        [
            # Workday: 95% over the week before, 50% over the last day.
            ("workday", 60, 57, 24 * 3),
            ("workday", 40, 38, 24 * 6),
            ("workday", 30, 15, 2),
            # Greenhouse: steady.
            ("greenhouse", 80, 76, 24 * 2),
            ("greenhouse", 60, 57, 5),
        ],
    )
    await _seed(db_session, other_id, [("workday", 30, 15, 6)])
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    await fill_rate_watch.check_drops(factory, now=NOW)

    reports = await _reports(db_session)
    assert len(reports) == 1
    r = reports[0]
    assert (r.kind, r.section, r.place) == ("fill_rate_drop", "job_catcher", "workday")
    assert r.title == "Job Catcher's fill rate dropped on workday"
    assert "50%" in r.actual and "95%" in r.actual
    assert "60 boxes" in r.actual and "100 boxes" in r.actual
    # Never a site, a user or anything typed.
    text = f"{r.title} {r.actual} {r.context}"
    assert "acme" not in text and "@" not in text and "Fill" not in text


async def test_the_same_day_again_is_still_one_report(engine, db_session):
    user_id = (await create_user(db_session, email="fill@example.com")).id
    await _seed(db_session, user_id, [("workday", 100, 95, 48), ("workday", 60, 20, 3)])
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    await fill_rate_watch.check_drops(factory, now=NOW)
    await fill_rate_watch.check_drops(factory, now=NOW + timedelta(hours=3))

    reports = await _reports(db_session)
    assert len(reports) == 1 and reports[0].count == 1
    # The next day it's still down: a report for that day.
    await _seed(db_session, user_id, [("workday", 60, 20, -20)])
    await fill_rate_watch.check_drops(factory, now=NOW + timedelta(days=1, hours=1))
    assert len(await _reports(db_session)) == 2


async def test_small_drops_or_few_boxes_are_not_reported(engine, db_session, caplog):
    user_id = (await create_user(db_session, email="fill@example.com")).id
    await _seed(
        db_session,
        user_id,
        [
            # A 10-point drop: ordinary swing.
            ("workday", 100, 90, 48),
            ("workday", 60, 48, 3),
            # A big drop on too few boxes in the last day.
            ("greenhouse", 100, 95, 48),
            ("greenhouse", 20, 5, 3),
            # A big drop on too few boxes the week before.
            ("lever", 20, 19, 48),
            ("lever", 80, 20, 3),
            # Older than the week before: not counted.
            ("taleo", 100, 100, 24 * 10),
            ("taleo", 60, 10, 3),
        ],
    )
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    await fill_rate_watch.check_drops(factory, now=NOW)

    assert await _reports(db_session) == []
    assert "Fill rate watch failed" not in caplog.text  # judged, not crashed


async def test_a_failure_is_logged_never_raised(caplog):
    def broken():
        raise RuntimeError("database gone")

    await fill_rate_watch.check_drops(broken, now=NOW)

    assert "Fill rate watch failed" in caplog.text
