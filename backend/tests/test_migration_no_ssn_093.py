"""Spec 093's migration (alembic o093a1b2c3d4): the database's own copy of
the rule, and the CHECKs on every answer table.

The Postgres tests run only where a local Postgres answers at
127.0.0.1:54322 (never anywhere else), in a throwaway database whose name
starts with ``ssn093_``, through alembic's own connection, which has
prepared statements off the way the pooler runs. Only made-up numbers.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

from app.models import Base, ssn_events
from app.services import ssn_guard
from app.services.secret_answers import never_keep
from tests.test_migration_email_sync import _alembic, _ok

BACKEND = Path(__file__).resolve().parents[1]
FILE = BACKEND / "alembic" / "versions" / "o093a1b2c3d4_no_ssn_any_form.py"
PREV, HEAD = "n092a1b2c3d4", "o093a1b2c3d4"
BEFORE_092 = "m090a1b2c3d4"
FAKE, NINE = "123-45-6789", "123456789"
ARABIC = "١٢٣-٤٥-٦٧٨٩"
CASES = json.loads(
    (Path(__file__).parent / "data" / "ssn_cases.json").read_text(encoding="utf-8")
)


def _migration():
    spec = importlib.util.spec_from_file_location("o093", FILE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ── Anywhere ───────────────────────────────────────────────────────────────
def test_the_frozen_functions_are_the_apps_rule_today():
    """The rule changed? The database needs a new migration that makes the
    functions again (CREATE OR REPLACE), and this test points at it."""
    assert list(_migration().FUNCTIONS) == ssn_guard.pg_functions()


def test_it_comes_right_after_092_and_only_adds():
    m = _migration()
    assert (m.revision, m.down_revision) == (HEAD, PREV)
    src = FILE.read_text(encoding="utf-8")
    up = src[src.index("def upgrade()") : src.index("def downgrade()")]
    for word in ("DROP TABLE", "DROP COLUMN", "TRUNCATE", "ALTER COLUMN"):
        assert word not in up
    # The scrub comes before the constraint is validated, so it cannot fail.
    assert up.index("DELETE FROM") < up.index("VALIDATE CONSTRAINT")
    assert up.index("LOCK TABLE") < up.index("DELETE FROM")
    assert "NOT VALID" in up


def test_every_answer_column_has_a_check():
    """A new answer table or column with no database rule fails here."""
    m = _migration()
    for table, (cols, _) in ssn_events.ANSWER_COLUMNS.items():
        assert table in m.ANSWERS, table
        assert {c for c, _ in m.ANSWERS[table][0]} == set(cols), table
        for c, is_json in m.ANSWERS[table][0]:
            from sqlalchemy import JSON

            assert isinstance(Base.metadata.tables[table].c[c].type, JSON) is is_json
    for table, column, _ in m.TEXTS:
        assert column in Base.metadata.tables[table].c, (table, column)


def test_postgres_offline_sql_has_the_functions_the_checks_and_no_values():
    url = "postgresql+asyncpg://u:p@offline.invalid/db"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for name in ssn_guard.PG_FUNCTIONS:
        assert f"CREATE OR REPLACE FUNCTION {name}(" in up
    for table in ssn_events.ANSWER_COLUMNS:
        assert f"ADD CONSTRAINT ck_{table}_no_ssn_093 CHECK" in up
        assert f"VALIDATE CONSTRAINT ck_{table}_no_ssn_093" in up
    assert FAKE not in up and "900-12-4471" not in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP CONSTRAINT IF EXISTS ck_custom_answers_no_ssn_093" in down
    assert "DROP FUNCTION IF EXISTS je_ssn_answer" in down
    assert "DELETE FROM" not in down and "UPDATE custom" not in down


def test_sqlite_does_nothing(tmp_path):
    db = tmp_path / "t.db"
    url = f"sqlite+aiosqlite:///{db}"
    _ok(_alembic(None, "stamp", PREV, url=url))
    _ok(_alembic(None, "upgrade", HEAD, url=url))
    _ok(_alembic(None, "downgrade", PREV, url=url))


# ── Real Postgres (local only) ────────────────────────────────────────────
LOCAL = "127.0.0.1:54322"
ADMIN = f"postgresql://postgres:postgres@{LOCAL}/postgres"


def _pg_up() -> bool:
    try:
        import asyncpg
    except ImportError:
        return False

    async def ping() -> bool:
        try:
            con = await asyncio.wait_for(asyncpg.connect(ADMIN), 3)
        except Exception:  # noqa: BLE001
            return False
        await con.close()
        return True

    return asyncio.run(ping())


def _run(coro):
    return asyncio.run(coro)


def _pg_alembic(name: str, *args: str):
    url = f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
    assert LOCAL in url and name.startswith("ssn093_")  # never anything else
    env = {
        **os.environ,
        "DATABASE_URL": url,
        "SUPABASE_URL": "https://example.supabase.co",
        "NVIDIA_API_KEY": "test",
        "ADZUNA_APP_ID": "test",
        "ADZUNA_APP_KEY": "test",
        "JSEARCH_API_KEY": "test",
    }
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        timeout=240,
    )


async def _connect(name: str):
    import asyncpg

    # statement_cache_size=0: prepared statements off, as the pooler has it.
    return await asyncpg.connect(
        f"postgresql://postgres:postgres@{LOCAL}/{name}", statement_cache_size=0
    )


@pytest.fixture
def pg_db():
    if not _pg_up():
        pytest.skip("no local Postgres at 127.0.0.1:54322")
    import asyncpg
    from sqlalchemy.ext.asyncio import create_async_engine

    name = f"ssn093_{uuid.uuid4().hex[:10]}"

    async def make():
        con = await asyncpg.connect(ADMIN)
        await con.execute(f'CREATE DATABASE "{name}"')
        await con.close()
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
        )
        async with engine.begin() as c:
            await c.run_sync(Base.metadata.create_all)
        await engine.dispose()

    async def drop():
        con = await asyncpg.connect(ADMIN)
        await con.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await con.close()

    _run(make())
    try:
        yield name
    finally:
        _run(drop())


async def _seed(name: str) -> dict:
    """Rows as an older version could have left them (after 092's scrub):
    forms 092 did not know. Written with the tables themselves (never
    through the ORM, whose net would stop them)."""
    from sqlalchemy import insert
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(
        f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
    )
    uid = uuid.uuid4()
    T = Base.metadata.tables
    rows: list[tuple[str, dict]] = [
        ("users", {"id": uid, "email": "wren@example.com", "role": "user"})
    ]

    def ca(key, question, answer):
        rows.append(
            (
                "custom_answers",
                {
                    "user_id": uid,
                    "question_key": key,
                    "question_text": question,
                    "answer": answer,
                },
            )
        )

    kept = {
        "phone": ("Phone", "612345678"),
        "zip": ("ZIP code", "97201-1234"),
        "emp": ("Employee ID", NINE),
        "pay": ("Desired salary", "$120,000"),
        "start": ("Start date", "2026-12-24"),
        "essay": ("Why us?", "I like the team and the mission a great deal."),
    }
    gone = {
        "number": ("Number", NINE),
        "blank": ("", "123 456 789"),
        "masked": ("Favourite", "XXX-XX-6789"),
        "masked2": ("Favourite two", "***-**-6789"),
        "slashes": ("Other", "123/45/6789"),
        "arabic": (
            "Other two",
            "\u0661\u0662\u0663-\u0664\u0665-\u0666\u0667\u0668\u0669",
        ),
        "wide": (
            "Other three",
            "\uff11\uff12\uff13\uff0d\uff14\uff15\uff0d\uff16\uff17\uff18\uff19",
        ),
        "lrm": ("Other four", "12\u200e3-45-6789"),
    }
    for key, (q, a) in {**kept, **gone}.items():
        ca(key, q, a)
    ca("long", "Anything else?", "Sure. " * 10 + "It was XXX-XX-6789 once.")
    ca("words", f"Is {FAKE} your number?", "Yes")
    for question, answer in (("Number", NINE), ("Cell", "612345678")):
        rows.append(
            (
                "profile_facts",
                {
                    "id": uuid.uuid4(),
                    "user_id": uid,
                    "question": question,
                    "answer": answer,
                },
            )
        )
    for fp, answer in (
        ({"label": "Number"}, NINE),
        ({"label": "Mobile", "type": "tel"}, "612345678"),
    ):
        rows.append(
            (
                "taught_fields",
                {
                    "id": uuid.uuid4(),
                    "user_id": uid,
                    "site": "x.example",
                    "fingerprint": fp,
                    "answer": answer,
                },
            )
        )
    for key, value in (
        ("contact.phone", "612345678"),
        ("address.line2", NINE),
        ("custom.abc", "612345678"),
        ("custom.def", "XXX-XX-6789"),
    ):
        rows.append(
            (
                "profile_answers",
                {
                    "id": uuid.uuid4(),
                    "user_id": uid,
                    "field_key": key,
                    "scope": "everywhere",
                    "value": value,
                    "value_text": value,
                    "source": "you",
                    "legacy_keys": [],
                },
            )
        )
    rows.append(
        (
            "application_profiles",
            {
                "user_id": uid,
                "first_name": "Wren",
                "phone": "612345678",
                "address_line2": ARABIC,
            },
        )
    )
    async with engine.begin() as con:
        for table, values in rows:
            await con.execute(insert(T[table]).values(**values))
    await engine.dispose()
    return {"user": uid, "kept": sorted(kept), "gone": sorted(gone)}


async def _state(name: str) -> dict:
    con = await _connect(name)
    out = {
        "custom": {
            r["question_key"]: (r["question_text"], r["answer"])
            for r in await con.fetch("SELECT * FROM custom_answers")
        },
        "facts": sorted(
            r["answer"] for r in await con.fetch("SELECT * FROM profile_facts")
        ),
        "taught": sorted(
            r["answer"] for r in await con.fetch("SELECT * FROM taught_fields")
        ),
        "answers": sorted(
            r["field_key"] for r in await con.fetch("SELECT * FROM profile_answers")
        ),
        "profile": dict(
            await con.fetchrow(
                "SELECT first_name, phone, address_line2 FROM application_profiles"
            )
        ),
        "checks": sorted(
            r["conname"]
            for r in await con.fetch(
                "SELECT conname FROM pg_constraint WHERE conname LIKE '%_no_ssn_093'"
            )
        ),
        "valid": [
            r["convalidated"]
            for r in await con.fetch(
                "SELECT convalidated FROM pg_constraint WHERE conname LIKE '%_no_ssn%'"
            )
        ],
        "functions": sorted(
            r["proname"]
            for r in await con.fetch(
                "SELECT proname FROM pg_proc WHERE proname LIKE 'je_%'"
            )
        ),
    }
    await con.close()
    return out


async def _refused(name: str, uid, question: str, answer: str) -> bool:
    """Does the database itself refuse this answer under this question?"""
    import asyncpg

    con = await _connect(name)
    try:
        await con.execute(
            "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
            " VALUES ($1, $2, $3, $4)",
            uid,
            uuid.uuid4().hex,
            question,
            answer,
        )
    except asyncpg.CheckViolationError:
        return True
    finally:
        await con.close()
    return False


def test_postgres_upgrade_scrubs_then_checks(pg_db):
    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    ids = _run(_seed(pg_db))
    proc = _ok(_pg_alembic(pg_db, "upgrade", HEAD))  # 092, then 093
    assert FAKE not in proc.stdout + proc.stderr
    assert NINE not in proc.stdout + proc.stderr
    s = _run(_state(pg_db))
    # Only what the rule refuses went; every ordinary answer is still there.
    assert sorted(set(s["custom"]) - {"long", "words"}) == ids["kept"]
    assert s["custom"]["phone"] == ("Phone", "612345678")
    assert s["custom"]["emp"] == ("Employee ID", NINE)
    assert (
        "[removed]" in s["custom"]["long"][1] and "6789" not in s["custom"]["long"][1]
    )
    assert s["custom"]["words"] == ("Is [removed] your number?", "Yes")
    assert s["facts"] == ["612345678"]
    assert s["taught"] == ["612345678"]
    assert s["answers"] == ["contact.phone", "custom.abc"]
    assert s["profile"] == {
        "first_name": "Wren",
        "phone": "612345678",
        "address_line2": None,
    }
    m = _migration()
    assert s["checks"] == sorted(m.check_name(t) for t in m._tables())
    assert all(s["valid"])
    assert s["functions"] == sorted(ssn_guard.PG_FUNCTIONS)

    # The database itself now refuses every form.
    for answer, question in CASES["db_yes"]:
        assert _run(_refused(pg_db, ids["user"], question, answer)), ascii(answer)
    for answer, question in CASES["db_no"]:
        if question == "SSN":
            continue  # by its words: the app's rule, not the database's
        assert not _run(_refused(pg_db, ids["user"], question, answer)), ascii(answer)

    _ok(_pg_alembic(pg_db, "upgrade", HEAD))  # idempotent
    _ok(_pg_alembic(pg_db, "downgrade", PREV))
    after = _run(_state(pg_db))
    assert after["checks"] == [] and after["functions"] == []
    assert set(ids["kept"]) <= set(after["custom"])  # downgrade deletes nothing
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))  # and back up
    assert len(_run(_state(pg_db))["checks"]) == len(m._tables())


def test_postgres_never_refuses_what_the_app_keeps(pg_db):
    """The database's rule is the narrower one: a CHECK is never the first
    to say no. Every shared case, with its words."""
    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))

    async def go():
        con = await _connect(pg_db)
        rows = (
            CASES["must_save"]
            + CASES["attack_refused"]
            + [r[:2] for r in CASES["attack_kept"]]
            + CASES["false_block_hole_closed"]
        )
        wrong, refused = [], 0
        for value, words in rows:
            if not isinstance(value, str) or "\x00" in value:
                continue
            try:
                value.encode("utf-8")
            except UnicodeEncodeError:
                continue  # half an emoji: Postgres cannot be sent it at all
            said = " ".join(w for w in words if isinstance(w, str))
            db = await con.fetchval("SELECT je_ssn_answer($1, $2)", value, said)
            refused += bool(db)
            if db and not never_keep(value, *words):
                wrong.append((value, words))
        await con.close()
        return wrong, refused

    wrong, refused = _run(go())
    # None at all: the database folds every character the app folds (the
    # first cut did not know the Kelvin sign, which the app reads as "K").
    assert [ascii(v) for v, _ in wrong] == []
    assert refused > 1000


def test_postgres_the_app_never_reaches_a_check(pg_db):
    """Through the app's own session (prepared statements off): what the
    database would refuse is dropped or scrubbed by the net first, so no
    write ever fails."""
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models.application_profile import ApplicationProfile
    from app.models.custom_answer import CustomAnswer
    from app.models.user import User
    from app.services import ssn_scrub

    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))

    async def go():
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{pg_db}",
            connect_args={
                "prepared_statement_cache_size": 0,
                "statement_cache_size": 0,
            },
        )
        factory = async_sessionmaker(engine, expire_on_commit=False)
        async with factory() as db:
            user = User(email="wren@example.com", role="user")
            db.add(user)
            await db.flush()
            db.add(
                ApplicationProfile(
                    user_id=user.id, first_name="Wren", address_line2=NINE
                )
            )
            for i, (answer, question) in enumerate(CASES["db_yes"] + CASES["db_no"]):
                db.add(
                    CustomAnswer(
                        user_id=user.id,
                        question_key=f"k{i}",
                        question_text=question or "?",
                        answer=answer,
                    )
                )
            await db.commit()  # never raises
            kept = (await db.scalars(select(CustomAnswer.answer))).all()
            profile = await db.scalar(select(ApplicationProfile))
            count = await ssn_scrub.count_in(db)
        again = await ssn_scrub.scrub(factory)
        await engine.dispose()
        return kept, profile.address_line2, count, again

    kept, line2, count, again = _run(go())
    assert sorted(kept) == sorted(a for a, q in CASES["db_no"] if q != "SSN")
    assert line2 in (None, "")
    assert count == 0 and again == 0


# ── Second round (real Postgres, local only) ──────────────────────────────
FAMILY = "\U0001f468‍\U0001f469‍\U0001f467"
# Accents written as a letter and a mark, a long dash, a full-width "$",
# Arabic-Indic digits, an emoji made of three: none of it is the number.
AROUND = f"Café — résumé ＄ ٣٤ {FAMILY}"
# The 092 CHECK's reader as main wrote it (any emoji's escape was read as
# plain text, so its digits could join a date into the shape).
OLD_092_VALUE = (
    "translate(regexp_replace((CASE WHEN CAST(value AS text) ~ "
    "'(\\\\u(0000|[dD][89a-fA-F][0-9a-fA-F]{2})|[0-9][eE][+-]?[0-9]{4,})' "
    "THEN regexp_replace(CAST(value AS text), '\\\\u00[aA]0', ' ', 'g') "
    "ELSE (CAST(value AS jsonb) #>> '{}') END), "
    "'[\\u200b-\\u200d\\u2060\\ufeff]', '', 'g'), "
    "U&'\\FF10\\FF11\\FF12\\FF13\\FF14\\FF15\\FF16\\FF17\\FF18\\FF19', '0123456789')"
)


async def _seed_text(name: str) -> dict:
    from sqlalchemy import insert
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(
        f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
    )
    T = Base.metadata.tables
    uid, job = uuid.uuid4(), uuid.uuid4()
    note = f"{AROUND} call {FAKE}, German office: 030 12 3456"
    rows = [
        ("users", {"id": uid, "email": "wren@example.com", "role": "user"}),
        (
            "custom_answers",
            {
                "user_id": uid,
                "question_key": "words",
                "question_text": f"{AROUND} is {FAKE} right?",
                "answer": "Yes",
            },
        ),
        (
            "custom_answers",
            {
                "user_id": uid,
                "question_key": "long",
                "question_text": "Anything else?",
                "answer": f"{AROUND} it was XXX-XX-6789 once, long ago, in Portland.",
            },
        ),
        (
            "profile_facts",
            {
                "id": uuid.uuid4(),
                "user_id": uid,
                "question": f"{AROUND} is it {FAKE}?",
                "answer": "Bend",
            },
        ),
        (
            "job_listings",
            {
                "id": job,
                "external_id": "x1",
                "source": "manual",
                "title": "IT Engineer",
                "company": "Acme",
                "location": "Bend, OR",
                "apply_url": "https://jobs.example/1",
                "content_hash": "h" * 64,
                "company_normalized": "acme",
                "title_normalized": "it engineer",
            },
        ),
        (
            "saved_jobs",
            {"id": uuid.uuid4(), "user_id": uid, "job_listing_id": job, "notes": note},
        ),
    ]
    async with engine.begin() as con:
        for table, values in rows:
            await con.execute(insert(T[table]).values(**values))
    await engine.dispose()
    return {"user": uid, "note": note}


def test_postgres_the_migration_changes_only_the_number(pg_db):
    """Every other character of a text stays exactly as it was: an accent,
    a long dash, a full-width mark, digits of another script, an emoji. And
    a note on a saved job is not touched at all."""
    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", PREV))
    ids = _run(_seed_text(pg_db))
    proc = _ok(_pg_alembic(pg_db, "upgrade", HEAD))
    assert FAKE not in proc.stdout + proc.stderr

    async def read():
        con = await _connect(pg_db)
        custom = {
            r["question_key"]: (r["question_text"], r["answer"])
            for r in await con.fetch("SELECT * FROM custom_answers")
        }
        fact = await con.fetchval("SELECT question FROM profile_facts")
        note = await con.fetchval("SELECT notes FROM saved_jobs")
        checks = [
            r["conname"]
            for r in await con.fetch(
                "SELECT conname FROM pg_constraint c JOIN pg_class t"
                " ON t.oid = c.conrelid WHERE t.relname = 'saved_jobs'"
                " AND conname LIKE '%no_ssn%'"
            )
        ]
        await con.close()
        return custom, fact, note, checks

    custom, fact, note, checks = _run(read())
    assert custom["words"] == (f"{AROUND} is [removed] right?", "Yes")
    assert (
        custom["long"][1] == f"{AROUND} it was [removed] once, long ago, in Portland."
    )
    assert fact == f"{AROUND} is it [removed]?"
    assert note == ids["note"] and checks == []
    m = _migration()
    assert "saved_jobs" not in m._tables()
    # The database's own fold is never used to rewrite text.
    assert not any("je_ssn_scrub" in f for f in m.FUNCTIONS)


def test_postgres_the_092_check_reads_an_emoji_as_an_emoji_now(pg_db):
    """As main wrote the 092 CHECK, an emoji right before a date was refused
    by the database though the app allows it. 093 makes that CHECK again."""
    import asyncpg

    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", PREV))
    # Stored with its escape, as the app stores it.
    value = json.dumps("\U0001f3821-15-1990")

    async def insert_one(uid, key: str, what: str) -> bool:
        con = await _connect(pg_db)
        try:
            await con.execute(
                "INSERT INTO profile_answers (id, user_id, field_key, scope, value,"
                " value_text, source, legacy_keys) VALUES ($1, $2, $3,"
                " 'everywhere', $4::json, 'x', 'you', '[]'::json)",
                uuid.uuid4(),
                uid,
                key,
                what,
            )
        except asyncpg.CheckViolationError:
            return False
        finally:
            await con.close()
        return True

    async def as_production():
        from sqlalchemy import insert
        from sqlalchemy.ext.asyncio import create_async_engine

        uid = uuid.uuid4()
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{pg_db}"
        )
        async with engine.begin() as c:
            await c.execute(
                insert(Base.metadata.tables["users"]).values(
                    id=uid, email="wren@example.com", role="user"
                )
            )
        await engine.dispose()
        con = await _connect(pg_db)
        await con.execute(
            "ALTER TABLE profile_answers DROP CONSTRAINT ck_profile_answers_no_ssn"
        )
        await con.execute(
            "ALTER TABLE profile_answers ADD CONSTRAINT ck_profile_answers_no_ssn"
            f" CHECK ({OLD_092_VALUE} !~ '{ssn_guard.PG_SSN_SHAPE}')"
        )
        await con.close()
        return uid

    uid = _run(as_production())
    assert not _run(insert_one(uid, "custom.a", value))  # production today
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))
    assert _run(insert_one(uid, "custom.b", value))

    async def all_valid() -> bool:
        con = await _connect(pg_db)
        rows = await con.fetch(
            "SELECT convalidated FROM pg_constraint WHERE conname LIKE '%_no_ssn%'"
        )
        await con.close()
        return bool(rows) and all(r["convalidated"] for r in rows)

    assert _run(all_valid())
    # ...and a number is refused as before.
    assert not _run(insert_one(uid, "custom.c", json.dumps(FAKE)))


def test_postgres_the_cleanup_finds_what_the_rule_would_change(pg_db):
    """The database's pre-filter (which rows the clean-up reads at all) never
    leaves out a row the app's own rule would change, and never picks an
    ordinary row with a date, a time or a phone number in it."""
    from app.services import ssn_scrub

    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))
    exact = ssn_scrub.maybe_sql("$1::text", out=False, as_json=False)
    out = ssn_scrub.maybe_sql("$1::text", out=True, as_json=False)
    as_json = ssn_scrub.maybe_sql("$1::text", out=True, as_json=True)
    ordinary = [
        "2026-12-24 10:15:00 read 14 postings for IT Engineer in Portland, OR",
        "at 2026-12-24T10:15:00.123456+00:00 took 1532 ms",
        "call 503-555-0199 or +1 (503) 555-0199 between 9:00 and 17:30",
        "Social media manager, last updated 12/20/2026, national accounts",
        "ZIP 97201-1234, 1250 NW 10th Ave, Suite 200",
        "id 1766600000000 run 7f3a9c2e-1b4d-4e8a-9c1d-2f3a4b5c6d7e",
        "GET https://jobs.example/search?q=IT%20Engineer&amp;page=2 took 80 ms",
        "café résumé — naïve \U0001f600\U0001f600",
    ]

    async def go():
        con = await _connect(pg_db)
        missed = []
        for t, kept, sent in CASES["scrub_both"]:
            if "\x00" in t:
                continue
            try:
                t.encode("utf-8")
            except UnicodeEncodeError:
                continue
            if kept != t and not await con.fetchval(f"SELECT {exact}", t):
                missed.append(("exact", t))
            if sent != t and not await con.fetchval(f"SELECT {out}", t):
                missed.append(("out", t))
        for value, want in CASES["deep_out"]:
            text = json.dumps(value)
            if value != want and not await con.fetchval(f"SELECT {as_json}", text):
                missed.append(("json", value))
        picked = [t for t in ordinary if await con.fetchval(f"SELECT {out}", t)]
        await con.close()
        return missed, picked

    missed, picked = _run(go())
    assert [ascii(m)[:100] for m in missed] == []
    assert picked == []


def test_postgres_the_cleanup_pages_and_a_double_is_still_skipped(pg_db):
    """On real Postgres, through the app's own session: the clean-up reads
    log rows a page at a time and changes only the ones with a number; a
    résumé read into pieces still skips its doubles when a line is cleaned."""
    from sqlalchemy import insert, select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models.resume_block import ResumeBlock
    from app.models.user import User
    from app.services import resume_blocks as rb
    from app.services import ssn_scrub

    _ok(_pg_alembic(pg_db, "stamp", BEFORE_092))
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))

    async def go():
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{pg_db}",
            connect_args={
                "prepared_statement_cache_size": 0,
                "statement_cache_size": 0,
            },
        )
        factory = async_sessionmaker(engine, expire_on_commit=False)
        T = Base.metadata.tables
        async with factory() as db:
            user = User(email="wren@example.com", role="user")
            db.add(user)
            await db.flush()
            run = uuid.uuid4()
            conn = await db.connection()
            n = ssn_scrub.PAGE * 2 + 5
            line = "2026-12-24 10:15:00 read 14 postings; call 503-555-0199. "
            # (The log rows point at a run; the checks are off for this seed.)
            await conn.exec_driver_sql("SET session_replication_role = replica")
            await conn.execute(
                insert(T["scout_run_events"]),
                [
                    {
                        "id": uuid.uuid4(),
                        "user_id": user.id,
                        "run_id": run,
                        "tool": "check_jobs",
                        "summary": f"typed {FAKE} here" if i % 10 == 0 else "read",
                        "response": {"text": line * 40},
                    }
                    for i in range(n)
                ],
            )
            lines = [("Managed Intune", "h1"), ("Managed Intune", "h1")]
            lines.append((f"File {FAKE} kept", "h2"))
            rows = [
                {
                    "id": uuid.uuid4(),
                    "user_id": user.id,
                    "kind": "bullet",
                    "tags": [],
                    "position": i,
                    "text": t,
                    "text_hash": h,
                }
                for i, (t, h) in enumerate(lines)
            ]
            await conn.exec_driver_sql("SET session_replication_role = DEFAULT")
            res = await db.execute(rb._insert_skipping_doubles(db, rows))
            await db.commit()
            pieces = sorted((await db.scalars(select(ResumeBlock.text))).all())
        changed = await ssn_scrub.scrub(factory)
        again = await ssn_scrub.scrub(factory)
        async with factory() as db:
            left = (await db.scalars(select(T["scout_run_events"].c.summary))).all()
        await engine.dispose()
        return res.rowcount, pieces, changed, again, left, n

    added, pieces, changed, again, left, n = _run(go())
    assert added == 2 and pieces == ["File [removed] kept", "Managed Intune"]
    assert changed == len(range(0, n, 10)) and again == 0
    assert len(left) == n and not any(FAKE in s for s in left)
