"""Fill records, install version history and the minimum fill version
(spec 060 C, "Truth"). Invented sites throughout; never a real value."""

import json
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.mcp_server as mcp_mod
from app.config import settings
from app.models.extension import ExtensionInstallVersion
from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.user import User
from app.services import releases
from app.services.users import create_user
from tests.test_mcp_server import _connected_user
from tests.test_migration_email_sync import _alembic, _ok

URL = "/v1/extension/fill-records"


def _box(outcome="verified", **over) -> dict:
    return {
        "meaning": "phone",
        "widget": "text",
        "source": "profile",
        "outcome": outcome,
        "reason_code": None,
    } | over


def _record(**over) -> dict:
    return {
        "install_id": "install-abc123",
        "client_record_id": "rec-" + uuid.uuid4().hex,
        "version": "0.65.0",
        "job_confidence": "none",
        "system": "workday",
        "host": "acme.wd5.myworkdayjobs.example",
        "step_index": 1,
        "step_kind": "contact",
        "trigger": "press",
        "duration_ms": 2400,
        "boxes_seen": 9,
        "boxes": [
            _box(),
            _box(meaning="first_name"),
            _box("did_not_stick", meaning="city", reason_code="site_changed"),
            _box("invalid", meaning="postal_code", reason_code="site_error"),
            _box("left_no_answer", meaning="custom", source="none", widget="select"),
            _box("left_risky", meaning="veteran", source="none", widget="radio"),
            _box("left_unsure", meaning="email", source="none"),
            _box("changed_by_user", meaning="how_heard", source="learned"),
        ],
    } | over


@pytest.mark.asyncio
async def test_a_record_is_kept_with_its_counts(
    client: AsyncClient, db_session: AsyncSession
):
    r = await client.post(URL, json=_record())
    assert r.status_code == 201, r.text
    row = await db_session.scalar(select(FillRecord))
    assert str(row.id) == r.json()["id"]
    assert (row.system, row.step_index, row.step_kind) == ("workday", 1, "contact")
    assert (row.version, row.trigger) == ("0.65.0", "press")
    assert row.boxes_seen == 9
    # Job Catcher wrote 5 (2 verified, 1 didn't stick, 1 invalid, 1 changed).
    assert row.answer_known == 5
    assert (row.verified, row.did_not_stick, row.invalid) == (2, 1, 1)
    assert (row.left_for_user, row.left_unsure, row.changed_by_user) == (2, 1, 1)
    boxes = (await db_session.scalars(select(FillBoxOutcome))).all()
    assert len(boxes) == 8
    assert {b.meaning for b in boxes} >= {"phone", "custom", "veteran"}


@pytest.mark.asyncio
async def test_which_rung_wrote_a_box_is_kept_as_a_fixed_word(
    client: AsyncClient, db_session: AsyncSession
):
    """071 A: the write ladder's rung (set / typed / repicked), or none."""
    body = _record(
        boxes=[
            _box(method="set"),
            _box(meaning="first_name", method="typed"),
            _box(meaning="state", widget="combobox", method="repicked"),
            _box("did_not_stick", meaning="city", method=None),
            _box(meaning="last_name"),  # a Job Catcher before 0.68.0 says none
        ]
    )
    r = await client.post(URL, json=body)
    assert r.status_code == 201, r.text
    boxes = (
        await db_session.scalars(
            select(FillBoxOutcome).order_by(FillBoxOutcome.position)
        )
    ).all()
    assert [b.method for b in boxes] == ["set", "typed", "repicked", None, None]


@pytest.mark.asyncio
async def test_chromes_own_keys_are_kept_as_trusted(
    client: AsyncClient, db_session: AsyncSession
):
    """071 B: rung 3 (Chrome's own keys and clicks) is the word "trusted";
    the column is a plain string, so no migration is needed."""
    body = _record(
        boxes=[
            _box(meaning="custom", widget="date", method="trusted"),
            _box(meaning="degree", widget="combobox", method="trusted"),
            _box(method="set"),
        ]
    )
    r = await client.post(URL, json=body)
    assert r.status_code == 201, r.text
    boxes = (
        await db_session.scalars(
            select(FillBoxOutcome).order_by(FillBoxOutcome.position)
        )
    ).all()
    assert [b.method for b in boxes] == ["trusted", "trusted", "set"]


@pytest.mark.asyncio
async def test_the_widget_driver_is_kept_as_a_short_id(
    client: AsyncClient, db_session: AsyncSession
):
    """072 D2: which widget driver a list is, or none (a text box, an older
    Job Catcher)."""
    body = _record(
        boxes=[
            _box(meaning="country", widget="combobox", driver="react_select"),
            _box(meaning="state", widget="combobox", driver="workday_list"),
            _box(meaning="phone"),
        ]
    )
    r = await client.post(URL, json=body)
    assert r.status_code == 201, r.text
    boxes = (
        await db_session.scalars(
            select(FillBoxOutcome).order_by(FillBoxOutcome.position)
        )
    ).all()
    assert [b.driver for b in boxes] == ["react_select", "workday_list", None]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad", ["Select...", "Oregon", "react-select", "React_select", "a" * 25, ""]
)
async def test_a_driver_that_isnt_a_short_id_is_refused(
    client: AsyncClient, db_session: AsyncSession, bad
):
    r = await client.post(URL, json=_record(boxes=[_box(driver=bad)]))
    assert r.status_code == 422, r.text
    assert (await db_session.scalars(select(FillRecord))).all() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["Marisol", "TYPED", "debugger", "Trusted", ""])
async def test_a_rung_that_isnt_one_of_the_words_is_refused(
    client: AsyncClient, db_session: AsyncSession, bad
):
    r = await client.post(URL, json=_record(boxes=[_box(method=bad)]))
    assert r.status_code == 422, r.text
    assert (await db_session.scalars(select(FillRecord))).all() == []


@pytest.mark.asyncio
async def test_the_same_record_sent_twice_is_kept_once(
    client: AsyncClient, db_session: AsyncSession
):
    body = _record()
    first = await client.post(URL, json=body)
    again = await client.post(URL, json=body)
    assert first.status_code == 201
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert len((await db_session.scalars(select(FillRecord))).all()) == 1
    assert len((await db_session.scalars(select(FillBoxOutcome))).all()) == 8


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "smuggled",
    [
        {"value": "503-555-0142"},
        {"label": "Phone number"},
        {"question": "What is your phone number?"},
        {"options": ["Yes", "No"]},
        {"answer": "Yes"},
    ],
)
async def test_a_value_or_label_on_a_box_is_refused(
    client: AsyncClient, db_session: AsyncSession, smuggled
):
    """SECURITY: a fill record has nowhere for a value to travel."""
    body = _record(boxes=[_box() | smuggled])
    r = await client.post(URL, json=body)
    assert r.status_code == 422, r.text
    assert (await db_session.scalars(select(FillRecord))).all() == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "smuggled",
    [
        {"value": "Jordan"},
        {"label": "First name"},
        {"url": "https://acme.example/apply?email=someone@example.com"},
        {"step_name": "My Information"},
    ],
)
async def test_an_extra_field_on_the_record_is_refused(client: AsyncClient, smuggled):
    r = await client.post(URL, json=_record() | smuggled)
    assert r.status_code == 422, r.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad",
    [
        {"meaning": "What is your phone number?"},  # a question
        {"meaning": "Phone"},  # a label's casing
        {"meaning": "503-555-0142"},  # a value
        {"meaning": "a" * 41},
        {"reason_code": "The site said: bad zip 97201"},
        {"widget": "fancy"},
        {"source": "guess"},
        {"outcome": "filled"},
    ],
)
async def test_free_text_in_a_box_id_is_refused(client: AsyncClient, bad):
    r = await client.post(URL, json=_record(boxes=[_box() | bad]))
    assert r.status_code == 422, r.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad",
    [
        {"host": "acme.example/apply?name=jordan"},  # a path and a query
        {"host": "https://acme.example"},
        {"host": "Acme Example"},
        {"system": "Workday (Acme)"},
        {"step_kind": "My Information"},
        {"trigger": "magic"},
        {"version": "1;drop"},
        {"step_index": -1},
        {"client_record_id": "short"},
    ],
)
async def test_free_text_on_the_record_is_refused(client: AsyncClient, bad):
    r = await client.post(URL, json=_record() | bad)
    assert r.status_code == 422, r.text


@pytest.mark.asyncio
async def test_a_box_with_the_new_paths_field_and_layer_is_kept(
    client: AsyncClient, db_session: AsyncSession
):
    """084 T026 / T034 (contracts section 8): Job Catcher's new path says
    which catalog field (or the word "custom") and which match layer filled
    a box. Both are kept; a legacy-path box has neither."""
    body = _record(
        boxes=[
            _box(
                meaning="email",
                field_key="contact.email",
                match_layer="catalog_example",
            ),
            _box(meaning="custom", field_key="custom", match_layer="legacy"),
            _box(meaning="how_heard", field_key="app.how_heard", match_layer="chosen"),
            _box(meaning="phone"),
        ]
    )
    r = await client.post(URL, json=body)
    assert r.status_code == 201, r.text
    boxes = (
        await db_session.scalars(
            select(FillBoxOutcome).order_by(FillBoxOutcome.position)
        )
    ).all()
    assert [(b.field_key, b.match_layer) for b in boxes] == [
        ("contact.email", "catalog_example"),
        ("custom", "legacy"),
        ("app.how_heard", "chosen"),
        (None, None),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "odd",
    [
        # Shaped like a key, but no catalog field and not the word "custom".
        {"field_key": "contact.shoe_size"},
        {"field_key": "custom.ab12cd34"},
        # Shaped like a layer, but not one of the list.
        {"match_layer": "guess"},
        {"match_layer": "user_wordings"},
    ],
)
async def test_an_unknown_field_or_layer_is_kept_as_null(
    client: AsyncClient, db_session: AsyncSession, odd
):
    """contracts section 8: anything but a catalog key or "custom", or a
    layer of the list, is stored as null; the record itself is kept."""
    good = {"field_key": "contact.email", "match_layer": "pattern"}
    r = await client.post(URL, json=_record(boxes=[_box() | good | odd]))
    assert r.status_code == 201, r.text
    box = await db_session.scalar(select(FillBoxOutcome))
    kept = {"field_key": box.field_key, "match_layer": box.match_layer}
    for k in good:
        assert kept[k] == (None if k in odd else good[k])


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad",
    [
        {"field_key": "What is your phone number?"},
        {"field_key": "custom.ab12cd34 Marisol"},
        {"field_key": "a" * 81},
        {"match_layer": "The site said: bad zip"},
        {"match_layer": "a" * 21},
    ],
)
async def test_free_text_in_the_new_paths_keys_is_refused(client: AsyncClient, bad):
    """SECURITY: the two keys are short ids, never a question or a value."""
    r = await client.post(URL, json=_record(boxes=[_box() | bad]))
    assert r.status_code == 422, r.text


@pytest.mark.asyncio
async def test_more_than_300_boxes_is_refused(client: AsyncClient):
    ok = await client.post(URL, json=_record(boxes=[_box()] * 300))
    assert ok.status_code == 201, ok.text
    r = await client.post(URL, json=_record(boxes=[_box()] * 301))
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_someone_elses_job_is_never_linked(
    client: AsyncClient, db_session: AsyncSession
):
    body = _record(saved_job_id=str(uuid.uuid4()), job_confidence="linked")
    r = await client.post(URL, json=body)
    assert r.status_code == 201, r.text
    row = await db_session.scalar(select(FillRecord))
    assert row.saved_job_id is None
    assert row.job_confidence == "none"


@pytest.mark.asyncio
async def test_history_is_the_users_own_newest_first_with_rates(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    await client.post(URL, json=_record())
    await client.post(
        URL,
        json=_record(
            system="greenhouse",
            host="boards.greenhouse.example",
            version="0.64.0",
            boxes=[_box(), _box(), _box(), _box("did_not_stick")],
        ),
    )
    await client.post(URL, json=_record(system="generic", boxes=[]))
    # Someone else's record, and an old one of the user's: never listed.
    other = await create_user(db_session, email="other@test.dev", name="Other")
    old = datetime.now(UTC) - timedelta(days=45)
    for user_id, when in ((other.id, datetime.now(UTC)), (test_user.id, old)):
        db_session.add(
            FillRecord(
                user_id=user_id,
                install_id="install-zzz999",
                client_record_id="rec-" + uuid.uuid4().hex,
                version="0.60.0",
                system="lever",
                host="jobs.lever.example",
                verified=50,
                answer_known=50,
                created_at=when,
            )
        )
    await db_session.commit()

    out = (await client.get(URL)).json()
    assert [r["system"] for r in out["records"]] == ["generic", "greenhouse", "workday"]
    first = out["records"][2]
    assert (first["verified"], first["answer_known"]) == (2, 5)
    assert "boxes" not in first  # counts only in the list
    totals = out["summary"]["totals"]
    assert (totals["records"], totals["answer_known"], totals["verified"]) == (3, 9, 5)
    assert totals["verified_rate"] == round(5 / 9, 3)
    by_system = {g["system"]: g for g in out["summary"]["by_system"]}
    assert by_system["greenhouse"]["verified_rate"] == 0.75
    assert by_system["workday"]["verified_rate"] == 0.4
    assert by_system["generic"]["verified_rate"] is None  # nothing written
    assert "lever" not in by_system
    by_version = {g["version"]: g for g in out["summary"]["by_version"]}
    assert by_version["0.64.0"]["records"] == 1
    assert by_version["0.65.0"]["records"] == 2

    only = (await client.get(URL, params={"system": "greenhouse"})).json()
    assert [r["system"] for r in only["records"]] == ["greenhouse"]
    v = (await client.get(URL, params={"version": "0.65.0"})).json()
    assert v["summary"]["totals"]["records"] == 2
    since = (datetime.now(UTC) - timedelta(days=60)).isoformat()
    wide = (await client.get(URL, params={"since": since})).json()
    assert wide["summary"]["totals"]["records"] == 4
    assert (await client.get(URL, params={"system": "Bad System"})).status_code == 422


@pytest.mark.asyncio
async def test_the_fill_rate_by_match_layer(client: AsyncClient):
    """084 T034 (contracts section 8): the summary breaks verified_rate down
    by the layer that matched each box; null is today's path."""
    await client.post(
        URL,
        json=_record(
            boxes=[
                _box(field_key="contact.phone", match_layer="pattern"),
                _box("did_not_stick", field_key="address.city", match_layer="pattern"),
                _box(field_key="contact.email", match_layer="catalog_example"),
                _box("changed_by_user", field_key="custom", match_layer="legacy"),
                _box("left_no_answer", source="none", match_layer="near"),
                _box(),
                _box("invalid"),
            ]
        ),
    )
    await client.post(
        URL,
        json=_record(
            system="lever",
            boxes=[_box(field_key="contact.phone", match_layer="pattern")],
        ),
    )
    out = (await client.get(URL)).json()
    by_layer = {g["match_layer"]: g for g in out["summary"]["by_layer"]}
    assert by_layer["pattern"] == {
        "match_layer": "pattern",
        "boxes": 3,
        "answer_known": 3,
        "verified": 2,
        "verified_rate": round(2 / 3, 3),
    }
    assert by_layer["catalog_example"]["verified_rate"] == 1.0
    assert by_layer["legacy"]["verified_rate"] == 0.0
    # A box left, nothing written: never a made-up rate.
    assert by_layer["near"]["answer_known"] == 0
    assert by_layer["near"]["verified_rate"] is None
    assert by_layer[None]["boxes"] == 2
    assert by_layer[None]["verified_rate"] == 0.5
    # Most boxes first; the filters apply to it as to the rest.
    assert out["summary"]["by_layer"][0]["match_layer"] == "pattern"
    lever = (await client.get(URL, params={"system": "lever"})).json()
    assert lever["summary"]["by_layer"] == [
        {
            "match_layer": "pattern",
            "boxes": 1,
            "answer_known": 1,
            "verified": 1,
            "verified_rate": 1.0,
        }
    ]


@pytest.mark.asyncio
async def test_history_reads_only_what_it_shows(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    """The totals are the database's sums over everything; only `limit`
    records are read, none with its boxes; `since` never reaches past 90 days."""
    now = datetime.now(UTC)
    for i, days in enumerate([1, 2, 3, 80, 200]):
        db_session.add(
            FillRecord(
                user_id=test_user.id,
                install_id="install-abc123",
                client_record_id=f"rec-old-{i:05d}",
                version="0.65.0",
                system="workday",
                host="acme.example",
                verified=10,
                answer_known=10,
                created_at=now - timedelta(days=days),
            )
        )
    await db_session.commit()
    await client.post(URL, json=_record())  # one with boxes

    statements: list[str] = []
    from sqlalchemy import event

    engine = db_session.bind.sync_engine

    def seen(conn, cursor, statement, *a):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", seen)
    try:
        far = (now - timedelta(days=365)).isoformat()
        out = (await client.get(URL, params={"since": far, "limit": 2})).json()
    finally:
        event.remove(engine, "before_cursor_execute", seen)
    assert len(out["records"]) == 2
    # 80 days back counts, 200 never does: 5 records, 4 * 10 + 2 verified.
    totals = out["summary"]["totals"]
    assert (totals["records"], totals["verified"]) == (5, 42)
    assert out["summary"]["by_system"][0]["records"] == 5
    assert datetime.fromisoformat(out["since"]) >= now - timedelta(days=91)
    fills = [s for s in statements if "fill_" in s]
    # Boxes are never read one by one: only the per-layer sums (084) touch
    # them, in one grouped statement.
    boxes = [s for s in fills if "fill_box_outcomes" in s]
    assert len(boxes) == 1
    assert "GROUP BY fill_box_outcomes.match_layer" in boxes[0]
    assert any("LIMIT" in s.upper() for s in fills)
    assert sum("SUM(" in s.upper() for s in fills) == 4
    assert sum("GROUP BY" in s.upper() for s in fills) == 3


@pytest.mark.asyncio
async def test_signed_out_is_refused(anon_client: AsyncClient):
    assert (await anon_client.post(URL, json=_record())).status_code in (401, 403)
    assert (await anon_client.get(URL)).status_code in (401, 403)


@pytest.mark.asyncio
async def test_fill_history_tool_gives_the_summary_never_a_value(engine, monkeypatch):
    maker = await _connected_user(engine, monkeypatch)
    assert "fill_history" in {t.name for t in await mcp_mod.mcp.list_tools()}
    empty = await mcp_mod.fill_history()
    assert empty["summary"]["totals"]["records"] == 0
    assert empty["recent"] == []

    async with maker() as s:
        user = await s.scalar(select(User).where(User.email == "claude@test.dev"))
        from app.services import fill_records as svc

        data = _record() | {"saved_job_id": None}
        await svc.store(s, user.id, data)
        await s.commit()
    out = await mcp_mod.fill_history(system="Workday")
    assert out["summary"]["totals"]["verified"] == 2
    assert out["summary"]["by_system"][0]["system"] == "workday"
    recent = out["recent"][0]
    assert recent["version"] == "0.65.0"
    # What went wrong is named by meaning id and outcome only.
    assert {b["outcome"] for b in recent["not_verified"]} == {
        "did_not_stick",
        "invalid",
        "left_no_answer",
        "left_risky",
        "left_unsure",
        "changed_by_user",
    }
    assert set(recent["not_verified"][0]) == {
        "meaning",
        "widget",
        "source",
        "outcome",
        "reason_code",
    }
    assert "503-555" not in json.dumps(out)  # the phone, never a timestamp's digits
    with pytest.raises(ValueError, match="ISO date"):
        await mcp_mod.fill_history(since="last tuesday")


# ---- Install version history ------------------------------------------------


@pytest.mark.asyncio
async def test_hello_keeps_every_version_an_install_ran_once(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
):
    async def fake_fetch():
        return releases._empty() | {"version": "0.65.0"}

    monkeypatch.setattr(releases, "_fetch", fake_fetch)
    releases.reset_cache()
    body = {"install_id": "install-abc123", "version": "0.58.1"}
    for version in ("0.58.1", "0.58.1", "0.64.0", "0.65.0", "0.64.0"):
        r = await client.post("/v1/extension/hello", json=body | {"version": version})
        assert r.status_code == 200, r.text
    await client.post(
        "/v1/extension/hello",
        json={"install_id": "install-other99", "version": "0.65.0"},
    )
    rows = (
        await db_session.scalars(
            select(ExtensionInstallVersion).where(
                ExtensionInstallVersion.install_id == "install-abc123"
            )
        )
    ).all()
    assert sorted(r.version for r in rows) == ["0.58.1", "0.64.0", "0.65.0"]
    assert all(r.first_seen_at is not None for r in rows)
    releases.reset_cache()


# ---- The minimum version that may fill ---------------------------------------


@pytest.mark.asyncio
async def test_min_fill_version_is_told_on_hello_and_latest(
    client: AsyncClient, anon_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
):
    async def fake_fetch():
        return releases._empty() | {"version": "0.65.0"}

    monkeypatch.setattr(releases, "_fetch", fake_fetch)
    releases.reset_cache()
    body = {"install_id": "install-abc123", "version": "0.58.1"}

    # No setting: no block.
    monkeypatch.setattr(settings, "min_fill_version", "")
    assert (await client.post("/v1/extension/hello", json=body)).json()[
        "min_fill_version"
    ] is None
    assert (await anon_client.get("/v1/extension/latest")).json()[
        "min_fill_version"
    ] is None

    monkeypatch.setattr(settings, "min_fill_version", "0.64.0")
    hello = (await client.post("/v1/extension/hello", json=body)).json()
    assert hello["min_fill_version"] == "0.64.0"
    assert hello["latest"] == "0.65.0"
    latest = (await anon_client.get("/v1/extension/latest")).json()
    assert latest["min_fill_version"] == "0.64.0"
    assert latest["version"] == "0.65.0"

    # A minimum above the newest release is held to it: the newest always fills.
    monkeypatch.setattr(settings, "min_fill_version", "0.99.0")
    assert (await client.post("/v1/extension/hello", json=body)).json()[
        "min_fill_version"
    ] == "0.65.0"
    assert (await anon_client.get("/v1/extension/latest")).json()[
        "min_fill_version"
    ] == "0.65.0"

    # A setting that isn't a version never locks anyone out.
    monkeypatch.setattr(settings, "min_fill_version", "soon")
    assert (await client.post("/v1/extension/hello", json=body)).json()[
        "min_fill_version"
    ] is None
    releases.reset_cache()


# ---- The migration -----------------------------------------------------------

PREV, HEAD = "f060a1b2c3d4", "c060t1r2u3t4"
NEW_TABLES = {"fill_records", "fill_box_outcomes", "extension_install_versions"}


def test_migration_round_trip(tmp_path):
    db = tmp_path / "fill.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE saved_jobs (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO users VALUES ('" + "a" * 32 + "');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(fill_box_outcomes)")}
    # No column a value, a label or a question could live in.
    assert cols == {
        "id",
        "fill_record_id",
        "position",
        "meaning",
        "widget",
        "source",
        "outcome",
        "reason_code",
    }
    insert = (
        "INSERT INTO fill_records (id, user_id, install_id, client_record_id,"
        " version, system, host) VALUES (?, ?, 'install-abc123', 'rec-00000001',"
        " '0.65.0', 'workday', 'acme.example')"
    )
    con.execute(insert, ("b" * 32, "a" * 32))
    row = con.execute(
        "SELECT verified, answer_known, trigger, step_kind FROM fill_records"
    ).fetchone()
    assert row == (0, 0, "press", "other")
    with pytest.raises(sqlite3.IntegrityError):
        con.execute(insert, ("c" * 32, "a" * 32))
    version = (
        "INSERT INTO extension_install_versions (id, user_id, install_id, version)"
        " VALUES (?, ?, 'install-abc123', '0.65.0')"
    )
    con.execute(version, ("d" * 32, "a" * 32))
    with pytest.raises(sqlite3.IntegrityError):
        con.execute(version, ("e" * 32, "a" * 32))
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert con.execute("SELECT count(*) FROM users").fetchone() == (1,)
    con.close()
    assert not (tables & NEW_TABLES)


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for table in NEW_TABLES:
        assert f"CREATE TABLE {table}" in up
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in up
    assert "uq_fill_records_install_client" in up
    assert "uq_extension_install_versions_install_version" in up
    assert "ON DELETE CASCADE" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    for table in NEW_TABLES:
        assert f"DROP TABLE {table}" in down
