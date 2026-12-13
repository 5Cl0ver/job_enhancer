"""Bots that don't stall (050 D): fair turns between the boards, one search's
share of a site's day, a Stop that ends the run's site checks, and boards left
out at a run's start said in the run with a one-tap "Try it again"."""

import uuid

import pytest
from sqlalchemy import select

from app.api.v1 import bots as bots_api
from app.models.bots import BotWorkOrder, SiteHealth
from app.services.bots import engine, work
from tests.bots.test_engine import make_bot, start

BOARDS_ON = {"feeds": False, "apis": False, "indeed": True, "ziprecruiter": True}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    bots_api._limiter.reset()
    monkeypatch.setattr(engine, "launch", lambda _run_id: None)


def test_one_search_gets_its_share_of_the_day():
    # 40 a day over 3 searches: 14 each, not 40 on the first one's page 1.
    assert work.order_cap(40, 3) == 14
    assert work.order_cap(40, 1) == 40
    # Never under the floor, never over the day's limit.
    assert work.order_cap(40, 20) == work.ORDER_CAP_MIN
    assert work.order_cap(3, 10) == 3
    assert work.order_cap(0, 2) == 0
    assert work.order_cap(40, None) == 40


def test_fair_pick_gives_the_board_waiting_longest_the_next_turn():
    def o(site, title):
        return BotWorkOrder(id=uuid.uuid4(), site=site, title=title)

    a, b, c = o("indeed", "one"), o("indeed", "two"), o("ziprecruiter", "one")
    assert work.fair_pick([], {}) is None
    # Nobody had a turn: the boards' own order.
    assert work.fair_pick([c, a, b], {}) is a
    # Indeed just had one: ZipRecruiter goes next.
    from datetime import UTC, datetime

    assert work.fair_pick([a, b, c], {"indeed": datetime.now(UTC)}) is c


@pytest.mark.asyncio
async def test_boards_take_turns_and_a_search_opens_only_its_share(
    client, db_session, test_user, track, boards_on
):
    bot = await make_bot(db_session, test_user, track, sources=BOARDS_ON)
    run = await start(db_session, test_user, bot)
    orders = list(await db_session.scalars(select(BotWorkOrder)))
    per_site = {s: sum(o.site == s for o in orders) for s in ("indeed", "ziprecruiter")}
    assert per_site["indeed"] >= 2 and per_site["indeed"] == per_site["ziprecruiter"]

    # Handed out in turns: never all of one board's searches first; inside a
    # board, the run's own title order.
    got = [(await client.get("/v1/bots/work")).json()["order"] for _ in range(4)]
    assert [o["site"] for o in got] == [
        "indeed",
        "ziprecruiter",
        "indeed",
        "ziprecruiter",
    ]
    titles = engine.search_titles(run.criteria)
    assert [o["title"] for o in got if o["site"] == "indeed"] == titles[:2]

    # One search's page with plenty of good rows opens only its share.
    first = next(o for o in orders if o.site == "indeed")
    rows = [
        {
            "title": "IT Support Specialist",
            "company": f"Brightwater Co {n}",
            "url": f"https://www.indeed.com/viewjob?jk=a{n:04d}",
            "place": "Maplecrest, TX",
        }
        for n in range(60)
    ]
    r = await client.post(f"/v1/bots/work/{first.id}/rows", json={"rows": rows})
    assert r.status_code == 200, r.text
    cap = work.order_cap(40, per_site["indeed"])
    assert 0 < len(r.json()["open"]) <= cap < 40


@pytest.mark.asyncio
async def test_stop_ends_the_runs_site_checks(
    client, db_session, test_user, track, boards_on
):
    bot = await make_bot(db_session, test_user, track, sources=BOARDS_ON)
    run = await start(db_session, test_user, bot)
    got = (await client.get("/v1/bots/work")).json()
    assert got["runs"] == [str(run.id)]
    order = got["order"]
    r = await client.post(
        f"/v1/bots/work/{order['id']}/problem",
        json={
            "kind": "check",
            "site": order["site"],
            "page_shape": {"check": "verify"},
        },
    )
    assert r.status_code == 200, r.text
    assert (await client.get("/v1/bots/work")).json()["sites"][
        order["site"]
    ] == "needs_you"

    await client.post(f"/v1/bots/runs/{run.id}/stop")
    db_session.expunge_all()
    h = await db_session.scalar(
        select(SiteHealth).where(SiteHealth.site == order["site"])
    )
    assert h.status == "ok" and h.waiting_since is None
    # Job Catcher hears it: no run going, the site ok (its prompt goes away).
    after = (await client.get("/v1/bots/work")).json()
    assert after["runs"] == [] and after["sites"][order["site"]] == "ok"
    view = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert view["needs_you"] == []


@pytest.mark.asyncio
async def test_a_check_another_running_run_waits_on_is_kept(
    client, db_session, test_user, track
):
    one = await make_bot(db_session, test_user, track, sources=BOARDS_ON)
    two = await make_bot(db_session, test_user, track, name="Second", sources=BOARDS_ON)
    run1 = await start(db_session, test_user, one)
    await start(db_session, test_user, two)
    # Both runs' Indeed searches wait on one check.
    db_session.add(
        SiteHealth(
            user_id=test_user.id, site="indeed", status="needs_you", failures_in_row=1
        )
    )
    for o in await db_session.scalars(
        select(BotWorkOrder).where(BotWorkOrder.site == "indeed")
    ):
        o.status = "waiting"
    await db_session.commit()
    await client.post(f"/v1/bots/runs/{run1.id}/stop")
    db_session.expunge_all()
    h = await db_session.scalar(select(SiteHealth).where(SiteHealth.site == "indeed"))
    assert h.status == "needs_you"


@pytest.mark.asyncio
async def test_a_board_left_out_is_said_and_can_be_tried_again(
    client, db_session, test_user, track, boards_on
):
    db_session.add_all(
        [
            SiteHealth(
                user_id=test_user.id,
                site="ziprecruiter",
                status="needs_you",
                problem="ZipRecruiter wants you to confirm it's you.",
                failures_in_row=1,
            ),
        ]
    )
    await db_session.commit()
    bot = await make_bot(db_session, test_user, track, sources=BOARDS_ON)
    run = await start(db_session, test_user, bot)

    view = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert {o["site"] for o in view["orders"]} == {"indeed"}
    zip_tally = view["by_source"]["ziprecruiter"]
    assert zip_tally["skipped"] == "waiting for you to clear a check"
    assert zip_tally["retry"] is True
    log = (await client.get(f"/v1/scout/runs/{run.id}/log")).json()
    assert any("ZipRecruiter: skipped" in e["summary"] for e in log)
    # Job Catcher is told too, so its panel can say it.
    status = (await client.get("/v1/bots/work")).json()
    assert status["skipped"] == [
        {
            "run_id": str(run.id),
            "site": "ziprecruiter",
            "why": "waiting for you to clear a check",
            "retry": True,
        }
    ]

    # "Try it again" (the user cleared the check): the run gets its searches.
    r = await client.post("/v1/bots/health/ziprecruiter/continue")
    assert r.status_code == 200 and r.json()["status"] == "ok"
    view = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert "ziprecruiter" in {o["site"] for o in view["orders"]}
    assert "ziprecruiter" not in view["by_source"]
    assert (await client.get("/v1/bots/work")).json()["skipped"] == []


@pytest.mark.asyncio
async def test_a_used_daily_limit_is_said_but_not_offered_again(
    client, db_session, test_user, track, boards_on
):
    from datetime import UTC, datetime

    db_session.add(
        SiteHealth(
            user_id=test_user.id,
            site="indeed",
            status="limit_reached",
            last_problem_at=datetime.now(UTC),
            failures_in_row=0,
        )
    )
    await db_session.commit()
    bot = await make_bot(db_session, test_user, track, sources=BOARDS_ON)
    run = await start(db_session, test_user, bot)
    view = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert view["by_source"]["indeed"] == {
        **view["by_source"]["indeed"],
        "skipped": "today's limit is used",
        "retry": False,
    }
    # Continue on that site (offered nowhere, but the route is open) never
    # hands a used-up day back to the run.
    assert (await client.post("/v1/bots/health/indeed/continue")).status_code == 200
    view = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert "indeed" not in {o["site"] for o in view["orders"]}
    assert view["by_source"]["indeed"]["skipped"] == "today's limit is used"
