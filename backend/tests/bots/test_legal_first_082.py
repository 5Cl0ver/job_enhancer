"""Find, legal first (spec 082 A): the account switch "Job boards in your
browser" (``users.browser_boards``), off by default. Off means no work orders
for Indeed, ZipRecruiter or LinkedIn whatever a bot's sources say; the bot's
own choices are kept, so turning it back on restores them. Each bot says
where each source runs (``sources_view``), and users whose bots used the
boards when this shipped see a one-time note."""

import sqlite3
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.config import settings
from app.models.bots import DEFAULT_SOURCES, SiteHealth
from app.models.resume_track import ResumeTrack
from app.models.scout import RUN_DONE, ScoutRunEvent
from app.services.bots import engine, work
from tests.bots.test_engine import make_bot, start
from tests.test_migration_email_sync import _alembic, _ok

ALL_BOARDS = {"feeds": False, "apis": False, "indeed": True, "ziprecruiter": True}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    monkeypatch.setattr(engine, "launch", lambda _id: None)


async def _boards(db, user, on: bool):
    user.browser_boards = on
    await db.commit()


async def _log_lines(db, run) -> list[str]:
    rows = await db.scalars(
        select(ScoutRunEvent.summary).where(ScoutRunEvent.run_id == run.id)
    )
    return [r or "" for r in rows.all()]


# --------------------------------------------------------------------------- #
# The gate
# --------------------------------------------------------------------------- #
def test_new_bots_leave_the_boards_off():
    assert DEFAULT_SOURCES["indeed"] is False
    assert DEFAULT_SOURCES["ziprecruiter"] is False
    assert DEFAULT_SOURCES["linkedin"] is False


@pytest.mark.asyncio
async def test_switch_off_makes_no_board_orders(db_session, test_user, track):
    assert test_user.browser_boards is False  # off for a new account
    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    before = dict(bot.sources)
    run = await start(db_session, test_user, bot)
    assert await engine.orders_of(db_session, run.id) == []
    assert await work.next_order(db_session, test_user.id) is None
    # The bot's own choices are untouched.
    await db_session.refresh(bot)
    assert bot.sources == before and bot.sources["indeed"] is True
    # Said plainly in the run's log, not as a problem.
    lines = await _log_lines(db_session, run)
    assert any("Job boards in your browser are off" in t for t in lines)


@pytest.mark.asyncio
async def test_switch_on_restores_the_bots_boards(db_session, test_user, track):
    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    await _boards(db_session, test_user, True)
    run = await start(db_session, test_user, bot)
    sites = {o.site for o in await engine.orders_of(db_session, run.id)}
    assert sites == {"indeed", "ziprecruiter"}


@pytest.mark.asyncio
async def test_computer_off_is_said_plainly_not_a_failure(
    db_session, sessions, test_user, track
):
    import httpx

    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    await _boards(db_session, test_user, True)
    run = await start(db_session, test_user, bot)
    await engine.execute(run.id, sessions=sessions, apis=[], client=httpx.AsyncClient())
    await db_session.refresh(run)
    later = datetime.now(UTC) + engine.ORDER_WAIT + timedelta(minutes=1)
    assert await engine.sweep(db_session, later) == 1
    assert run.status == RUN_DONE
    assert run.note.startswith("Ran without job boards: your computer was off.")


# --------------------------------------------------------------------------- #
# sources_view and the switch's routes
# --------------------------------------------------------------------------- #
def _view(bot_json):
    return {s["key"]: s for s in bot_json["sources_view"]}


@pytest.mark.asyncio
async def test_sources_view_where_tags(client, db_session, test_user, track):
    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    r = await client.get("/v1/bots")
    view = _view(r.json()[0])
    assert list(view) == ["feeds", "apis", "local_companies"]  # boards hidden
    assert view["feeds"]["where"] == "anywhere"
    assert view["feeds"]["label"] == "Company job lists"
    assert view["apis"]["on"] is False and view["apis"]["needs_you"] is False
    assert "ready" not in view["apis"]  # admin only

    await _boards(db_session, test_user, True)
    r = await client.patch(f"/v1/bots/{bot.id}", json={})
    view = _view(r.json())
    assert view["indeed"] == {
        "key": "indeed",
        "label": "Indeed",
        "where": "computer",
        "on": True,
        "needs_you": False,
    }
    assert view["linkedin"]["on"] is False


@pytest.fixture
def no_keys(monkeypatch):
    monkeypatch.setattr(settings, "adzuna_app_id", "")
    monkeypatch.setattr(settings, "jsearch_api_key", "")


@pytest.mark.asyncio
async def test_apis_without_keys_are_left_out_for_users(
    client, db_session, test_user, track, no_keys
):
    await make_bot(db_session, test_user, track)
    view = _view((await client.get("/v1/bots")).json()[0])
    names = [p["key"] for p in view["apis"]["parts"]]
    assert "adzuna" not in names and "jsearch" not in names
    assert "remotive" in names


@pytest.mark.asyncio
async def test_the_admin_sees_what_is_not_set_up(
    admin_client, db_session, admin_user, no_keys
):
    admin_track = ResumeTrack(
        id=uuid.uuid4(), user_id=admin_user.id, name="IT", target_titles=["IT"]
    )
    db_session.add(admin_track)
    await db_session.commit()
    await make_bot(db_session, admin_user, admin_track)
    view = _view((await admin_client.get("/v1/bots")).json()[0])
    parts = {p["key"]: p for p in view["apis"]["parts"]}
    assert parts["adzuna"]["ready"] is False and parts["jsearch"]["ready"] is False
    assert parts["remotive"]["ready"] is True
    assert view["apis"]["ready"] is True  # the keyless APIs still run
    assert view["feeds"]["ready"] is True


@pytest.mark.asyncio
async def test_switch_routes_and_the_one_time_note(client, db_session, test_user):
    r = await client.get("/v1/me/smart-boost")
    assert r.json()["browser_boards"] is False
    assert r.json()["browser_boards_notice"] is False

    test_user.browser_boards_notice = True
    await db_session.commit()
    assert (await client.get("/v1/me/smart-boost")).json()["browser_boards_notice"]

    # Dismissing the note leaves the switch alone ...
    r = await client.patch("/v1/me/smart-boost", json={"browser_boards_notice": False})
    assert r.status_code == 200, r.text
    assert r.json()["browser_boards_notice"] is False
    assert r.json()["browser_boards"] is False
    assert r.json()["on"] is False  # Smart boost untouched

    # ... and touching the switch clears it too.
    test_user.browser_boards_notice = True
    await db_session.commit()
    r = await client.patch("/v1/me/smart-boost", json={"browser_boards": True})
    assert r.json()["browser_boards"] is True
    assert r.json()["browser_boards_notice"] is False
    # Smart boost's own write still works as before.
    r = await client.patch("/v1/me/smart-boost", json={"on": False})
    assert r.status_code == 200 and r.json()["browser_boards"] is True


@pytest.mark.asyncio
async def test_switch_off_hides_board_checks_everywhere(
    client, db_session, test_user, track
):
    """An old "confirm it's you" on Indeed asks nothing while the switch is
    off: not Job Catcher's panel (``sites`` of /work), not the bot card, not
    the run view, not the needs-you list."""
    from app.services import actions

    db_session.add(
        SiteHealth(
            user_id=test_user.id,
            site="indeed",
            status="needs_you",
            problem="Indeed wants you to confirm it's you.",
            failures_in_row=1,
        )
    )
    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    run = await start(db_session, test_user, bot)

    work_out = (await client.get("/v1/bots/work")).json()
    assert "indeed" not in work_out["sites"]
    card = (await client.get("/v1/bots")).json()[0]
    assert card["status"] == "working"
    assert all(not s["needs_you"] for s in card["sources_view"])
    run_out = (await client.get(f"/v1/bots/runs/{run.id}")).json()
    assert run_out["needs_you"] == []
    assert (await client.get("/v1/bots/health")).json() == []
    ctx = actions.Ctx(db=db_session, user=test_user)
    items = (await actions.call(ctx, "needs_you"))["items"]
    assert not [i for i in items if i.get("kind") == "site_check"]

    # Switch on: the same check is shown again.
    await _boards(db_session, test_user, True)
    assert (await client.get("/v1/bots/work")).json()["sites"]["indeed"] == (
        "needs_you"
    )
    card = (await client.get("/v1/bots")).json()[0]
    assert card["status"] == "needs_you"
    assert {s["key"]: s for s in card["sources_view"]}["indeed"]["needs_you"]


@pytest.mark.asyncio
async def test_no_board_search_is_handed_out_while_off(db_session, test_user, track):
    """Searches made while the switch was on (or before 082) are never handed
    to Job Catcher once it's off (SC-001)."""
    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    await _boards(db_session, test_user, True)
    await start(db_session, test_user, bot)
    test_user.browser_boards = False  # e.g. a direct write, or before 082
    await db_session.commit()
    assert await work.next_order(db_session, test_user.id) is None


@pytest.mark.asyncio
async def test_turning_it_off_ends_open_board_searches(
    client, db_session, sessions, test_user, track
):
    import httpx

    bot = await make_bot(db_session, test_user, track, sources=ALL_BOARDS)
    await _boards(db_session, test_user, True)
    run = await start(db_session, test_user, bot)
    await engine.execute(run.id, sessions=sessions, apis=[], client=httpx.AsyncClient())
    await db_session.refresh(run)
    taken = await work.next_order(db_session, test_user.id)  # one working
    assert taken is not None
    await db_session.commit()

    r = await client.patch("/v1/me/smart-boost", json={"browser_boards": False})
    assert r.status_code == 200, r.text
    orders = await engine.orders_of(db_session, run.id)
    assert orders and {o.status for o in orders} == {"skipped"}
    assert {o.why for o in orders} == {"Job boards in your browser are off"}
    await db_session.refresh(run)
    assert run.status == RUN_DONE  # not left looking stuck


@pytest.mark.asyncio
async def test_on_null_is_refused(client):
    r = await client.patch("/v1/me/smart-boost", json={"on": None})
    assert r.status_code == 422
    r = await client.patch("/v1/me/smart-boost", json={"browser_boards": None})
    assert r.status_code == 422


# --------------------------------------------------------------------------- #
# The migration
# --------------------------------------------------------------------------- #
PREV, HEAD = "e072d4a1b2c3", "f082a1b2c3d4"


def test_migration_round_trip_and_note_backfill(tmp_path):
    db = tmp_path / "boards.db"
    con = sqlite3.connect(db)
    a, b, c = "a" * 32, "b" * 32, "c" * 32
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        "CREATE TABLE bots (id CHAR(32) PRIMARY KEY, user_id CHAR(32), sources TEXT);"
        "CREATE TABLE bot_work_orders (id CHAR(32) PRIMARY KEY, site VARCHAR(20),"
        " status VARCHAR(10), why VARCHAR(200));"
        "INSERT INTO bot_work_orders VALUES ('o1', 'indeed', 'queued', NULL);"
        "INSERT INTO bot_work_orders VALUES ('o2', 'linkedin', 'waiting', NULL);"
        "INSERT INTO bot_work_orders VALUES ('o3', 'ziprecruiter', 'working', NULL);"
        "INSERT INTO bot_work_orders VALUES ('o4', 'indeed', 'done', NULL);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        f"INSERT INTO users VALUES ('{a}', 'a@example.com');"
        f"INSERT INTO users VALUES ('{b}', 'b@example.com');"
        f"INSERT INTO users VALUES ('{c}', 'c@example.com');"
        f"""INSERT INTO bots VALUES ('{"1" * 32}', '{a}', '{{"feeds": true, "indeed": true}}');"""
        f"""INSERT INTO bots VALUES ('{"2" * 32}', '{b}', '{{"feeds": true, "indeed": false}}');"""
        f"""INSERT INTO bots VALUES ('{"3" * 32}', '{c}', '{{"linkedin": true}}');"""
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    rows = dict(
        (email, (on, note))
        for email, on, note in con.execute(
            "SELECT email, browser_boards, browser_boards_notice FROM users"
        )
    )
    orders = dict(
        (i, (st, why))
        for i, st, why in con.execute("SELECT id, status, why FROM bot_work_orders")
    )
    con.close()
    off = ("skipped", "Job boards in your browser are off")
    assert orders == {"o1": off, "o2": off, "o3": off, "o4": ("done", None)}
    assert rows == {
        "a@example.com": (0, 1),
        "b@example.com": (0, 0),
        "c@example.com": (0, 1),
    }

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(users)")}
    con.close()
    assert not {"browser_boards", "browser_boards_notice"} & cols


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN browser_boards BOOLEAN DEFAULT false NOT NULL" in up
    assert "ADD COLUMN browser_boards_notice BOOLEAN DEFAULT false NOT NULL" in up
    assert "UPDATE users SET browser_boards_notice" in up
    assert "UPDATE bot_work_orders SET status = 'skipped'" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN browser_boards" in down
