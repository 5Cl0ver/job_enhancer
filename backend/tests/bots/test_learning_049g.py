"""Bots learn from what you keep and apply to (spec 049 G, US7, FR-011):
title credit and order, the score nudge, and the shared anonymous title links
with their k-anonymity floor."""

import sqlite3
import uuid
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy import inspect, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.saved_job import SavedJob
from app.models.scout import ScoutFinding, ScoutRun
from app.models.title_link import TitleLink
from app.services import title_links
from app.services.bots import engine as bot_engine
from app.services.bots import title_learning as tl
from tests.bots.test_engine import Fake, item
from tests.bots.test_experience_046e import _quiet, body, track  # noqa: F401
from tests.test_migration_email_sync import _alembic, _ok

TITLES = ["IT Support Specialist", "Help Desk Analyst", "Desktop Support Technician"]


@pytest.fixture(autouse=True)
def _links_key(monkeypatch):
    """A dummy key: shared title links are on in these tests."""
    monkeypatch.setattr(title_links.settings, "title_links_key", "test-only-key")


# --------------------------------------------------------------------------- #
# Pure: credit, order, nudge
# --------------------------------------------------------------------------- #
def test_credit_goes_to_the_closest_title_or_none():
    assert tl.credit("Help Desk Analyst II - Remote", TITLES) == "Help Desk Analyst"
    assert tl.credit("Anything", TITLES, searched="desktop support technician") == (
        "Desktop Support Technician"
    )
    # Nothing in common: no title gets credit it didn't earn.
    assert tl.credit("Line Cook", TITLES) is None


def test_keeps_and_applies_move_a_title_up_skips_move_it_down():
    outcomes = [
        tl.Outcome("Help Desk Analyst", "Quillfeather Labs", kept=True),
        tl.Outcome("Help Desk Analyst I", "Quillfeather Labs", kept=True, applied=True),
        tl.Outcome("IT Support Specialist", skipped=True, skip_reason="not_my_field"),
        tl.Outcome("IT Support Specialist", skipped=True, skip_reason="too_senior"),
        # Pay and place skips say nothing about the title.
        tl.Outcome("Desktop Support Technician", skipped=True, skip_reason="pay"),
    ]
    by_title, by_company = tl.tally(outcomes, TITLES)
    assert by_title["help desk analyst"].as_dict() == {
        "keeps": 2,
        "applies": 1,
        "skips": 0.0,
    }
    assert by_title["it support specialist"].weight < 0
    assert by_title["desktop support technician"].weight == 0
    assert by_company["quillfeather labs"].keeps == 2

    order = tl.order_titles(TITLES, by_title, own=TITLES[:1], slots=3)
    assert order == ["Help Desk Analyst", "Desktop Support Technician", *TITLES[:1]]


def test_order_never_drops_a_title_and_the_last_slot_takes_turns():
    many = [*TITLES, "Service Desk Analyst", "Field Technician"]
    skipped = {tl.key(t): tl.Tally(skips=3) for t in many[3:]}
    searched = set()
    for round_no in range(6):
        order = tl.order_titles(many, skipped, own=TITLES, slots=3, round_no=round_no)
        assert sorted(order) == sorted(many)  # every title stays
        assert order[:2] == TITLES[:2]
        searched |= set(order[:3])
    # Even the skipped titles still get their turn.
    assert searched == set(many)
    # Own titles before related ones when nothing is known.
    assert tl.order_titles(["B Analyst", "A Analyst"], {}, own=["A Analyst"]) == [
        "A Analyst",
        "B Analyst",
    ]


LEARNED = {
    "order": TITLES,
    "titles": {"help desk analyst": {"keeps": 3, "applies": 1, "skips": 0}},
    "companies": {"quillfeather labs": {"keeps": 2, "applies": 0, "skips": 0}},
}


def test_nudge_is_small_explained_and_never_crosses_the_bar():
    kw = {"bar": 6, "title_earned": 0.4}
    bump, note = tl.nudge(LEARNED, "Help Desk Analyst", "Otherco", total=7, **kw)
    assert (bump, note) == (1, "You kept 3 like this and applied to 1")
    assert tl.nudge(LEARNED, "Help Desk Analyst", "Otherco", total=10, **kw)[0] == 0
    # Under the bar it stays under (the note still explains).
    assert tl.nudge(LEARNED, "Help Desk Analyst", "Otherco", total=5, **kw)[0] == 0
    assert tl.nudge(LEARNED, "Help Desk Analyst", "Otherco", total=3, **kw)[0] == 1
    # A company the user keeps jobs at.
    assert tl.nudge(LEARNED, "Line Cook", "Quillfeather Labs", total=7, **kw) == (
        1,
        "You kept 2 jobs at Quillfeather Labs",
    )
    # Off-title (title score 0) jobs are never nudged; nothing learned: none.
    assert (
        tl.nudge(LEARNED, "Help Desk Analyst", "X", total=7, bar=6, title_earned=0)[0]
        == 0
    )
    assert tl.nudge({}, "Help Desk Analyst", "X", total=7, **kw) == (0, None)
    one = {**LEARNED, "titles": {"help desk analyst": {"keeps": 1}}}
    assert tl.nudge(one, "Help Desk Analyst", "X", total=7, **kw) == (0, None)


# --------------------------------------------------------------------------- #
# Pure: shared links and the k-anonymity floor
# --------------------------------------------------------------------------- #
def _sketch(n: int, pair=("it support specialist", "help desk analyst")) -> int:
    bits = 0
    for i in range(n):
        bits |= tl.user_bit(b"k", f"person-{i}", "", *pair)
    return bits


def test_clean_title_and_pairs():
    assert tl.clean_title("Help Desk Analyst II - Remote (Maplecrest)") == (
        "help desk analyst"
    )
    assert tl.link_pair("Help Desk Analyst", "Sr. Help Desk Analyst") is None
    assert tl.link_pair("IT Support Specialist", "Help Desk Analyst") == (
        "it support specialist",
        "help desk analyst",
    )
    assert tl.display("it support specialist") == "IT Support Specialist"


@pytest.mark.parametrize(
    ("title", "clean"),
    [
        ("Software Engineer at Northwind Labs", "software engineer"),
        ("Software Engineer @ Northwind", "software engineer"),
        ("Registered Nurse for Maplecrest Clinic", "registered nurse"),
        ("Welder in Maplecrest", "welder"),
        ("Help Desk Analyst- Remote", "help desk analyst"),
    ],
)
def test_clean_title_cuts_company_and_place(title, clean):
    assert tl.clean_title(title) == clean


def test_only_job_title_words_are_ever_linked():
    # Cut at " at ": the company never reaches the pair.
    assert tl.link_pair("Software Developer", "Software Engineer at Stripe") == (
        "software developer",
        "software engineer",
    )
    # A hospital and a place written into the title: not stored at all.
    assert tl.link_pair("Registered Nurse", "RN Mercy Hospital Austin TX") is None
    assert tl.link_pair("Jordan Avery", "Help Desk Analyst") is None
    assert tl.known_title("it support specialist")
    assert not tl.known_title("help desk analyst northwind")


def test_sketch_counts_people_not_keeps():
    same = tl.user_bit(b"k", "person-1", "", "a", "b")
    assert same == tl.user_bit(b"k", "person-1", "", "a", "b")
    assert tl.people(same | same) == 1
    # Bits set never exceed the people behind them.
    for n in (1, 5, 20):
        assert 1 <= tl.people(_sketch(n)) <= n


def test_related_needs_five_people():
    def link(people, keeps=10, field=""):
        return tl.Link(
            field,
            "it support specialist",
            "help desk analyst",
            keeps,
            0,
            _sketch(people),
        )

    few = link(1, keeps=50)  # one person keeping many: never used
    assert tl.related_from_links("IT Support Specialist", "", links=[few]) == []
    enough = tl.Link(
        "",
        "it support specialist",
        "help desk analyst",
        10,
        0,
        (1 << tl.K_FLOOR) - 1,  # five distinct bits: five people at least
    )
    assert tl.related_from_links("IT Support Specialist", "", links=[enough]) == [
        "Help Desk Analyst"
    ]
    # Either way round, and by field.
    assert tl.related_from_links("Help Desk Analyst", "", links=[enough]) == [
        "IT Support Specialist"
    ]
    assert tl.related_from_links("Help Desk Analyst", "nursing", links=[enough]) == []
    assert tl.related_from_links("Help Desk Analyst", None, links=[enough])
    assert tl.related_from_links("IT Support Specialist", "", 11, links=[enough]) == []


# --------------------------------------------------------------------------- #
# The app: a run learns, links are counted once and hold no personal data
# --------------------------------------------------------------------------- #
async def _run(client, engine_, bot_id, items):
    run_id = (await client.post(f"/v1/bots/{bot_id}/runs")).json()["id"]
    sessions = async_sessionmaker(bind=engine_, expire_on_commit=False)
    await bot_engine.execute(
        uuid.UUID(run_id),
        sessions=sessions,
        feeds={},
        apis=[Fake("remotive", items)],
        client=httpx.AsyncClient(),
    )
    return run_id


@pytest.mark.asyncio
async def test_keeps_teach_the_next_run(client, db_session, engine, track):  # noqa: F811
    bot = (
        await client.post(
            "/v1/bots",
            json=body(track, titles=["Desktop Support Technician", *TITLES[:2]]),
        )
    ).json()
    run_id = await _run(
        client,
        engine,
        bot["id"],
        [
            item("remotive", n, title="Help Desk Analyst", company=co)
            for n, co in ((1, "Quillfeather Labs"), (2, "Larkspur Co"))
        ],
    )
    db_session.expunge_all()
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    ids = [f["id"] for f in found["items"]]
    for fid in ids:
        r = await client.post(f"/v1/scout/findings/{fid}/save", json={})
        assert r.status_code == 200, r.text
    first = await db_session.get(ScoutFinding, uuid.UUID(ids[0]))
    job = await db_session.get(SavedJob, first.saved_job_id)
    job.applied_at = datetime.now(UTC)
    await db_session.commit()

    second = await _run(
        client,
        engine,
        bot["id"],
        [item("remotive", 9, title="Help Desk Analyst", company="Brightmoor Co")],
    )
    db_session.expunge_all()
    run = await db_session.get(ScoutRun, uuid.UUID(second))
    learned = run.criteria["learned"]
    # The kept title moved to the front of the search order.
    assert learned["order"][0] == "Help Desk Analyst"
    assert learned["titles"]["help desk analyst"] == {
        "keeps": 2,
        "applies": 1,
        "skips": 0.0,
    }
    new = (
        await db_session.scalars(
            select(ScoutFinding).where(ScoutFinding.run_id == run.id)
        )
    ).one()
    assert "You kept 2 like this and applied to 1" in new.why_fit
    # The kept findings' titles equal a bot title: nothing to link, and
    # they're never looked at again.
    kept = (
        await db_session.scalars(
            select(ScoutFinding).where(ScoutFinding.id.in_(map(uuid.UUID, ids)))
        )
    ).all()
    assert {f.linked for f in kept} == {title_links.NOTHING_TO_LINK}


@pytest.mark.asyncio
async def test_links_are_counted_once_and_anonymous(
    client,
    db_session,
    engine,
    track,  # noqa: F811
    test_user,
):
    bot = (await client.post("/v1/bots", json=body(track, titles=TITLES[:1]))).json()
    run_id = await _run(
        client,
        engine,
        bot["id"],
        [item("remotive", 1, title="Help Desk Analyst II - Remote")],
    )
    db_session.expunge_all()
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    fid = found["items"][0]["id"]
    assert (
        await client.post(f"/v1/scout/findings/{fid}/save", json={})
    ).status_code == 200

    assert await title_links.harvest(db_session, test_user.id) == 1
    await db_session.commit()
    link = (await db_session.scalars(select(TitleLink))).one()
    assert (link.field, link.title_a, link.title_b) == (
        "",
        "it support specialist",
        "help desk analyst",
    )
    assert (link.keeps, link.applies, tl.people(link.people_sketch)) == (1, 0, 1)
    # Counted once: a second harvest changes nothing.
    assert await title_links.harvest(db_session, test_user.id) == 0

    # Applying later adds the apply only.
    finding = await db_session.get(ScoutFinding, uuid.UUID(fid))
    (await db_session.get(SavedJob, finding.saved_job_id)).applied_at = datetime.now(
        UTC
    )
    await db_session.flush()
    assert await title_links.harvest(db_session, test_user.id) == 1
    await db_session.refresh(link)
    assert (link.keeps, link.applies, tl.people(link.people_sketch)) == (1, 1, 1)
    assert await title_links.harvest(db_session, test_user.id) == 0

    # One person is under the floor: no suggestion comes from it.
    assert await title_links.related_titles(db_session, "IT Support Specialist") == []
    link.people_sketch = (1 << tl.K_FLOOR) - 1
    await db_session.flush()
    assert await title_links.related_titles(
        db_session, "IT Support Specialist", ""
    ) == ["Help Desk Analyst"]

    # No personal data: no user column, no id or email anywhere in a row.
    cols = {c.name for c in inspect(TitleLink).columns}
    assert cols == {
        "id",
        "field",
        "title_a",
        "title_b",
        "keeps",
        "applies",
        "people_sketch",
        "updated_at",
    }
    text = " ".join(str(getattr(link, c)) for c in cols)
    assert str(test_user.id) not in text and test_user.email not in text


async def _kept_find(client, db_session, engine, track):  # noqa: F811
    bot = (await client.post("/v1/bots", json=body(track, titles=TITLES[:1]))).json()
    run_id = await _run(
        client, engine, bot["id"], [item("remotive", 1, title="Help Desk Analyst")]
    )
    db_session.expunge_all()
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    fid = found["items"][0]["id"]
    assert (
        await client.post(f"/v1/scout/findings/{fid}/save", json={})
    ).status_code == 200
    return uuid.UUID(fid)


@pytest.mark.asyncio
async def test_no_key_counts_nothing(
    client,
    db_session,
    engine,
    track,  # noqa: F811
    test_user,
    monkeypatch,
):
    monkeypatch.setattr(title_links.settings, "title_links_key", "")
    fid = await _kept_find(client, db_session, engine, track)
    assert await title_links.harvest(db_session, test_user.id) == 0
    assert (await db_session.scalars(select(TitleLink))).all() == []
    finding = await db_session.get(ScoutFinding, fid)
    assert finding.linked == 0  # counted later, once a key is set


@pytest.mark.asyncio
async def test_a_find_is_claimed_once_and_counts_add_up(
    client,
    db_session,
    engine,
    track,  # noqa: F811
    test_user,
):
    fid = await _kept_find(client, db_session, engine, track)
    # Two harvests racing: only the one whose claim changed the row counts.
    assert await title_links._claim(db_session, fid, 0, title_links.KEEP_COUNTED)
    assert not await title_links._claim(db_session, fid, 0, title_links.KEEP_COUNTED)
    assert await title_links.harvest(db_session, test_user.id) == 0

    # The upsert adds counts and ORs people in, in one statement.
    pair = ("it support specialist", "help desk analyst")
    for person, keeps, applies in (("p1", 1, 0), ("p2", 1, 1), ("p1", 0, 1)):
        await title_links._count(db_session, b"k", "", pair, person, keeps, applies)
    await db_session.flush()
    row = (await db_session.scalars(select(TitleLink))).one()
    await db_session.refresh(row)
    assert (row.keeps, row.applies) == (2, 2)
    assert 1 <= tl.people(row.people_sketch) <= 2
    assert row.people_sketch == tl.user_bit(b"k", "p1", "", *pair) | tl.user_bit(
        b"k", "p2", "", *pair
    )


# --------------------------------------------------------------------------- #
# Migration
# --------------------------------------------------------------------------- #
PREV, HEAD = "c4e5f6a7b8d0", "d5f6a7b8c9e1"


def test_migration_round_trip(tmp_path):
    db = tmp_path / "links.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "CREATE TABLE scout_findings (id VARCHAR(32) PRIMARY KEY);"
        "INSERT INTO scout_findings VALUES ('f1');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert con.execute("SELECT linked FROM scout_findings").fetchone()[0] == 0
    con.execute(
        "INSERT INTO title_links (id, title_a, title_b) VALUES (?, 'a', 'b')",
        ("a" * 32,),
    )
    row = con.execute(
        "SELECT field, keeps, applies, people_sketch, updated_at FROM title_links"
    ).fetchone()
    assert row[:4] == ("", 0, 0, 0) and row[4]
    with pytest.raises(sqlite3.IntegrityError):  # one row per field and pair
        con.execute(
            "INSERT INTO title_links (id, title_a, title_b) VALUES (?, 'a', 'b')",
            ("b" * 32,),
        )
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert "title_links" not in tables
    cols = {r[1] for r in con.execute("PRAGMA table_info(scout_findings)")}
    assert "linked" not in cols
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE title_links" in up
    assert "user_id" not in up.split("CREATE TABLE title_links")[1].split(";")[0]
    assert "ALTER TABLE title_links ENABLE ROW LEVEL SECURITY" in up
    assert "ADD COLUMN linked SMALLINT" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE title_links" in down
