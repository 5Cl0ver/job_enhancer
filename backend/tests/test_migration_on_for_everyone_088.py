"""Migration l088a1b2c3d4 (spec 088, every Job Catcher switch on for
everyone): a SQLite temp file at the older shape and offline Postgres SQL,
never a real database (see tests/test_migration_email_sync.py).

Data only: the existing switch rows turn on, every other part of them and
every other row stays as it was, and the downgrade puts back exactly what
each row said before."""

import json
import re
import sqlite3

from tests.test_migration_email_sync import _alembic, _ok

PREV, HEAD = "k087f6a1b2c3", "l088a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"

BEFORE = {
    "profile_store": {"mode": "off"},
    "profile_matcher": {"mode": "shadow", "pilot_users": ["u-owner"], "ai": "off"},
    "work_experience": {"mode": "pilot", "pilot_users": ["u-owner"]},
    "answer_once": {"mode": "pilot", "pilot_users": [], "ai": "on"},
    "answer_anywhere": {"mode": "on", "pilot_users": []},
    "fill_map": {"mode": "pilot", "pilot_users": ["u-owner", "u-alex"], "ai": "on"},
    "essay_drafts": {"mode": "off", "pilot_users": [], "ai": "off"},
    "review_sources": {"pilot_users": []},
    "fill_know_how": {"enabled": False, "blocked": ["workday:text:-"]},
    "fill_rules": {"enabled": True, "disabled_ids": ["r1"], "blocked_votes": []},
    # Not a switch: never touched.
    "allowances": {"ai_read": 7, "mode": "pilot", "enabled": False},
    "profile_matcher_breaker": {"until": "2026-12-18T00:00:00Z", "why": "key"},
}


def _old_db(tmp_path):
    db = tmp_path / "on088.db"
    con = sqlite3.connect(db)
    con.execute(
        "CREATE TABLE app_settings (key VARCHAR(64) PRIMARY KEY, value JSON NOT NULL,"
        " updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    )
    con.executemany(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)",
        [(k, json.dumps(v)) for k, v in BEFORE.items()],
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def _rows(db) -> dict:
    con = sqlite3.connect(db)
    out = {
        k: json.loads(v) for k, v in con.execute("SELECT key, value FROM app_settings")
    }
    con.close()
    return out


def _plain(v: dict) -> dict:
    return {k: x for k, x in v.items() if k != "_before_088"}


def test_upgrade_turns_every_switch_on_and_nothing_else(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    after = _rows(db)

    for key in (
        "profile_store",
        "profile_matcher",
        "work_experience",
        "answer_once",
        "answer_anywhere",
        "fill_map",
        "essay_drafts",
        "review_sources",
    ):
        assert after[key]["mode"] == "on", key
        # The rest of the row is as it was: pilot users and the AI part.
        rest = {k: v for k, v in BEFORE[key].items() if k != "mode"}
        assert {k: v for k, v in _plain(after[key]).items() if k != "mode"} == rest
    assert after["fill_know_how"]["enabled"] is True
    assert after["fill_know_how"]["blocked"] == ["workday:text:-"]
    assert _plain(after["fill_rules"]) == BEFORE["fill_rules"]  # already on
    assert "_before_088" not in after["fill_rules"]
    assert "_before_088" not in after["answer_anywhere"]  # already on
    # Not switches: never touched.
    assert after["allowances"] == BEFORE["allowances"]
    assert after["profile_matcher_breaker"] == BEFORE["profile_matcher_breaker"]


def test_downgrade_puts_back_exactly_what_was_there(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    _ok(_alembic(db, "downgrade", PREV))
    assert _rows(db) == BEFORE


def test_downgrade_keeps_a_row_admin_saved_since(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    # Admin saves answer once as a pilot again: the code writes a clean row.
    saved = {"mode": "pilot", "pilot_users": ["u-alex"], "ai": "on"}
    con.execute(
        "UPDATE app_settings SET value = ? WHERE key = 'answer_once'",
        (json.dumps(saved),),
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "downgrade", PREV))
    assert _rows(db)["answer_once"] == saved


def test_upgrade_with_no_switch_rows_adds_none(tmp_path):
    db = tmp_path / "empty088.db"
    con = sqlite3.connect(db)
    con.execute(
        "CREATE TABLE app_settings (key VARCHAR(64) PRIMARY KEY, value JSON NOT NULL,"
        " updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    _ok(_alembic(db, "upgrade", HEAD))
    assert _rows(db) == {}  # a missing row already reads as on in the code


def test_postgres_offline_sql_only_updates_switch_rows():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    for sql in (up, down):
        lines = [ln for ln in sql.splitlines() if not ln.startswith("--")]
        stmts = [s.strip() for s in " ".join(lines).split(";") if s.strip()]
        changes = [
            s
            for s in stmts
            if not s.startswith("UPDATE alembic_version")
            and s not in ("BEGIN", "COMMIT")
        ]
        assert len(changes) == 2, changes
        for s in changes:
            assert s.startswith("UPDATE app_settings SET value"), s
            assert re.search(r"WHERE key IN \('[a-z_]+'(, '[a-z_]+')*\)", s), s
            assert not re.search(r"\b(DROP|DELETE|TRUNCATE|INSERT|ALTER)\b", s), s
    assert "'profile_store', 'profile_matcher'" in up
    assert "'fill_know_how', 'fill_rules'" in up
    assert "'allowances'" not in up + down


def test_one_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    script = ScriptDirectory.from_config(Config("alembic.ini"))
    # Exactly one head; a later migration (090's m090a1b2c3d4) sits on top.
    assert len(script.get_heads()) == 1
    assert HEAD in {r.revision for r in script.walk_revisions()}
