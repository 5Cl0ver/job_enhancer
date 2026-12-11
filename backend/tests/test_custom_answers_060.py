"""Spec 060 (PR A): kept answers remember the choices they were chosen from.

The answer memory (``custom_answers``) gains options / widget / host /
seen_count; Job Catcher gets the options (and whose answer it is) in the
autofill bundle; the user's own personal answers never reach an AI. The
migration runs on a SQLite temp file and renders offline for Postgres —
never a real database. Invented person only.
"""

import sqlite3

import pytest
from httpx import AsyncClient

from app.models.custom_answer import CustomAnswer
from app.services import master_profile
from app.services.personal_answers import is_personal_key, without_personal
from tests.test_migration_email_sync import _alembic, _ok

URL = "/v1/users/me/custom-answers"
VETERAN_LIST = [
    "I identify as one or more of the classifications of protected veteran",
    "I am not a protected veteran",
    "I do not wish to self-identify",
]
VETERAN = {
    "question_key": "@sensitive_veteran",
    "question_text": "Veteran status",
    "answer": "I am not a protected veteran",
    "options": VETERAN_LIST,
    "widget": "select",
    "host": "careers.quillmont.example",
}


def _by_key(rows: list[dict]) -> dict[str, dict]:
    return {r["question_key"]: r for r in rows}


@pytest.mark.asyncio
async def test_answer_is_kept_with_its_choices(client: AsyncClient):
    r = await client.put(URL, json={"answers": [VETERAN]})
    assert r.status_code == 200
    row = _by_key(r.json())["@sensitive_veteran"]
    assert row["options"] == VETERAN_LIST
    assert row["widget"] == "select"
    assert row["host"] == "careers.quillmont.example"
    assert row["seen_count"] == 1
    assert row["source"] is None  # the user's own
    # An answer without choices (typed) keeps none.
    r = await client.put(
        URL,
        json={
            "answers": [
                {
                    "question_key": "years of rust",
                    "question_text": "Years of Rust?",
                    "answer": "4",
                }
            ]
        },
    )
    typed = _by_key(r.json())["years of rust"]
    assert typed["options"] is None and typed["widget"] is None
    assert typed["seen_count"] == 1


@pytest.mark.asyncio
async def test_same_answer_again_is_counted_a_new_answer_starts_over(
    client: AsyncClient,
):
    await client.put(URL, json={"answers": [VETERAN]})
    # The same question, the same answer (case and spacing aside), another site.
    again = {
        **VETERAN,
        "answer": "i am not a  protected veteran",
        "host": "jobs.harborlane.example",
    }
    row = _by_key((await client.put(URL, json={"answers": [again]})).json())[
        "@sensitive_veteran"
    ]
    assert row["seen_count"] == 2
    assert row["host"] == "jobs.harborlane.example"
    # Another answer: counted from 1, with the list it was chosen from now.
    other = {
        **VETERAN,
        "answer": "I do not wish to self-identify",
        "options": ["Veteran", "Not a veteran", "I do not wish to self-identify"],
    }
    row = _by_key((await client.put(URL, json={"answers": [other]})).json())[
        "@sensitive_veteran"
    ]
    assert row["seen_count"] == 1
    assert row["options"][0] == "Veteran"


@pytest.mark.asyncio
async def test_edit_in_the_app_keeps_the_choices_only_while_it_is_one_of_them(
    client: AsyncClient,
):
    await client.put(URL, json={"answers": [VETERAN]})
    edit = {k: VETERAN[k] for k in ("question_key", "question_text")}
    # Changed to another of its choices: the list stays.
    r = await client.put(
        URL, json={"answers": [{**edit, "answer": "I do not wish to self-identify"}]}
    )
    assert _by_key(r.json())["@sensitive_veteran"]["options"] == VETERAN_LIST
    # Changed to words that are none of them: the list is no longer its own.
    r = await client.put(URL, json={"answers": [{**edit, "answer": "Not a veteran"}]})
    row = _by_key(r.json())["@sensitive_veteran"]
    assert row["options"] is None
    assert row["widget"] == "select"  # still the kind of box it was


@pytest.mark.asyncio
async def test_left_as_filled_is_seen_again_and_never_changes_whose_it_is(
    client: AsyncClient, db_session, test_user
):
    db_session.add(
        CustomAnswer(
            user_id=test_user.id,
            question_key="which shift do you prefer",
            question_text="Which shift do you prefer?",
            answer="Morning",
            source="claude",
        )
    )
    await db_session.commit()
    before = _by_key((await client.get(URL)).json())["which shift do you prefer"]
    confirm = {
        "question_key": "which shift do you prefer",
        "question_text": "Which shift do you prefer?",
        "answer": "Morning (6am-2pm)",  # the other site's wording: never stored
        "options": ["Morning (6am-2pm)", "Evening (2pm-10pm)"],
        "confirmed": True,
    }
    r = await client.put(URL, json={"answers": [confirm]})
    assert r.status_code == 200
    row = _by_key(r.json())["which shift do you prefer"]
    assert row["seen_count"] == 2
    assert row["source"] == "claude"  # still Claude's, never made the user's
    assert row["answer"] == "Morning"
    assert row["options"] is None
    assert row["updated_at"] == before["updated_at"]  # not an edit
    # A confirmation of an answer that isn't kept creates nothing.
    r = await client.put(
        URL, json={"answers": [{**confirm, "question_key": "never kept"}]}
    )
    assert "never kept" not in _by_key(r.json())


@pytest.mark.asyncio
async def test_choices_are_bounded(client: AsyncClient):
    many = [f"Choice {i}" for i in range(60)] + ["", "  ", "Choice 1"]
    long = {**VETERAN, "options": ["x" * 300, *many]}
    row = _by_key((await client.put(URL, json={"answers": [long]})).json())[
        "@sensitive_veteran"
    ]
    assert len(row["options"]) == 40
    assert row["options"][0] == "x" * 120
    # Not a list, a wall of choices, or an over-long host / widget: refused.
    for bad in (
        {"options": "Yes"},
        {"options": ["a"] * 401},
        {"host": "h" * 256},
        {"widget": "w" * 21},
    ):
        r = await client.put(URL, json={"answers": [{**VETERAN, **bad}]})
        assert r.status_code == 422, bad


@pytest.mark.asyncio
async def test_bundle_carries_choices_and_whose_answer_it_is(
    client: AsyncClient, db_session, test_user
):
    await client.put(URL, json={"answers": [VETERAN]})
    db_session.add(
        CustomAnswer(
            user_id=test_user.id,
            question_key="which shift do you prefer",
            question_text="Which shift do you prefer?",
            answer="Morning",
            source="claude",
        )
    )
    await db_session.commit()
    answers = _by_key((await client.get("/v1/autofill/bundle")).json()["answers"])
    # When each last changed (071 C-2): said with every answer.
    for a in answers.values():
        assert a.pop("updated_at")
    assert answers["@sensitive_veteran"] == {
        "question_key": "@sensitive_veteran",
        "question_text": "Veteran status",
        "answer": "I am not a protected veteran",
        "options": VETERAN_LIST,
    }
    assert answers["which shift do you prefer"] == {
        "question_key": "which shift do you prefer",
        "question_text": "Which shift do you prefer?",
        "answer": "Morning",
        "source": "claude",
    }


@pytest.mark.asyncio
async def test_personal_answers_never_reach_claude_or_an_ai(
    client: AsyncClient, db_session, test_user
):
    medical = {
        "question_key": "@own:do you have any medical conditions",
        "question_text": "Do you have any medical conditions?",
        "answer": "No",
    }
    shift = {
        "question_key": "which shift do you prefer",
        "question_text": "Which shift do you prefer?",
        "answer": "Morning",
    }
    await client.put(URL, json={"answers": [VETERAN, medical, shift]})
    text = await master_profile.profile_text(db_session, test_user)
    assert "Which shift do you prefer?" in text
    assert "Veteran status" not in text
    assert "protected veteran" not in text
    assert "medical conditions" not in text
    # The user's own page still lists all three.
    assert len((await client.get(URL)).json()) == 3

    assert is_personal_key("@sensitive_veteran") and is_personal_key("@own:x")
    # A legal answer kept for a kind of box is personal too.
    legal = [
        {
            "question_key": key,
            "question_text": f"Legal question {i} for Claude never to see",
            "answer": "No",
        }
        for i, key in enumerate(("@requires_sponsorship", "@authorized_to_work"))
    ]
    await client.put(URL, json={"answers": legal})
    assert "for Claude never to see" not in await master_profile.profile_text(
        db_session, test_user
    )
    for key in ("@requires_sponsorship", "@authorized_to_work"):
        assert is_personal_key(key)
    for key in (
        "@how_heard",
        "@m:lift_weight#50lb",
        "@authorized_to_work_elsewhere",
        "veteran status",
        "",
        None,
    ):
        assert not is_personal_key(key)
    rows = [type("A", (), {"question_key": k})() for k in ("@own:x", "shift")]
    assert [a.question_key for a in without_personal(rows)] == ["shift"]


# ---- The migration ---------------------------------------------------------

PREV, HEAD = "e058c3d4e5f6", "f060a1b2c3d4"
USER = "a" * 32


def test_migration_round_trip(tmp_path):
    db = tmp_path / "answers.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE custom_answers (user_id CHAR(32) NOT NULL,"
        " question_key VARCHAR(255) NOT NULL, question_text VARCHAR(500) NOT NULL,"
        " answer TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,"
        " use_count INTEGER DEFAULT 0 NOT NULL, last_used_at DATETIME,"
        " source VARCHAR(20), PRIMARY KEY (user_id, question_key));"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        f"INSERT INTO users VALUES ('{USER}');"
        "INSERT INTO custom_answers (user_id, question_key, question_text, answer)"
        f" VALUES ('{USER}', 'years of rust', 'Years of Rust?', '4');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    # The answer kept before is untouched: no choices, seen once.
    assert con.execute(
        "SELECT answer, options, widget, host, seen_count FROM custom_answers"
    ).fetchone() == ("4", None, None, None, 1)
    con.execute(
        "INSERT INTO custom_answers (user_id, question_key, question_text, answer,"
        f" options, widget, host) VALUES ('{USER}', '@sensitive_veteran',"
        " 'Veteran status', 'No', '[\"Yes\", \"No\"]', 'radio', 'jobs.example')"
    )
    con.commit()
    assert con.execute(
        "SELECT seen_count FROM custom_answers WHERE question_key = '@sensitive_veteran'"
    ).fetchone() == (1,)
    con.close()
    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(custom_answers)")}
    assert not cols & {"options", "widget", "host", "seen_count"}
    assert con.execute("SELECT COUNT(*) FROM custom_answers").fetchone() == (2,)
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ALTER TABLE custom_answers ADD COLUMN options JSON" in up
    assert "ADD COLUMN widget VARCHAR(20)" in up
    assert "ADD COLUMN host VARCHAR(255)" in up
    assert "ADD COLUMN seen_count INTEGER DEFAULT '1' NOT NULL" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    for col in ("options", "widget", "host", "seen_count"):
        assert f"ALTER TABLE custom_answers DROP COLUMN {col}" in down
