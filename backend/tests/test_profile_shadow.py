"""Shadow reports (spec 084, T035; research D42, data-model 1.1, contracts/
api.md sections 1.6, 5 and 6): Job Catcher in shadow mode says, per page,
where the new matcher and today's path agree. Never a value; a cleaned
wording only for a disagreement on a field nobody counts as sensitive.
Invented pages and wordings throughout."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.user import User
from app.profile import matcher_switch, shadow, switch
from app.profile.models import ProfileMatcherShadow
from app.services.users import create_user

URL = "/v1/profile/matcher-shadow"


async def _moved(db, user, mode="shadow"):
    """083's store serves this user and the matcher runs in ``mode``."""
    await switch.set_mode(db, "on")
    user.profile_store_since = datetime.now(UTC)
    await matcher_switch.set_setting(db, mode=mode)
    await db.commit()


def _box(**over) -> dict:
    return {
        "kind": "text",
        "legacy": "first_name",
        "field_key": "contact.first_name",
        "decision": "fill",
        "layer": "catalog_example",
        "score": 0.97,
        "agree": True,
        "cleaned": None,
    } | over


def _report(**over) -> dict:
    return {
        "system": "greenhouse",
        "host": "boards.greenhouse.example",
        "extension_version": "0.83.0",
        "boxes": [
            _box(),
            _box(
                kind="radio",
                legacy=None,
                field_key="avail.relocate",
                layer="pattern",
                score=0.93,
                agree=False,
                cleaned="open relocat",
            ),
        ],
    } | over


async def _rows(db):
    return (await db.scalars(select(ProfileMatcherShadow))).all()


# ── the route ─────────────────────────────────────────────────────────────
async def test_a_report_is_kept(client, db_session, test_user):
    await _moved(db_session, test_user)
    r = await client.post(URL, json=_report())
    assert r.status_code == 204, r.text
    [row] = await _rows(db_session)
    assert row.user_id == test_user.id
    # The host often names the company: never kept (the system is enough).
    assert (row.system, row.host, row.extension_version) == ("greenhouse", "", "0.83.0")
    assert (row.boxes_seen, row.boxes_agree) == (2, 1)
    assert row.boxes[1] == {
        "kind": "radio",
        "legacy": None,
        "field_key": "avail.relocate",
        "decision": "fill",
        "layer": "pattern",
        "score": 0.93,
        "agree": False,
        "cleaned": "open relocat",
    }


@pytest.mark.parametrize("mode", ["off", "on", "pilot"])
async def test_only_a_shadow_user_reports(client, db_session, test_user, mode):
    """409 MATCHER_NOT_SHADOW unless the user's own mode is shadow (a pilot
    user's mode is on)."""
    await _moved(db_session, test_user, mode)
    if mode == "pilot":
        await matcher_switch.set_setting(db_session, pilot_users=[str(test_user.id)])
        await db_session.commit()
    r = await client.post(URL, json=_report())
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "MATCHER_NOT_SHADOW"
    assert await _rows(db_session) == []


async def test_a_pilots_other_users_report(client, db_session, test_user):
    await _moved(db_session, test_user, "pilot")
    r = await client.post(URL, json=_report())
    assert r.status_code == 204


async def test_store_off_is_not_shadow(client, db_session, test_user):
    await matcher_switch.set_setting(db_session, mode="shadow")
    await db_session.commit()
    r = await client.post(URL, json=_report())
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "MATCHER_NOT_SHADOW"


@pytest.mark.parametrize(
    "bad",
    [
        # SECURITY: no value, ever, under any name.
        {"value": "Marisol"},
        {"answer": "Yes"},
        {"question": "What is your first name?"},
        {"label": "First name"},
    ],
)
async def test_a_value_on_a_box_is_refused(client, db_session, test_user, bad):
    await _moved(db_session, test_user)
    r = await client.post(URL, json=_report(boxes=[_box() | bad]))
    assert r.status_code == 422, r.text
    assert await _rows(db_session) == []


@pytest.mark.parametrize(
    "bad",
    [
        {"answers": {"contact.first_name": "Marisol"}},
        {"url": "https://boards.greenhouse.example/acme/jobs/1?gh_src=x"},
        {"company": "Acme"},
        {"host": "boards.greenhouse.example/acme/jobs/1"},
        {"host": "boards.greenhouse.example:8443"},
        {"system": "Greenhouse Boards"},
        {"extension_version": "0.83.0 beta"},
    ],
)
async def test_free_text_on_the_report_is_refused(client, db_session, test_user, bad):
    await _moved(db_session, test_user)
    r = await client.post(URL, json=_report() | bad)
    assert r.status_code == 422, r.text


@pytest.mark.parametrize(
    "bad",
    [
        {"kind": "What is your name?"},
        {"legacy": "Marisol Diaz"},
        {"field_key": "contact.first_name Marisol"},
        {"decision": "maybe"},
        {"layer": "the user said so"},
        {"score": 1.5},
        {"agree": "yes"},
        {"cleaned": "x" * 301},
    ],
)
async def test_free_text_in_a_box_is_refused(client, db_session, test_user, bad):
    await _moved(db_session, test_user)
    r = await client.post(URL, json=_report(boxes=[_box() | bad]))
    assert r.status_code == 422, r.text


async def test_boxes_are_cut_to_200(client, db_session, test_user):
    await _moved(db_session, test_user)
    r = await client.post(URL, json=_report(boxes=[_box()] * 230))
    assert r.status_code == 204, r.text
    [row] = await _rows(db_session)
    assert len(row.boxes) == 200
    assert (row.boxes_seen, row.boxes_agree) == (200, 200)


async def test_signed_out_is_refused(anon_client):
    r = await anon_client.post(URL, json=_report())
    assert r.status_code in (401, 403)


# ── what record keeps of a wording ────────────────────────────────────────
@pytest.mark.parametrize(
    ("box", "kept"),
    [
        # A disagreement on a plain field: the wording is what fixes a pattern.
        (_box(agree=False, cleaned="prefer name"), "prefer name"),
        # They agree: nothing to fix, no wording.
        (_box(agree=True, cleaned="first name"), None),
        # Sensitive on the new side.
        (
            _box(field_key="auth.sponsorship", agree=False, cleaned="need visa"),
            None,
        ),
        (_box(field_key="selfid.gender", agree=False, cleaned="ident"), None),
        # Sensitive on the legacy side (a profile key, a self-ID key, a meaning).
        (
            _box(legacy="requires_sponsorship", agree=False, cleaned="need visa"),
            None,
        ),
        (
            _box(legacy="sensitive_veteran", agree=False, cleaned="serv forc"),
            None,
        ),
        (_box(legacy="@m:over_18", agree=False, cleaned="at least year"), None),
        # Words the app never sends (never_sent): pay, a code, legal...
        (_box(agree=False, cleaned="salari expect"), None),
        (_box(agree=False, cleaned="social secur number"), None),
        # Not a cleaned wording at all (capitals, punctuation, digits as ids).
        (_box(agree=False, cleaned="My name is Marisol!"), None),
        # A word the matcher's own vocabulary doesn't use (a company, a city,
        # a custom question's own words): never kept, whatever the client says.
        (_box(agree=False, cleaned="why want work larkspur"), None),
        (_box(agree=False, cleaned="open relocat austin tx"), None),
        # A custom field's wording is its label: never kept.
        (_box(field_key="custom", agree=False, cleaned="open relocat"), None),
    ],
)
async def test_a_wording_only_for_a_plain_disagreement(
    db_session, test_user, box, kept
):
    await shadow.record(
        db_session, test_user.id, shadow.ShadowIn(**_report(boxes=[box]))
    )
    [row] = await _rows(db_session)
    assert row.boxes[0]["cleaned"] == kept


async def test_the_legacy_word_is_kept_as_a_word(db_session, test_user):
    """site, taught, learned and @m:<meaning> stay what they are."""
    words = ["site", "taught", "learned", "@m:how_heard", None]
    await shadow.record(
        db_session,
        test_user.id,
        shadow.ShadowIn(**_report(boxes=[_box(legacy=w) for w in words])),
    )
    [row] = await _rows(db_session)
    assert [b["legacy"] for b in row.boxes] == words


@pytest.mark.parametrize(
    ("over", "key"),
    [
        ({"legacy": "seattle_wa"}, "legacy"),
        ({"field_key": "john.smith"}, "field_key"),
        ({"layer": "acme_corp"}, "layer"),
    ],
)
async def test_an_id_nobody_knows_is_stored_as_null(db_session, test_user, over, key):
    """SECURITY: legacy, field_key and layer pass a pattern only; one that
    is no known id (a name, a city) is never stored."""
    await shadow.record(
        db_session, test_user.id, shadow.ShadowIn(**_report(boxes=[_box(**over)]))
    )
    [row] = await _rows(db_session)
    assert row.boxes[0][key] is None


async def test_nothing_but_the_listed_keys_is_stored(db_session, test_user):
    """SECURITY: the stored row is the report's listed keys and counts only,
    and a value typed anywhere on the page never reaches it."""
    await shadow.record(db_session, test_user.id, shadow.ShadowIn(**_report()))
    [row] = await _rows(db_session)
    assert all(set(b) == set(_box()) for b in row.boxes)
    stored = json.dumps(row.boxes)
    assert "Marisol" not in stored and "Acme" not in stored


# ── summary ───────────────────────────────────────────────────────────────
async def _add(db, user_id, system, boxes, *, days_ago=0):
    db.add(
        ProfileMatcherShadow(
            user_id=user_id,
            system=system,
            host=f"{system}.example",
            extension_version="0.83.0",
            boxes=boxes,
            boxes_seen=len(boxes),
            boxes_agree=sum(1 for b in boxes if b["agree"]),
            created_at=datetime.now(UTC) - timedelta(days=days_ago),
        )
    )
    await db.flush()


async def test_the_summary_per_hiring_system(db_session, test_user):
    other = await create_user(db_session, email="other@test.dev", name="Other")
    off = _box(agree=False, legacy=None, cleaned="open relocat austin tx")
    await _add(db_session, test_user.id, "greenhouse", [_box(), _box(), off])
    await _add(db_session, other.id, "greenhouse", [_box(), off])
    await _add(
        db_session,
        test_user.id,
        "lever",
        [_box(agree=False, cleaned="other websit"), _box(agree=False)],
    )
    # Out of the window: never counted.
    await _add(db_session, test_user.id, "lever", [_box()] * 5, days_ago=9)
    out = await shadow.summary(db_session, 7)
    assert out["days"] == 7
    systems = {s["system"]: s for s in out["systems"]}
    gh = systems["greenhouse"]
    assert (gh["pages"], gh["boxes"], gh["agree"]) == (2, 5, 3)
    assert gh["agree_rate"] == 0.6
    assert gh["disagreements"] == [
        {
            "cleaned": "open relocat austin tx",
            "legacy": None,
            "field_key": "contact.first_name",
            "count": 2,
        }
    ]
    lever = systems["lever"]
    assert (lever["pages"], lever["boxes"], lever["agree"]) == (1, 2, 0)
    assert lever["agree_rate"] == 0.0
    # A disagreement with no wording is counted, never listed.
    assert [d["cleaned"] for d in lever["disagreements"]] == ["other websit"]
    assert out["totals"] == {"pages": 3, "boxes": 7, "agree": 3, "agree_rate": 0.429}
    # Most pages first; never who sent them.
    assert [s["system"] for s in out["systems"]] == ["greenhouse", "lever"]
    assert str(test_user.id) not in json.dumps(out, default=str)
    only = await shadow.summary(db_session, 7, system="lever")
    assert [s["system"] for s in only["systems"]] == ["lever"]
    wide = await shadow.summary(db_session, 30)
    assert {s["system"]: s["pages"] for s in wide["systems"]}["lever"] == 2


async def test_at_most_20_disagreements_a_system(db_session, test_user):
    boxes = [_box(agree=False, cleaned=f"question {chr(97 + i)}") for i in range(25)]
    boxes += [_box(agree=False, cleaned="question z")] * 3
    await _add(db_session, test_user.id, "workday", boxes)
    out = await shadow.summary(db_session, 7)
    rows = out["systems"][0]["disagreements"]
    assert len(rows) == 20
    assert rows[0] == {
        "cleaned": "question z",
        "legacy": "first_name",
        "field_key": "contact.first_name",
        "count": 3,
    }


async def test_an_empty_summary(db_session):
    out = await shadow.summary(db_session, 7)
    assert out == {
        "days": 7,
        "totals": {"pages": 0, "boxes": 0, "agree": 0, "agree_rate": None},
        "systems": [],
    }


# ── purge, export, the account ────────────────────────────────────────────
async def test_reports_older_than_30_days_are_purged(engine, db_session, test_user):
    await _add(db_session, test_user.id, "lever", [_box()], days_ago=31)
    await _add(db_session, test_user.id, "lever", [_box()], days_ago=29)
    await db_session.commit()
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)
    assert await shadow.purge(maker) == 1
    db_session.expire_all()
    rows = await _rows(db_session)
    assert len(rows) == 1


async def test_the_reports_are_in_the_data_export(client, db_session, test_user):
    await _add(db_session, test_user.id, "lever", [_box()])
    await db_session.commit()
    r = await client.get("/v1/users/me/export")
    assert r.status_code == 200
    [rep] = r.json()["profile_matcher_shadow"]
    assert rep["system"] == "lever"
    assert rep["host"] == "lever.example"
    assert rep["boxes"] == [_box()]
    assert (rep["boxes_seen"], rep["boxes_agree"]) == (1, 1)
    assert rep["created_at"]


async def test_the_reports_go_with_the_account(db_session, test_user):
    await _add(db_session, test_user.id, "lever", [_box()])
    other = await create_user(db_session, email="other@test.dev", name="Other")
    other_id = other.id
    await _add(db_session, other_id, "lever", [_box()])
    await db_session.commit()
    await db_session.execute(text("PRAGMA foreign_keys = ON"))
    try:
        await db_session.execute(delete(User).where(User.id == test_user.id))
        await db_session.commit()
    finally:
        await db_session.execute(text("PRAGMA foreign_keys = OFF"))
    db_session.expire_all()
    rows = await _rows(db_session)
    assert [r.user_id for r in rows] == [other_id]


# ── admin ─────────────────────────────────────────────────────────────────
async def test_admin_reads_the_summary(admin_client, db_session, test_user):
    await _add(db_session, test_user.id, "lever", [_box(), _box(agree=False)])
    await _add(db_session, test_user.id, "workday", [_box()])
    await db_session.commit()
    r = await admin_client.get("/v1/admin/profile-matcher/shadow")
    assert r.status_code == 200
    assert {s["system"] for s in r.json()["systems"]} == {"lever", "workday"}
    r = await admin_client.get(
        "/v1/admin/profile-matcher/shadow", params={"days": 3, "system": "lever"}
    )
    assert r.json()["days"] == 3
    assert [s["system"] for s in r.json()["systems"]] == ["lever"]
    assert (
        await admin_client.get("/v1/admin/profile-matcher/shadow", params={"days": 31})
    ).status_code == 422
    assert (
        await admin_client.get(
            "/v1/admin/profile-matcher/shadow", params={"system": "Bad System"}
        )
    ).status_code == 422
    view = (await admin_client.get("/v1/admin/profile-matcher")).json()
    assert view["shadow"]["days"] == 7
    assert view["shadow"]["totals"]["pages"] == 2


async def test_the_summary_is_the_owners_only(client):
    r = await client.get("/v1/admin/profile-matcher/shadow")
    assert r.status_code == 403


def test_record_has_no_value_parameter():
    """The model a report is read into lists only data-model 1.1's keys."""
    assert set(shadow.ShadowBoxIn.model_fields) == set(_box())
    assert set(shadow.ShadowIn.model_fields) == {
        "system",
        "host",
        "extension_version",
        "boxes",
    }
