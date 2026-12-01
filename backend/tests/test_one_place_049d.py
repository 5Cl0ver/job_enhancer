"""Each setting in one place (spec 049 D): the resolver's precedence, the
migration's copy rules (pure plan + a SQLite round trip + offline Postgres
SQL), the profile's "What I'm looking for" API, and every consumer reading
the resolver (bots, Claude Scout, bot list, Claude's profile text)."""

import importlib.util
import sqlite3
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest
import pytest_asyncio

from app.api.v1 import bots as bots_api
from app.models.application_profile import ApplicationProfile
from app.models.bots import Bot
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.skill_inventory import SkillInventory
from app.services import master_profile
from app.services import scout_runs as runs
from app.services.bots import engine as bot_engine
from app.services.effective_settings import (
    effective_settings,
    resolve,
    years_from_history,
)
from tests.test_migration_email_sync import _alembic, _ok

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "d7e9f1a3b5c8_one_place_settings.py"
)
PREV, HEAD = "d6e7f8a9b0c2", "d7e9f1a3b5c8"


def _migration():
    spec = importlib.util.spec_from_file_location("one_place_migration", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


mig = _migration()


def ns(**kw):
    return SimpleNamespace(**kw)


# --------------------------------------------------------------------------- #
# The resolver (pure)
# --------------------------------------------------------------------------- #
PROFILE = ns(
    min_pay={"amount": 50000, "currency": "EUR", "period": "year"},
    search_place=None,
    city="Maplecrest",
    state="TX",
    country="United States",
    search_radius=25,
    search_radius_unit="mi",
    remote_rule="any",
    avoid_words=["Senior"],
    skip_companies=["Bramble Co"],
)


def test_profile_alone_is_the_answer():
    eff = resolve(PROFILE)
    assert eff.min_pay == {"amount": 50000.0, "currency": "EUR", "period": "year"}
    assert eff.min_pay_from == "profile"
    assert eff.yearly_min_pay == (50000, "EUR")
    # No search place: the address, with its country as a code.
    assert eff.place == {"text": "Maplecrest, TX", "country": "US"}
    assert (eff.radius, eff.radius_unit, eff.remote) == (25, "mi", "any")
    assert eff.avoid_words == ["Senior"]
    assert eff.skip_companies == ["Bramble Co"]


def test_null_overrides_use_the_profile():
    track = ns(min_pay=None, skip_rules={}, key_skills=[], years=None)
    bot = ns(
        min_pay=None, place=None, radius=None, radius_unit="mi", remote=None, rules=None
    )
    assert resolve(PROFILE, track, bot) == resolve(PROFILE)


def test_bot_beats_type_beats_profile():
    track = ns(min_pay=60000, skip_rules={"exclude": ["Intern"]}, key_skills=["SQL"])
    eff = resolve(PROFILE, track)
    assert eff.min_pay == {"amount": 60000, "currency": "USD", "period": "year"}
    assert eff.min_pay_from == "type"
    bot = ns(
        min_pay={"amount": 30, "currency": "usd", "period": "hour"},
        place={"text": "Riverbend, OR", "country": "US"},
        radius=10,
        radius_unit="km",
        remote="no",
        rules={"exclude": ["contract"], "skip_companies": ["Acme Example"]},
    )
    eff = resolve(PROFILE, track, bot, skills=["Excel"])
    assert eff.yearly_min_pay == (62400, "USD")
    assert eff.min_pay_from == "bot"
    assert eff.place_text == "Riverbend, OR" and eff.place_from == "bot"
    assert (eff.radius, eff.radius_unit, eff.remote) == (10, "km", "no")
    # Lists add up: profile + type + bot.
    assert eff.avoid_words == ["Senior", "Intern", "contract"]
    assert eff.skip_companies == ["Bramble Co", "Acme Example"]
    # The type's key skills first (emphasis), then Skills I have.
    assert eff.skills == ["SQL", "Excel"]


def test_explicit_none_overrides():
    track = ns(min_pay=0, skip_rules={}, key_skills=[])
    assert resolve(PROFILE, track).min_pay is None
    bot = ns(
        min_pay={"amount": 0, "currency": "USD", "period": "year"},
        place={"anywhere": True},
        radius=0,
        radius_unit="mi",
        remote="only",
        rules=None,
    )
    eff = resolve(PROFILE, None, bot)
    assert eff.min_pay is None and eff.min_pay_from == "bot"
    assert eff.place is None and eff.place_from == "bot"
    assert eff.radius is None and eff.radius_from == "bot"


def test_no_profile_is_safe():
    eff = resolve(None)
    assert eff.min_pay is None and eff.place is None
    assert eff.remote == "any" and eff.avoid_words == []


def test_years_from_dated_jobs_count_overlaps_once():
    history = {
        "work": [
            {
                "title": "Clerk",
                "start_year": 2018,
                "start_month": 1,
                "end_year": 2020,
                "end_month": 12,
            },
            # Overlaps the first job by a year.
            {
                "title": "Lead",
                "start_year": 2020,
                "start_month": 1,
                "end_year": 2022,
                "end_month": 12,
            },
            {"title": "Agent", "start_year": 2024, "start_month": 1, "current": True},
            {"title": "no dates"},
        ]
    }
    assert years_from_history(history, today=date(2025, 12, 31)) == 7
    assert years_from_history(None) is None
    assert years_from_history({"work": []}) is None


# --------------------------------------------------------------------------- #
# Migration copy rules (pure, on fixtures)
# --------------------------------------------------------------------------- #
T1, T2 = "t1", "t2"


def _bot(id_, **kw):
    return {
        "id": id_,
        "resume_track_id": T1,
        "place": None,
        "radius": None,
        "radius_unit": "mi",
        "remote": "any",
        "min_pay": None,
        "rules": None,
        "last_run_at": None,
        "updated_at": None,
        **kw,
    }


def _track(id_, **kw):
    return {"id": id_, "min_pay": None, "skip_rules": {}, "updated_at": None, **kw}


def test_plan_copies_the_most_used_bot_and_keeps_only_differences():
    profile = {"city": "Maplecrest", "state": "TX", "country": "United States"}
    pay = {"amount": 55000, "currency": "USD", "period": "year"}
    used = _bot(
        "b1",
        place={"text": "Riverbend, OR", "country": "US"},
        radius=30,
        remote="any",
        min_pay=pay,
        last_run_at="2026-11-30T08:00:00+00:00",
    )
    same = _bot(
        "b2",
        place={"text": "riverbend,  or", "country": "US"},
        radius=30,
        min_pay=dict(pay),
        updated_at="2026-11-01T08:00:00+00:00",
    )
    other = _bot(
        "b3",
        place=None,
        radius=None,
        remote="only",
        min_pay={"amount": 40, "currency": "USD", "period": "hour"},
    )
    prof, tracks, bots = mig.plan_up(profile, [_track(T1)], [same, other, used])
    assert prof["min_pay"] == {"amount": 55000.0, "currency": "USD", "period": "year"}
    assert prof["search_place"] == {"text": "Riverbend, OR", "country": "US"}
    assert (prof["search_radius"], prof["search_radius_unit"]) == (30, "mi")
    assert prof["remote_rule"] == "any"
    # The seed and its twin now use the profile for place, radius, remote.
    for b in ("b1", "b2"):
        assert bots[b]["place"] is None
        assert bots[b]["radius"] is None
        assert bots[b]["remote"] is None
        # Their type had no minimum (kept as "none" below), so their own pay
        # stays as an override: what they find never changes.
        assert "min_pay" not in bots[b]
    # The one that differs keeps its own: remote only, its pay; and its old
    # "no place / board radius" stays as an explicit "none here".
    assert "remote" not in bots["b3"] and "min_pay" not in bots["b3"]
    assert bots["b3"]["place"] == {"anywhere": True}
    assert bots["b3"]["radius"] == 0
    # The type had no minimum: it keeps "none" explicitly (0).
    assert tracks[T1]["min_pay"] == 0


def test_plan_uses_the_latest_type_minimum_when_no_bot_has_one():
    old = _track(T1, min_pay=40000, updated_at="2026-01-01T00:00:00")
    new = _track(T2, min_pay=65000, updated_at="2026-06-01T00:00:00")
    prof, tracks, bots = mig.plan_up(None, [old, new], [])
    assert prof["min_pay"] == {"amount": 65000.0, "currency": "USD", "period": "year"}
    assert tracks[T2]["min_pay"] is None  # same as the profile now
    assert T1 not in tracks  # differs: kept
    assert bots == {}
    # No bot: nothing about place is invented.
    assert "search_place" not in prof and "remote_rule" not in prof


def test_plan_bot_pay_equal_to_its_type_is_cleared():
    tracks = [_track(T1, min_pay=50000)]
    bot = _bot("b1", min_pay={"amount": 50000, "currency": "USD", "period": "year"})
    prof, track_ch, bot_ch = mig.plan_up(None, tracks, [bot])
    assert bot_ch["b1"]["min_pay"] is None
    assert track_ch.get(T1, {}).get("min_pay", 50000) is None  # equals profile


def test_plan_moves_shared_words_and_companies():
    tracks = [
        _track(T1, skip_rules={"exclude": ["Senior", "Intern"], "degree_only": True}),
        _track(T2, skip_rules={"exclude": ["senior", "Contract"]}),
    ]
    bots = [
        _bot("b1", rules={"skip_companies": ["Bramble Co", "Acme Example"]}),
        _bot("b2", rules={"skip_companies": ["bramble co"], "exclude": ["x"]}),
    ]
    prof, track_ch, bot_ch = mig.plan_up(None, tracks, bots)
    assert prof["avoid_words"] == ["Senior"]
    assert track_ch[T1]["skip_rules"] == {"exclude": ["Intern"], "degree_only": True}
    assert track_ch[T2]["skip_rules"] == {"exclude": ["Contract"]}
    assert prof["skip_companies"] == ["Bramble Co"]
    assert bot_ch["b1"]["rules"]["skip_companies"] == ["Acme Example"]
    assert bot_ch["b2"]["rules"] == {"skip_companies": [], "exclude": ["x"]}


def test_plan_keeps_behaviour_for_every_bot():
    """Whatever the mix, each bot resolves after the copy exactly as it ran
    before (the old engine: bot pay, else the type's USD pay; bot place,
    radius and remote as they were)."""
    profile = {"city": "Maplecrest", "state": "TX", "country": "United States"}
    tracks = [_track(T1, min_pay=45000), _track(T2)]
    bots = [
        _bot("a", min_pay={"amount": 70000, "currency": "EUR", "period": "year"},
             place={"text": "Lakeside", "country": "DE"}, radius=20,
             last_run_at="2026-11-30T00:00:00"),
        _bot("b", resume_track_id=T2, remote="no"),
        _bot("c", place={"text": "Maplecrest, TX", "country": "US"}, radius=20),
        _bot("d", resume_track_id=T2, min_pay={"amount": 70000, "currency": "EUR",
                                               "period": "year"}),
    ]  # fmt: skip

    def before(b):
        t = next(t for t in tracks if t["id"] == b["resume_track_id"])
        pay = mig._yearly(b["min_pay"]) or mig._track_pay(t["min_pay"])
        return pay, mig._place_key(b["place"]), b["radius"] or None, b["remote"]

    want = {b["id"]: before(b) for b in bots}
    prof_ch, track_ch, bot_ch = mig.plan_up(profile, tracks, bots)
    prof = ns(
        **profile,
        **{k: None for k, _ in mig.PROFILE_COLUMNS},
    )
    for k, v in prof_ch.items():
        setattr(prof, k, v)
    by_track = {t["id"]: ns(**{**t, **track_ch.get(t["id"], {})}) for t in tracks}
    for b in bots:
        row = ns(**{**b, **bot_ch.get(b["id"], {})})
        eff = resolve(prof, by_track[b["resume_track_id"]], row)
        y = eff.yearly_min_pay
        got = (
            (float(y[0]), y[1]) if y[0] else None,
            mig._place_key(eff.place),
            eff.radius,
            eff.remote,
        )
        exp = want[b["id"]]
        exp = ((float(exp[0][0]), exp[0][1]) if exp[0] else None, *exp[1:])
        assert got == exp, b["id"]


def test_plan_down_puts_the_profile_back():
    profile = {
        "city": "Maplecrest",
        "state": "TX",
        "country": "United States",
        "min_pay": {"amount": 50000, "currency": "USD", "period": "year"},
        "search_place": None,
        "search_radius": 25,
        "search_radius_unit": "mi",
        "remote_rule": "no",
        "avoid_words": ["Senior"],
        "skip_companies": ["Bramble Co"],
    }
    tracks = [_track(T1), _track(T2, min_pay=0)]
    bots = [
        _bot("b1", remote=None),
        _bot("b2", place={"anywhere": True}, radius=0, remote="any"),
    ]
    track_ch, bot_ch = mig.plan_down(profile, tracks, bots)
    assert track_ch[T1]["min_pay"] == 50000
    assert track_ch[T2]["min_pay"] is None
    assert track_ch[T1]["skip_rules"]["exclude"] == ["Senior"]
    assert bot_ch["b1"]["remote"] == "no"
    assert bot_ch["b1"]["radius"] == 25
    assert bot_ch["b1"]["place"] == {"text": "Maplecrest, TX", "country": "US"}
    assert bot_ch["b1"]["rules"]["skip_companies"] == ["Bramble Co"]
    assert bot_ch["b2"]["place"] is None and bot_ch["b2"]["radius"] is None


# --------------------------------------------------------------------------- #
# Migration on a database (SQLite temp file; offline Postgres SQL)
# --------------------------------------------------------------------------- #
USER = "a" * 32
_OLD = f"""
CREATE TABLE users (id CHAR(32) PRIMARY KEY);
CREATE TABLE application_profiles (
  user_id CHAR(32) PRIMARY KEY, city VARCHAR(100), state VARCHAR(100),
  country VARCHAR(100), updated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE resume_tracks (id CHAR(32) PRIMARY KEY, user_id CHAR(32),
  min_pay INTEGER, skip_rules JSON NOT NULL, updated_at DATETIME);
CREATE TABLE bots (id CHAR(32) PRIMARY KEY, user_id CHAR(32),
  resume_track_id CHAR(32), place JSON, radius INTEGER,
  radius_unit VARCHAR(2) NOT NULL DEFAULT 'mi',
  remote VARCHAR(4) NOT NULL DEFAULT 'any', min_pay JSON, rules JSON,
  last_run_at DATETIME, updated_at DATETIME);
CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);
INSERT INTO alembic_version VALUES ('{PREV}');
INSERT INTO users VALUES ('{USER}');
INSERT INTO application_profiles (user_id, city, state, country)
  VALUES ('{USER}', 'Maplecrest', 'TX', 'United States');
INSERT INTO resume_tracks VALUES ('{"c" * 32}', '{USER}', NULL,
  '{{"exclude": ["Senior"]}}', '2026-11-01 00:00:00');
INSERT INTO bots VALUES ('{"b" * 32}', '{USER}', '{"c" * 32}',
  '{{"text": "Maplecrest, TX", "country": "US"}}', 25, 'mi', 'any',
  '{{"amount": 60000, "currency": "USD", "period": "year"}}', NULL,
  '2026-11-30 08:00:00', '2026-11-30 08:00:00');
INSERT INTO bots VALUES ('{"d" * 32}', '{USER}', '{"c" * 32}', NULL, NULL, 'mi',
  'only', NULL, NULL, NULL, '2026-10-01 08:00:00');
"""


def _cols(con, table):
    return {r[1] for r in con.execute(f"PRAGMA table_info({table})")}


def test_migration_round_trip(tmp_path):
    db = tmp_path / "one.db"
    con = sqlite3.connect(db)
    con.executescript(_OLD)
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    row = con.execute(
        "SELECT min_pay, search_place, search_radius, remote_rule, avoid_words"
        " FROM application_profiles"
    ).fetchone()
    assert '"amount": 60000' in row[0]
    assert row[1] is None  # the bot's place is just the address
    assert row[2] == 25 and row[3] == "any"
    assert row[4] == '["Senior"]'
    bots = dict(
        (r[0], r[1:])
        for r in con.execute("SELECT id, place, radius, remote, min_pay FROM bots")
    )
    # Place, radius, remote now the profile's; its pay differs from its
    # type's ("none") so it stays.
    assert bots["b" * 32][:3] == (None, None, None)
    assert '"amount": 60000' in bots["b" * 32][3]
    assert bots["d" * 32][0] == '{"anywhere": true}'
    assert bots["d" * 32][1] == 0 and bots["d" * 32][2] == "only"
    track = con.execute("SELECT min_pay, skip_rules FROM resume_tracks").fetchone()
    assert track == (0, '{"exclude": []}')
    con.execute("INSERT INTO bots (id, user_id, resume_track_id) VALUES (?, ?, ?)",
                ("e" * 32, USER, "c" * 32))  # fmt: skip
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    assert "min_pay" not in _cols(con, "application_profiles")
    bots = dict(
        (r[0], r[1:])
        for r in con.execute("SELECT id, place, radius, remote, min_pay FROM bots")
    )
    b = bots["b" * 32]
    assert '"Maplecrest, TX"' in b[0] and b[1] == 25 and b[2] == "any"
    assert bots["d" * 32][:3] == (None, None, "only")
    assert bots["e" * 32][2] == "any"  # a null remote gets the old default
    track = con.execute("SELECT min_pay, skip_rules FROM resume_tracks").fetchone()
    assert track == (None, '{"exclude": ["Senior"]}')
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ADD COLUMN min_pay JSON" in up
    assert "ADD COLUMN avoid_words JSON" in up
    assert "ALTER COLUMN remote DROP NOT NULL" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP COLUMN skip_companies" in down
    assert "ALTER COLUMN remote SET NOT NULL" in down


# --------------------------------------------------------------------------- #
# API: What I'm looking for
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_looking_for_api(client):
    r = await client.get("/v1/users/me/looking-for")
    assert r.status_code == 200
    assert r.json()["min_pay"] is None and r.json()["remote_rule"] == "any"

    r = await client.put(
        "/v1/users/me/looking-for",
        json={
            "min_pay": {"amount": 4000, "currency": "eur", "period": "month"},
            "search_place": {"text": "  Lakeside ", "country": "de"},
            "search_radius": 40,
            "search_radius_unit": "km",
            "remote_rule": "no",
            "avoid_words": ["Senior", " senior ", "Lead"],
            "skip_companies": ["Bramble Co"],
        },
    )
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["min_pay"] == {"amount": 4000.0, "currency": "EUR", "period": "month"}
    assert out["pay_words"] == "4,000 EUR a month"
    assert out["search_place"] == {"text": "Lakeside", "country": "DE"}
    assert out["where_words"] == "Lakeside (DE), within 40 km, on-site only"
    assert out["avoid_words"] == ["Senior", "Lead"]

    # Only what's sent changes; null clears.
    r = await client.put("/v1/users/me/looking-for", json={"min_pay": None})
    assert r.json()["min_pay"] is None
    assert r.json()["skip_companies"] == ["Bramble Co"]


# --------------------------------------------------------------------------- #
# Consumers read the resolver
# --------------------------------------------------------------------------- #
@pytest_asyncio.fixture
async def setup(db_session, test_user):
    db_session.add(
        ApplicationProfile(
            user_id=test_user.id,
            city="Maplecrest",
            state="TX",
            country="United States",
            min_pay={"amount": 52000, "currency": "USD", "period": "year"},
            search_radius=30,
            remote_rule="any",
            avoid_words=["Senior"],
            skip_companies=["Bramble Co"],
        )
    )
    track = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="Help desk",
        target_titles=["Help Desk Technician"],
        key_skills=["Windows"],
        skip_rules={"exclude": ["Intern"]},
    )
    db_session.add(track)
    db_session.add(SkillInventory(user_id=test_user.id, skill="excel", level="have"))
    await db_session.commit()
    return track


@pytest.mark.asyncio
async def test_bot_with_no_overrides_runs_on_the_profile(db_session, test_user, setup):
    bot = Bot(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="Near home",
        resume_track_id=setup.id,
        sources={},
    )
    db_session.add(bot)
    await db_session.commit()
    c = await bot_engine.bot_criteria(db_session, test_user.id, bot, setup)
    assert (c["min_pay"], c["min_pay_currency"]) == (52000, "USD")
    assert c["location"] == "Maplecrest, TX" and c["country"] == "US"
    assert c["radius_miles"] == 30
    assert c["track"]["skip"]["exclude"] == ["Senior", "Intern"]
    assert c["skip_companies"] == ["Bramble Co"]

    # Change the minimum in ONE place: the bot follows.
    profile = await db_session.get(ApplicationProfile, test_user.id)
    profile.min_pay = {"amount": 30, "currency": "USD", "period": "hour"}
    await db_session.commit()
    c = await bot_engine.bot_criteria(db_session, test_user.id, bot, setup)
    assert c["min_pay"] == 62400


@pytest.mark.asyncio
async def test_scout_reads_the_profile_unless_the_search_sets_pay(
    db_session, test_user, setup
):
    mission = ns(
        id=uuid.uuid4(),
        name="Help desk",
        source="indeed",
        job_count=5,
        posted_within_days=7,
        min_pay=None,
        location="Maplecrest",
        radius_miles=None,
        remote="any",
        min_fit=6,
        extra_instructions=None,
        collection_id=None,
        auto_save=False,
        linkedin_geo_id=None,
        overrides=None,
    )
    c = await runs._criteria(db_session, test_user.id, mission, setup)
    assert (c["min_pay"], c["min_pay_currency"]) == (52000, "USD")
    assert c["track"]["skip"]["exclude"] == ["Senior", "Intern"]
    mission.min_pay = 70000
    c = await runs._criteria(db_session, test_user.id, mission, setup)
    assert c["min_pay"] == 70000
    # The search's own minimum keeps its old meaning: the search country's
    # currency (none given), as before.
    assert c["min_pay_currency"] is None
    # So does a type's.
    mission.min_pay = None
    setup.min_pay = 45000
    c = await runs._criteria(db_session, test_user.id, mission, setup)
    assert (c["min_pay"], c["min_pay_currency"]) == (45000, None)


@pytest.mark.asyncio
async def test_letting_a_word_through_is_for_this_bot_only(
    client, db_session, test_user, setup
):
    bots_api._limiter.reset()
    make = {
        "resume_track_id": str(setup.id),
        "sources": {"indeed": False, "ziprecruiter": False},
    }
    one = (await client.post("/v1/bots", json={"name": "One", **make})).json()
    two = (await client.post("/v1/bots", json={"name": "Two", **make})).json()
    url = f"/v1/bots/{one['id']}/rules"
    r = await client.post(url, json={"kind": "unexclude_word", "value": "senior"})
    assert r.status_code == 200, r.text
    assert r.json()["rules"]["allow"] == ["senior"]
    assert "Senior" not in r.json()["effective"]["avoid_words"]
    # The profile and the other bot are untouched.
    profile = await db_session.get(ApplicationProfile, test_user.id)
    await db_session.refresh(profile)
    assert profile.avoid_words == ["Senior"]
    others = (await client.get("/v1/bots")).json()
    assert (
        "Senior"
        in next(b for b in others if b["id"] == two["id"])["effective"]["avoid_words"]
    )
    # Undo takes the allow back.
    r = await client.post(url, json={"kind": "unallow_word", "value": "senior"})
    assert r.json()["rules"]["allow"] == []
    assert "Senior" in r.json()["effective"]["avoid_words"]


def test_allow_list_subtracts_from_every_level():
    track = ns(min_pay=None, skip_rules={"exclude": ["Intern"]}, key_skills=[])
    bot = ns(
        min_pay=None,
        place=None,
        radius=None,
        radius_unit="mi",
        remote=None,
        rules={"exclude": ["contract"], "allow": ["senior", "INTERN"]},
    )
    assert resolve(PROFILE, track, bot).avoid_words == ["contract"]


def test_plan_bot_without_place_stays_anywhere():
    # Even with no address at all, and never limited to a country later.
    prof, _, bots = mig.plan_up(None, [_track(T1)], [_bot("b1", place=None)])
    assert bots["b1"]["place"] == {"anywhere": True}
    # A bot place with no country is not the address with a country.
    profile = {"city": "Maplecrest", "state": "TX", "country": "United States"}
    seed = _bot("b1", place={"text": "Maplecrest, TX"}, last_run_at="2026-11-30")
    other = _bot("b2", place={"text": "Maplecrest, TX", "country": "US"})
    prof, _, bots = mig.plan_up(profile, [_track(T1)], [seed, other])
    assert prof["search_place"] == {"text": "Maplecrest, TX"}
    assert bots["b1"]["place"] is None  # equals the new search place
    assert "place" not in bots["b2"]  # differs (has a country): kept
    # A country the short table doesn't know is kept as written.
    assert mig._address({"city": "Lakeside", "country": "Narnia"}) == {
        "text": "Lakeside",
        "country": "Narnia",
    }


@pytest.mark.asyncio
async def test_bot_list_shows_what_each_bot_uses(client, db_session, setup):
    bots_api._limiter.reset()
    r = await client.post(
        "/v1/bots",
        json={
            "name": "Near home",
            "resume_track_id": str(setup.id),
            "sources": {"indeed": False, "ziprecruiter": False},
        },
    )
    assert r.status_code == 201, r.text
    bot = r.json()
    assert bot["remote"] is None and bot["place"] is None and bot["min_pay"] is None
    eff = bot["effective"]
    assert eff["min_pay_from"] == "profile" and eff["place_text"] == "Maplecrest, TX"

    # "Change for this bot only", then back to "use my profile".
    url = f"/v1/bots/{bot['id']}"
    r = await client.patch(
        url,
        json={"min_pay": {"amount": 70000, "currency": "USD", "period": "year"}},
    )
    assert r.json()["effective"]["min_pay_from"] == "bot"
    r = await client.patch(url, json={"min_pay": None, "place": {"anywhere": True}})
    assert r.json()["effective"]["min_pay_from"] == "profile"
    assert r.json()["place"] == {"anywhere": True}
    assert r.json()["effective"]["place"] is None


@pytest.mark.asyncio
async def test_profile_text_has_skills_years_and_currency(db_session, test_user, setup):
    profile = await db_session.get(ApplicationProfile, test_user.id)
    profile.min_pay = {"amount": 48000, "currency": "EUR", "period": "year"}
    profile.desired_salary = 55000
    db_session.add(
        Resume(
            user_id=test_user.id,
            filename="cv.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text="Help desk technician.",
            is_active=True,
            parsed_history={
                "work": [{"title": "Technician", "start_year": 2019, "current": True}]
            },
        )
    )
    await db_session.commit()
    text = await master_profile.profile_text(db_session, test_user)
    assert "- Minimum pay: 48,000 EUR a year" in text
    assert "- Desired salary (EUR a year): 55,000" in text
    assert "- Skills I have: excel" in text
    assert "- Years of experience (from résumé dates): " in text
    assert "- Jobs to avoid (words): Senior" in text
    assert "Maplecrest, TX (US), within 30 mi, or remote" in text


@pytest.mark.asyncio
async def test_effective_settings_loads_everything(db_session, test_user, setup):
    eff = await effective_settings(db_session, test_user.id, track=setup, about=True)
    assert eff.skills == ["Windows", "excel"]
    assert eff.avoid_words == ["Senior", "Intern"]
