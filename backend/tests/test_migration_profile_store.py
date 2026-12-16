"""Migration g083a1b2c3d4 (career profile store, spec 083): a SQLite temp file
at the older shape (only the tables it points at) and offline Postgres SQL —
never a real database (see tests/test_migration_email_sync.py)."""

import sqlite3
import uuid

from tests.test_migration_email_sync import _alembic, _cols, _ok

PREV, HEAD = "f082a1b2c3d4", "g083a1b2c3d4"
URL = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
TABLES = (
    "profile_custom_fields",
    "profile_answers",
    "profile_answer_history",
    "profile_wordings",
    "profile_import_runs",
)


def _old_db(tmp_path):
    db = tmp_path / "profile_store.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(255));"
        "CREATE TABLE saved_jobs (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE taught_fields (id CHAR(32) PRIMARY KEY, user_id CHAR(32),"
        " site VARCHAR(255), answer TEXT);"
        "INSERT INTO taught_fields VALUES ('t1', 'u1', 'example.com', 'kept');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "stamp", PREV))
    return db


def _rejects(con, sql, row):
    try:
        con.execute(sql, row)
    except sqlite3.IntegrityError:
        con.rollback()
        return True
    return False


def test_upgrade_then_downgrade(tmp_path):
    db = _old_db(tmp_path)
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    for t in TABLES:
        assert _cols(con, t), t
    assert _cols(con, "profile_answers") >= {
        "user_id",
        "field_key",
        "scope",
        "saved_job_id",
        "company_key",
        "value",
        "value_text",
        "source",
        "source_detail",
        "confidence",
        "confirmed_at",
        "needs_look",
        "options",
        "widget",
        "use_count",
        "seen_count",
        "last_used_at",
        "forgotten_at",
        "legacy_keys",
        "created_at",
        "updated_at",
    }
    assert _cols(con, "profile_wordings") >= {
        "user_id",
        "cleaned",
        "original",
        "field_key",
        "lang",
        "linked_by",
        "from_form",
        "sites_seen",
        "times_seen",
        "people",
    }
    assert "profile_store_since" in _cols(con, "users")
    assert "field_key" in _cols(con, "taught_fields")
    # The old row is untouched.
    assert con.execute("SELECT answer FROM taught_fields").fetchone() == ("kept",)

    user = uuid.uuid4().hex
    con.execute("INSERT INTO users (id, email) VALUES (?, 'a@b.c')", [user])

    # One everywhere answer per user and field.
    ans = (
        "INSERT INTO profile_answers (id, user_id, field_key, scope, company_key,"
        " source) VALUES (?, ?, ?, ?, ?, 'you')"
    )
    con.execute(ans, [uuid.uuid4().hex, user, "contact.email", "everywhere", None])
    assert _rejects(
        con, ans, [uuid.uuid4().hex, user, "contact.email", "everywhere", None]
    )
    # One job answer per user, field and company; another company is fine.
    con.execute(ans, [uuid.uuid4().hex, user, "app.why_company", "job", "acme"])
    con.execute(ans, [uuid.uuid4().hex, user, "app.why_company", "job", "globex"])
    assert _rejects(
        con, ans, [uuid.uuid4().hex, user, "app.why_company", "job", "acme"]
    )
    # A job answer needs its company; scope is one of two.
    assert _rejects(con, ans, [uuid.uuid4().hex, user, "app.referred_by", "job", None])
    assert _rejects(con, ans, [uuid.uuid4().hex, user, "pay.expected", "site", None])
    con.commit()

    # One field per wording per user; one shared row per wording.
    word = (
        "INSERT INTO profile_wordings (id, user_id, cleaned, original, field_key,"
        " linked_by) VALUES (?, ?, 'age', 'Age', 'age.years', 'you')"
    )
    con.execute(word, [uuid.uuid4().hex, user])
    assert _rejects(con, word, [uuid.uuid4().hex, user])
    con.execute(word, [uuid.uuid4().hex, None])
    assert _rejects(con, word, [uuid.uuid4().hex, None])
    con.commit()

    # One custom key per user.
    cf = (
        "INSERT INTO profile_custom_fields (id, user_id, key, label, type, reuse,"
        " created_from) VALUES (?, ?, 'custom.abcdefgh', 'Q', 'text', 'everywhere',"
        " 'form')"
    )
    con.execute(cf, [uuid.uuid4().hex, user])
    assert _rejects(con, cf, [uuid.uuid4().hex, user])
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert not tables & set(TABLES)
    assert "profile_store_since" not in _cols(con, "users")
    assert "field_key" not in _cols(con, "taught_fields")
    assert con.execute("SELECT answer FROM taught_fields").fetchone() == ("kept",)
    con.close()


def test_postgres_offline_sql():
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=URL)).stdout
    for t in TABLES:
        assert f"CREATE TABLE {t}" in up
        assert f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY" in up
    assert "ON DELETE CASCADE" in up
    assert "ON DELETE SET NULL" in up
    assert "ADD COLUMN profile_store_since" in up
    assert "ADD COLUMN field_key" in up
    assert "WHERE scope = 'everywhere'" in up
    assert "WHERE user_id IS NULL" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=URL)).stdout
    for t in TABLES:
        assert f"DROP TABLE {t}" in down
    assert "DROP COLUMN profile_store_since" in down
