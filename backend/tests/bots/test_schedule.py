"""When a bot runs by itself (spec 046 B): the pure schedule and the tick that
starts due bots."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.resume_track import ResumeTrack
from app.models.scout import ScoutRun
from app.schemas.bots import BotCreate
from app.services.bots import schedule as sched
from app.services.bots import service

DAILY = {"mode": "daily", "time": "08:00", "tz": "America/Chicago"}
WEEKDAYS = {"mode": "weekdays", "time": "08:00", "tz": "America/Chicago"}
# Monday 2026-11-30 at 14:00 UTC is 08:00 in Chicago.
MON_8 = datetime(2026, 11, 30, 14, 0, tzinfo=UTC)


def test_latest_and_next_slot():
    assert sched.latest_slot(DAILY, MON_8) == MON_8
    assert sched.latest_slot(DAILY, MON_8 - timedelta(minutes=1)) == MON_8 - timedelta(
        days=1
    )
    assert sched.next_slot(DAILY, MON_8) == MON_8 + timedelta(days=1)
    assert sched.latest_slot({"mode": "off"}, MON_8) is None


def test_weekdays_skip_the_weekend():
    sunday_noon = MON_8 - timedelta(hours=20)
    # The latest weekday slot before Sunday is Friday's.
    assert sched.latest_slot(WEEKDAYS, sunday_noon) == MON_8 - timedelta(days=3)
    saturday = MON_8 - timedelta(days=2, hours=1)
    assert sched.next_slot(WEEKDAYS, saturday) == MON_8


def test_due_once_per_time():
    assert sched.due(DAILY, MON_8) == MON_8
    assert sched.due(DAILY, MON_8, last_scheduled_for=MON_8) is None
    assert sched.due(DAILY, MON_8, paused=True) is None
    # Set after this morning's time: not due until tomorrow.
    assert sched.due(DAILY, MON_8, since=MON_8 + timedelta(minutes=5)) is None


def test_missed_times_while_asleep_run_once():
    # Asleep since Friday's run; it's Monday 10:00 → only Monday's 8:00.
    friday = MON_8 - timedelta(days=3)
    now = MON_8 + timedelta(hours=2)
    assert sched.due(WEEKDAYS, now, last_scheduled_for=friday) == MON_8
    assert sched.due(WEEKDAYS, now, last_scheduled_for=MON_8) is None


def test_naive_times_are_utc():
    naive = MON_8.replace(tzinfo=None)
    assert sched.due(DAILY, MON_8, last_scheduled_for=naive) is None


@pytest.mark.parametrize(
    ("raw", "error"),
    [
        ({"mode": "hourly"}, "Schedule must be"),
        ({"mode": "daily", "time": "25:00"}, "HH:MM"),
        ({"mode": "daily", "time": "08:00", "tz": "Mars/Base"}, "time zone"),
    ],
)
def test_clean_rejects_bad_parts(raw, error):
    with pytest.raises(ValueError, match=error):
        sched.clean(raw)


def test_clean_fills_defaults():
    assert sched.clean({"mode": "daily"}) == {
        "mode": "daily",
        "time": "08:00",
        "tz": "UTC",
    }
    assert sched.clean(None) == {"mode": "off"}


@pytest.mark.asyncio
async def test_the_tick_starts_due_bots_once(db_session, test_user):
    track = ResumeTrack(
        id=uuid.uuid4(), user_id=test_user.id, name="IT", target_titles=["IT Support"]
    )
    db_session.add(track)
    await db_session.commit()

    async def bot(name, **kw):
        b = await service.create_bot(
            db_session,
            test_user.id,
            BotCreate(
                name=name,
                resume_track_id=track.id,
                sources={"indeed": False, "ziprecruiter": False},
                schedule=DAILY,
                **kw,
            ),
        )
        b.created_at = MON_8 - timedelta(days=5)
        b.last_scheduled_for = None
        return b

    due = await bot("Due")
    paused = await bot("Paused", paused=True)
    await db_session.commit()
    launched = []
    started = await service.start_due(
        db_session, MON_8 + timedelta(minutes=3), launch=launched.append
    )
    assert len(started) == 1 and launched == started
    run = await db_session.get(ScoutRun, started[0])
    assert run.bot_id == due.id and run.stats["_trigger"] == "schedule"
    # The next tick, same morning: nothing new.
    again = await service.start_due(
        db_session, MON_8 + timedelta(minutes=8), launch=launched.append
    )
    assert again == []
    runs = (await db_session.scalars(select(ScoutRun))).all()
    assert len(runs) == 1 and paused.last_scheduled_for is None


@pytest.mark.asyncio
async def test_setting_a_schedule_never_runs_a_time_already_past(db_session, test_user):
    track = ResumeTrack(
        id=uuid.uuid4(), user_id=test_user.id, name="IT", target_titles=["IT Support"]
    )
    db_session.add(track)
    await db_session.commit()
    b = await service.create_bot(
        db_session,
        test_user.id,
        BotCreate(name="New", resume_track_id=track.id, schedule=DAILY),
    )
    assert b.last_scheduled_for == sched.latest_slot(DAILY, datetime.now(UTC))
