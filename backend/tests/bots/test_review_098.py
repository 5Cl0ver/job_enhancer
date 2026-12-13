"""Review fixes for PR #98 (046 B): no lost updates between the engine and
Job Catcher, one running run per bot, no redirects followed, a paid request
tried once, and tests that can never reach a real database."""

import httpx
import pytest
from sqlalchemy import select

from app.config import settings
from app.database import engine as app_engine
from app.models.bots import Bot
from app.models.scout import RUN_DONE, ScoutRun
from app.schemas.bots import DoneIn, RowsIn
from app.services.bots import engine, work
from app.services.bots.sources import APIS, FEEDS, Query, SourceError
from tests.bots.test_engine import Fake, make_bot, start


@pytest.mark.asyncio
async def test_engine_and_job_catcher_never_write_over_each_other(
    db_session, sessions, test_user, track, boards_on
):
    """The engine holds a stale copy of the run while Job Catcher reports in
    its own session: neither's counts are lost, a done search stays done,
    and the run finishes from the orders table."""
    bot = await make_bot(
        db_session, test_user, track, sources={"feeds": False, "indeed": True}
    )
    run = await start(db_session, test_user, bot)
    async with sessions() as engine_db:
        stale = await engine_db.get(ScoutRun, run.id)  # the engine's copy
        assert stale.stats.get("by_source") == {}

        # Job Catcher, in its own session, works and finishes both searches.
        async with sessions() as catcher_db:
            for n in range(2):
                order = await work.next_order(catcher_db, test_user.id)
                await work.rows(
                    catcher_db,
                    test_user.id,
                    order["id"],
                    RowsIn(
                        rows=[
                            {
                                "title": "Senior IT Manager",
                                "company": "Sablewood Partners",
                                "url": f"https://www.indeed.com/viewjob?jk=a{n}",
                                "place": "Maplecrest, TX",
                            }
                        ]
                    ),
                )
                await work.done(catcher_db, test_user.id, order["id"], DoneIn())
                await catcher_db.commit()

        # The engine, still on its stale copy, writes its own source and ends
        # its server part: that finishes the run.
        await engine.write_source(engine_db, stale, "remotive", {"found": 3, "kept": 1})
        await engine.set_stats(engine_db, stale, _server_done=True)
        assert await engine.finish_if_done(engine_db, stale) is True
        await engine_db.commit()

    db_session.expunge_all()
    run = await db_session.get(ScoutRun, run.id)
    by = run.stats["by_source"]
    assert by["indeed"]["dropped"] == {"too_senior": 2}  # Job Catcher's, kept
    assert by["remotive"]["kept"] == 1  # the engine's, kept
    assert run.stats["found"] == 5 and run.stats["kept"] == 1
    assert run.status == RUN_DONE
    assert {o.status for o in await engine.orders_of(db_session, run.id)} == {"done"}
    # A done search is never handed out again.
    assert await work.next_order(db_session, test_user.id) is None


@pytest.mark.asyncio
async def test_a_run_waits_for_its_open_searches(
    db_session, sessions, test_user, track, boards_on
):
    bot = await make_bot(
        db_session, test_user, track, sources={"feeds": False, "indeed": True}
    )
    run = await start(db_session, test_user, bot)
    await engine.set_stats(db_session, run, _server_done=True)
    assert await engine.finish_if_done(db_session, run) is False
    order = await work.next_order(db_session, test_user.id)
    out = await work.done(db_session, test_user.id, order["id"], DoneIn())
    assert out["run_finished"] is False  # the second search is still queued
    order = await work.next_order(db_session, test_user.id)
    out = await work.done(db_session, test_user.id, order["id"], DoneIn())
    assert out["run_finished"] is True and run.status == RUN_DONE


@pytest.mark.asyncio
async def test_the_database_holds_one_running_run_per_bot(
    db_session, sessions, test_user, track, monkeypatch
):
    bot = await make_bot(db_session, test_user, track)
    await start(db_session, test_user, bot)

    async def nothing_running(_db, _bot_id):
        return None

    # A second start that raced past the check is refused by the index.
    monkeypatch.setattr(engine, "open_run", nothing_running)
    async with sessions() as other:
        their_bot = await other.get(Bot, bot.id)
        with pytest.raises(Exception) as err:
            await engine.start_run(other, test_user.id, their_bot)
        assert getattr(err.value, "status_code", None) == 409
        await other.rollback()
    runs = (await db_session.scalars(select(ScoutRun))).all()
    assert len(runs) == 1


@pytest.mark.asyncio
async def test_a_paid_request_is_tried_once(db_session, sessions, test_user, track):
    assert next(s for s in APIS if s.name == "jsearch").tries == 1
    bot = await make_bot(db_session, test_user, track, sources={"feeds": False})
    run = await start(db_session, test_user, bot)
    paid = Fake("jsearch", error=SourceError("answered 503", retry=True, status=503))
    paid.tries = 1
    free = Fake("remotive", error=SourceError("answered 503", retry=True, status=503))
    await engine.execute(
        run.id, sessions=sessions, apis=[paid, free], client=httpx.AsyncClient()
    )
    assert paid.calls == 1 and free.calls == engine.TRIES


@pytest.mark.asyncio
@pytest.mark.parametrize("follow", [False, True])
async def test_a_redirect_to_another_host_is_refused(follow):
    """Even on a client that follows redirects, a source never does."""
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request.url.host)
        if request.url.host == "boards-api.greenhouse.io":
            return httpx.Response(
                302, headers={"Location": "http://169.254.169.254/latest/meta-data"}
            )
        return httpx.Response(200, json={"jobs": []})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, follow_redirects=follow) as c:
        with pytest.raises(SourceError) as err:
            await FEEDS["greenhouse"].fetch(c, Query(board="quillfeather"))
    assert err.value.status == 302 and not err.value.retry
    assert asked == ["boards-api.greenhouse.io"]


def test_the_engines_own_client_never_follows_redirects():
    import inspect

    assert "follow_redirects=False" in inspect.getsource(engine.execute)


def test_tests_never_see_a_real_database():
    assert settings.database_url.startswith("sqlite")
    assert app_engine.url.get_backend_name() == "sqlite"
