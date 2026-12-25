"""Spec 092: the migration that removes any saved Social Security number
and makes the database refuse a new one.

On SQLite (always) and on a REAL Postgres when a local one is up (the local
Supabase at 127.0.0.1:54322; a throwaway database, dropped afterwards).
Never any other host. Only made-up numbers.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import os
import sqlite3
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

from app.models.ssn_events import ANSWER_COLUMNS
from app.services import ssn_guard
from tests.test_migration_email_sync import _alembic, _ok

BACKEND = Path(__file__).resolve().parents[1]
PREV, HEAD = "m090a1b2c3d4", "n092a1b2c3d4"
FAKE, FAKE2 = "123-45-6789", "900-12-4471"
PHONE, ZIP4 = "503-555-0199", "97201-1234"
NBSP, EM = "\u00a0", "\u2014"
CASES = json.loads(
    (Path(__file__).parent / "data" / "ssn_cases.json").read_text(encoding="utf-8")
)


def _recording(value: str) -> bytes:
    body = {"kind": "job_catcher_recording", "frames": [{"html": f"<i>{value}</i>"}]}
    return gzip.compress(json.dumps(body).encode())


# ── SQLite ────────────────────────────────────────────────────────────────
def _old_sqlite(tmp_path) -> Path:
    db = tmp_path / "old.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE profile_answers (id TEXT PRIMARY KEY, value JSON, value_text TEXT);"
        "CREATE TABLE profile_answer_history (id TEXT PRIMARY KEY, old_value JSON,"
        " old_value_text TEXT, new_value JSON);"
        "CREATE TABLE custom_answers (question_key TEXT PRIMARY KEY, answer TEXT);"
        "CREATE TABLE taught_fields (id TEXT PRIMARY KEY, answer TEXT);"
        "CREATE TABLE profile_facts (id TEXT PRIMARY KEY, answer TEXT);"
        "CREATE TABLE page_recordings (id TEXT PRIMARY KEY, size INTEGER, data BLOB);"
    )
    j = json.dumps
    con.executemany(
        "INSERT INTO profile_answers VALUES (?, ?, ?)",
        [
            ("ssn", j(FAKE), FAKE),
            ("spaced", j("900 12 4471"), "900 12 4471"),
            ("phone", j(PHONE), PHONE),
            ("zip", j(ZIP4), ZIP4),
            ("pay", j(85000), "85,000"),
        ],
    )
    con.executemany(
        "INSERT INTO profile_answer_history VALUES (?, ?, ?, ?)",
        [
            ("h1", j(FAKE), FAKE, j("x")),
            ("h2", j("a"), "a", j(FAKE2)),
            ("h3", j(PHONE), PHONE, j("b")),
        ],
    )
    con.executemany(
        "INSERT INTO custom_answers VALUES (?, ?)",
        [
            ("identification number", FAKE),
            ("phone", PHONE),
            ("intl", "+31 612 34 5678"),
        ],
    )
    con.executemany(
        "INSERT INTO taught_fields VALUES (?, ?)", [("t1", "900.12.4471"), ("t2", ZIP4)]
    )
    con.executemany(
        "INSERT INTO profile_facts VALUES (?, ?)",
        [("f1", f"it is {FAKE}"), ("f2", "Aug 1")],
    )
    con.executemany(
        "INSERT INTO page_recordings VALUES (?, ?, ?)",
        [("r1", 1, _recording(FAKE)), ("r2", 1, _recording(PHONE))],
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def test_sqlite_scrub_only_what_matches(tmp_path):
    db = _old_sqlite(tmp_path)
    proc = _ok(_alembic(db, "upgrade", HEAD))
    assert (
        FAKE not in proc.stderr + proc.stdout and FAKE2 not in proc.stderr + proc.stdout
    )
    con = sqlite3.connect(db)
    ids = lambda sql: sorted(r[0] for r in con.execute(sql))  # noqa: E731
    assert ids("SELECT id FROM profile_answers") == ["pay", "phone", "zip"]
    assert ids("SELECT question_key FROM custom_answers") == ["intl", "phone"]
    assert ids("SELECT id FROM taught_fields") == ["t2"]
    assert ids("SELECT id FROM profile_facts") == ["f2"]
    hist = {
        r[0]: r[1:]
        for r in con.execute(
            "SELECT id, old_value, old_value_text, new_value FROM profile_answer_history"
        )
    }
    assert hist["h1"] == (None, None, json.dumps("x"))
    assert hist["h2"] == (json.dumps("a"), "a", None)
    assert hist["h3"] == (json.dumps(PHONE), PHONE, json.dumps("b"))
    pages = dict(con.execute("SELECT id, data FROM page_recordings"))
    assert FAKE not in gzip.decompress(pages["r1"]).decode()
    assert PHONE in gzip.decompress(pages["r2"]).decode()
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))  # again: nothing to do
    _ok(_alembic(db, "downgrade", PREV))  # constraints only: rows stay gone
    con = sqlite3.connect(db)
    assert con.execute("SELECT count(*) FROM profile_answers").fetchone()[0] == 3
    con.close()


def test_postgres_offline_sql_has_checks_and_no_values():
    url = "postgresql+asyncpg://u:p@offline.invalid/db"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for table in ANSWER_COLUMNS:
        assert f"ADD CONSTRAINT ck_{table}_no_ssn CHECK" in up
        assert f"VALIDATE CONSTRAINT ck_{table}_no_ssn" in up
    assert "NOT VALID" in up and "AS jsonb" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP CONSTRAINT IF EXISTS ck_profile_answers_no_ssn" in down
    assert "DELETE" not in down and "UPDATE profile" not in down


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
    assert LOCAL in url and name.startswith("ssn092_")  # never anything else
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
        timeout=180,
    )


@pytest.fixture
def pg_db():
    if not _pg_up():
        pytest.skip("no local Postgres at 127.0.0.1:54322")
    import asyncpg
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.models import Base

    name = f"ssn092_{uuid.uuid4().hex[:10]}"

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


async def _core_seed(name: str, uid) -> None:
    """Rows whose tables have defaults only the app knows: written with the
    tables themselves (never through the ORM, whose net would stop them)."""
    from sqlalchemy import insert
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.models import Base

    t = Base.metadata.tables
    engine = create_async_engine(
        f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
    )
    async with engine.begin() as c:
        await c.execute(
            insert(t["users"]).values(id=uid, email=f"{uid.hex}@example.com")
        )
        for value in (FAKE, PHONE):
            data = _recording(value)
            await c.execute(
                insert(t["page_recordings"]).values(
                    id=uuid.uuid4(), user_id=uid, size=len(data), raw_size=1, data=data
                )
            )
        await c.execute(
            insert(t["bug_reports"]).values(
                id=uuid.uuid4(),
                section="Job Catcher",
                title=f"box held {FAKE}",
                steps=[f"typed{NBSP}{FAKE2} here", "then pressed Next"],
                context={"phone": PHONE, "note": f" {FAKE}"},
            )
        )
    # A value jsonb cannot hold (a NUL escape): read as plain JSON text, so
    # it neither hides a number nor stops the scrub.
    async with engine.begin() as c:
        await c.execute(
            insert(t["bug_reports"]).values(
                id=uuid.uuid4(),
                section="Job Catcher",
                title="nul",
                steps=[f"a \x00b {FAKE}"],
                context={},
            )
        )
    await engine.dispose()


async def _seed(name: str) -> dict:
    import asyncpg

    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    uid = uuid.uuid4()
    await _core_seed(name, uid)
    ids: dict = {"user": uid, "gone": [], "kept": []}
    j = json.dumps

    async def answer(value, kind):
        aid = uuid.uuid4()
        await con.execute(
            "INSERT INTO profile_answers (id, user_id, field_key, scope, value,"
            " value_text, source, use_count, seen_count, legacy_keys, created_at,"
            " updated_at) VALUES ($1, $2, $3, 'everywhere', $4::json, $5, 'form',"
            " 0, 1, '[]'::json, now(), now())",
            aid,
            uid,
            f"custom.{aid.hex[:8]}",
            j(value),
            value if isinstance(value, str) else None,
        )
        ids[kind].append(aid)
        return aid

    for v in (
        FAKE,
        "900 12 4471",
        "900.12.4471",
        f"SSN:{NBSP}{FAKE}",
        f"{EM}{FAKE}",
        f"123{NBSP}45{NBSP}6789",
        "123\u201145\u20116789",
        "1\u200b23-45-6789",
        [f"x {FAKE2}"],
    ):
        await answer(v, "gone")
    for v in (
        PHONE,
        ZIP4,
        "12/24/2026",
        "85,000",
        "123456789",
        "+31 612 34 5678",
        "+351 912 34 5678",
        85000,
        ["a", "b"],
    ):
        await answer(v, "kept")
    # A list value has no value_text of its own.
    hist_of = ids["kept"][0]
    h = {}
    for key, old, new in (
        ("old", FAKE, "x"),
        ("new", "a", f"{NBSP}{FAKE2}"),
        ("fine", PHONE, "b"),
    ):
        h[key] = uuid.uuid4()
        await con.execute(
            "INSERT INTO profile_answer_history (id, answer_id, user_id, old_value,"
            " old_value_text, new_value, changed_by, reason, created_at) VALUES"
            " ($1, $2, $3, $4::json, $5, $6::json, 'you', 'edit', now())",
            h[key],
            hist_of,
            uid,
            j(old),
            old,
            j(new),
        )
    ids["hist"] = h
    await con.execute(
        "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
        " VALUES ($1, 'identification number', 'Identification Number', $2),"
        " ($1, 'phone', 'Phone', $3), ($1, 'intl', 'Phone', '+31 612 34 5678')",
        uid,
        FAKE,
        PHONE,
    )
    await con.close()
    return ids


async def _state(name: str) -> dict:
    import asyncpg

    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    out = {
        "answers": {r["id"] for r in await con.fetch("SELECT id FROM profile_answers")},
        "hist": {
            r["id"]: (r["old_value"], r["old_value_text"], r["new_value"])
            for r in await con.fetch("SELECT * FROM profile_answer_history")
        },
        "custom": sorted(
            r["question_key"] for r in await con.fetch("SELECT * FROM custom_answers")
        ),
        "bug": {
            "rows": [
                dict(r)
                for r in await con.fetch(
                    "SELECT title, steps, context FROM bug_reports ORDER BY title"
                )
            ]
        },
        "pages": [
            bytes(r["data"])
            for r in await con.fetch("SELECT data FROM page_recordings")
        ],
        "checks": sorted(
            r["conname"]
            for r in await con.fetch(
                "SELECT conname FROM pg_constraint WHERE conname LIKE 'ck_%_no_ssn'"
                " AND convalidated"
            )
        ),
    }
    await con.close()
    return out


async def _refused(name: str, uid, value) -> bool:
    """Does the database itself refuse this value as a saved answer?"""
    import asyncpg

    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    try:
        await con.execute(
            "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
            " VALUES ($1, $2, 'q', $3)",
            uid,
            uuid.uuid4().hex,
            value,
        )
        await con.execute(
            "INSERT INTO profile_answers (id, user_id, field_key, scope, value,"
            " source, use_count, seen_count, legacy_keys, created_at, updated_at)"
            " VALUES ($1, $2, $3, 'everywhere', $4::json, 'form', 0, 1, '[]'::json,"
            " now(), now())",
            uuid.uuid4(),
            uid,
            f"custom.{uuid.uuid4().hex[:8]}",
            json.dumps(value),
        )
    except asyncpg.CheckViolationError:
        return True
    finally:
        await con.close()
    return False


def test_postgres_scrub_and_checks(pg_db):
    _ok(_pg_alembic(pg_db, "stamp", PREV))
    ids = _run(_seed(pg_db))
    proc = _ok(_pg_alembic(pg_db, "upgrade", HEAD))
    assert FAKE not in proc.stdout + proc.stderr
    assert FAKE2 not in proc.stdout + proc.stderr
    s = _run(_state(pg_db))
    assert s["answers"] == set(ids["kept"])  # only the matching rows went
    h = ids["hist"]
    assert s["hist"][h["old"]] == (None, None, json.dumps("x"))
    assert s["hist"][h["new"]] == (json.dumps("a"), "a", None)
    assert s["hist"][h["fine"]] == (json.dumps(PHONE), PHONE, json.dumps("b"))
    assert s["custom"] == ["intl", "phone"]
    bug = json.dumps(s["bug"], default=str)
    assert FAKE not in bug and FAKE2 not in bug
    assert PHONE in bug and "then pressed Next" in bug and "[removed]" in bug
    for row in s["bug"]["rows"]:
        json.loads(row["steps"]), json.loads(row["context"])  # still JSON
    pages = [gzip.decompress(p).decode() for p in s["pages"]]
    assert not any(FAKE in p for p in pages) and any(PHONE in p for p in pages)
    assert s["checks"] == sorted(f"ck_{t}_no_ssn" for t in ANSWER_COLUMNS)

    # The database itself now agrees with the shared cases.
    for value in CASES["shape_yes"]:
        if "\t" in value or "\n" in value:
            continue  # control characters: the app's own check catches these
        assert _run(_refused(pg_db, ids["user"], value)), ascii(value)
    for value in CASES["shape_no"]:
        if value:
            assert not _run(_refused(pg_db, ids["user"], value)), ascii(value)

    _ok(_pg_alembic(pg_db, "upgrade", HEAD))  # idempotent
    _ok(_pg_alembic(pg_db, "downgrade", PREV))
    after = _run(_state(pg_db))
    assert after["checks"] == []
    assert set(ids["kept"]) <= after["answers"]  # downgrade deletes nothing
    _ok(_pg_alembic(pg_db, "upgrade", HEAD))  # and back up, over the new rows
    assert len(_run(_state(pg_db))["checks"]) == len(ANSWER_COLUMNS)


def test_postgres_scrub_at_start(pg_db):
    """The boot scrub on real Postgres: the nine-digit rule the CHECK cannot
    hold, echo text replaced in place, ordinary answers untouched."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.services import ssn_scrub

    async def go():
        import asyncpg

        ids = await _seed(pg_db)
        con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{pg_db}")
        await con.execute(
            "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
            " VALUES ($1, 'national id', 'National ID', '123456789'),"
            " ($1, 'employee id', 'Employee ID', '987654321')",
            ids["user"],
        )
        await con.execute(
            "INSERT INTO taught_fields (id, user_id, site, fingerprint, answer)"
            " VALUES ($1, $2, 'x.example', $3::json, $4), ($5, $2, 'y.example', $6::json, '612 345 678')",
            uuid.uuid4(),
            ids["user"],
            json.dumps({"label": "zip code", "id": "id_zip"}),
            ZIP4,
            uuid.uuid4(),
            json.dumps({"label": "Phone", "section": "voluntary self-identification"}),
        )
        await con.close()
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{pg_db}"
        )
        factory = async_sessionmaker(bind=engine, expire_on_commit=False)
        first = await ssn_scrub.scrub(factory)
        second = await ssn_scrub.scrub(factory)
        await engine.dispose()
        con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{pg_db}")
        taught = sorted(
            r["answer"] for r in await con.fetch("SELECT answer FROM taught_fields")
        )
        await con.close()
        return ids, first, second, await _state(pg_db), taught

    ids, first, second, s, taught = _run(go())
    assert first > 0 and second == 0
    assert s["answers"] == set(ids["kept"])
    assert s["custom"] == ["employee id", "intl", "phone"]
    assert taught == sorted([ZIP4, "612 345 678"])
    bug = json.dumps(s["bug"], default=str)
    assert FAKE not in bug and FAKE2 not in bug and PHONE in bug


# \u2500\u2500 Review fixes: values jsonb cannot hold, long text, profile fields \u2500\u2500\u2500\u2500\u2500
HALF = "\\ud83d"  # the JSON escape for half an emoji (cut by a length limit)
LONG = f"I managed a budget of {FAKE} across four teams in 2019."


async def _odd_seed(name: str, uid) -> dict:
    """Rows written as the database would hold them (JSON text and all)."""
    import asyncpg
    from sqlalchemy import insert
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.models import Base

    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    ids = {}

    async def answer(key, json_text, text=None):
        ids[key] = uuid.uuid4()
        await con.execute(
            "INSERT INTO profile_answers (id, user_id, field_key, scope, value,"
            " value_text, source, use_count, seen_count, legacy_keys, created_at,"
            " updated_at) VALUES ($1, $2, $3, 'everywhere', $4::json, $5, 'form',"
            " 0, 1, '[]'::json, now(), now())",
            ids[key],
            uid,
            f"custom.{ids[key].hex[:8]}",
            json_text,
            text,
        )

    await answer("half", f'"a{HALF}"')
    await answer("half_ssn", f'"{HALF} {FAKE}"')
    await answer("huge", "1e999999")
    await answer("long", json.dumps(LONG), LONG)
    await con.execute(
        "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
        " VALUES ($1, 'essay', 'Tell us about a project', $2)",
        uid,
        LONG,
    )
    await con.close()
    engine = create_async_engine(
        f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{name}"
    )
    async with engine.begin() as c:
        for title in ("odd half", "odd huge"):
            await c.execute(
                insert(Base.metadata.tables["bug_reports"]).values(
                    id=uuid.uuid4(), section="Job Catcher", title=title
                )
            )
        await c.execute(
            insert(Base.metadata.tables["application_profiles"]).values(
                user_id=uid,
                first_name="Wren",
                phone="123 45 6789",
                address_line1=f"Apt {FAKE}",
                city="Portland",
            )
        )
    await engine.dispose()
    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    for title, steps in (("odd half", f'["x{HALF}"]'), ("odd huge", "[1e999999]")):
        await con.execute(
            "UPDATE bug_reports SET steps = $2::json, context = $3::json"
            " WHERE title = $1",
            title,
            steps,
            f'{{"n": "{HALF} {FAKE2}"}}',
        )
    await con.close()
    return ids


async def _odd_state(name: str, uid) -> dict:
    import asyncpg

    con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{name}")
    out = {
        "answers": {
            r["id"]: (r["v"], r["value_text"])
            for r in await con.fetch(
                "SELECT id, value::text AS v, value_text FROM profile_answers"
            )
        },
        "essay": await con.fetchval(
            "SELECT answer FROM custom_answers WHERE question_key = 'essay'"
        ),
        "bugs": [
            r["c"]
            for r in await con.fetch("SELECT context::text AS c FROM bug_reports")
        ],
        "profile": dict(
            await con.fetchrow(
                "SELECT first_name, phone, address_line1, city FROM"
                " application_profiles WHERE user_id = $1",
                uid,
            )
        ),
    }
    await con.close()
    return out


def _odd_checks(ids, s):
    # Half an emoji, a number too large: kept, and never an error.
    assert ids["half"] in s["answers"] and ids["huge"] in s["answers"]
    # A number beside half an emoji is still found.
    assert ids["half_ssn"] not in s["answers"]
    # Long text that only mentions one: kept, the number alone replaced.
    want = LONG.replace(FAKE, "[removed]")
    assert s["answers"][ids["long"]] == (json.dumps(want), want)
    assert s["essay"] == want
    assert not any(FAKE2 in b for b in s["bugs"])
    # A profile field goes blank, never "[removed]".
    assert s["profile"] == {
        "first_name": "Wren",
        "phone": None,
        "address_line1": None,
        "city": "Portland",
    }


def test_postgres_values_jsonb_cannot_hold_never_stop_it(pg_db):
    """One stored row with half an emoji must not fail the migration (the
    deploy), a later write, or the scrub at start."""
    import asyncpg

    _ok(_pg_alembic(pg_db, "stamp", PREV))
    base = _run(_seed(pg_db))
    ids = _run(_odd_seed(pg_db, base["user"]))
    proc = _ok(_pg_alembic(pg_db, "upgrade", HEAD))
    assert FAKE not in proc.stdout + proc.stderr
    s = _run(_odd_state(pg_db, base["user"]))
    _odd_checks(ids, s)
    assert len(_run(_state(pg_db))["checks"]) == len(ANSWER_COLUMNS)

    async def later_writes():
        con = await asyncpg.connect(f"postgresql://postgres:postgres@{LOCAL}/{pg_db}")
        try:
            # With the CHECK in place: such a value is still saved, and a
            # row that holds one can still be changed. Never an error.
            await con.execute(
                "UPDATE profile_answers SET use_count = use_count + 1 WHERE id = $1",
                ids["half"],
            )
            for text in (f'"b{HALF}"', "1e999999", f'["c{HALF}", "d"]'):
                await con.execute(
                    "INSERT INTO profile_answers (id, user_id, field_key, scope,"
                    " value, source, use_count, seen_count, legacy_keys,"
                    " created_at, updated_at) VALUES ($1, $2, $3, 'everywhere',"
                    " $4::json, 'form', 0, 1, '[]'::json, now(), now())",
                    uuid.uuid4(),
                    base["user"],
                    f"custom.{uuid.uuid4().hex[:8]}",
                    text,
                )
            # ...and a number beside one is still refused by the database.
            with pytest.raises(asyncpg.CheckViolationError):
                await con.execute(
                    "INSERT INTO profile_answers (id, user_id, field_key, scope,"
                    " value, source, use_count, seen_count, legacy_keys,"
                    " created_at, updated_at) VALUES ($1, $2, 'custom.zz',"
                    " 'everywhere', $3::json, 'form', 0, 1, '[]'::json, now(), now())",
                    uuid.uuid4(),
                    base["user"],
                    f'"{HALF} {FAKE}"',
                )
        finally:
            await con.close()

    _run(later_writes())
    # Full-width digits are refused by the database too.
    wide = "".join(chr(0xFF10 + int(c)) if c.isdigit() else c for c in FAKE)
    assert _run(_refused(pg_db, base["user"], wide))


def test_postgres_scrub_at_start_with_odd_rows(pg_db):
    """The boot scrub: the same rows, no migration first. Nothing raises,
    every part is kept by itself, and a second run finds nothing."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.services import ssn_scrub

    async def go():
        base = await _seed(pg_db)
        ids = await _odd_seed(pg_db, base["user"])
        engine = create_async_engine(
            f"postgresql+asyncpg://postgres:postgres@{LOCAL}/{pg_db}"
        )
        factory = async_sessionmaker(bind=engine, expire_on_commit=False)
        first = await ssn_scrub.scrub(factory)
        second = await ssn_scrub.scrub(factory)
        await engine.dispose()
        return base, ids, first, second, await _odd_state(pg_db, base["user"])

    base, ids, first, second, s = _run(go())
    assert first > 0 and second == 0
    _odd_checks(ids, s)


def test_the_slow_part_runs_before_any_table_is_locked():
    src = (BACKEND / "alembic" / "versions" / "n092a1b2c3d4_no_ssn_saved.py").read_text(
        encoding="utf-8"
    )
    up = src[src.index("def upgrade()") :]
    assert up.index("_scrub_recordings(bind)") < up.index("_add_checks(bind)")


def test_the_migration_uses_the_apps_own_rule():
    src = (BACKEND / "alembic" / "versions" / "n092a1b2c3d4_no_ssn_saved.py").read_text(
        encoding="utf-8"
    )
    assert "PG_SSN_SHAPE" in src and "ANSWER_COLUMNS" in src
    # 093 widened the app's rule; the pattern 092's CHECKs were made with is
    # kept word for word, so this migration never changes meaning.
    assert ssn_guard.PG_SSN_SHAPE.startswith(r"(?<![0-9])(?<![0-9][-.])(?<![+])")
    assert "ECHO_COLUMNS_092" in src
