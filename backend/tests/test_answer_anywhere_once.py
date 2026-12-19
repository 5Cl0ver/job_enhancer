"""Spec 087 PR 2 inside answer once (T207, T208, T210, T211).

The rules engine (``app.profile.answer_anywhere``) runs behind
``POST /v1/answers/answer-once`` for users its own switch
(``AppSetting`` ``answer_anywhere``: pilot for the owner by default) lets
in. It may fill; everyone else keeps #264's cards. No test reaches NVIDIA.
"""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.api.v1 import answer_once as api
from app.config import settings
from app.profile import answer_once as svc
from app.profile import answer_once_switch, switch, write
from app.services import ai_boost

URL = "/v1/answers/answer-once"
AI_URL = "/v1/answers/answer-once/ai"
SW = "/v1/answers/answer-anywhere/switch"
SITE_A = "jobs.alpha-hire.example"
RELOCATE = "Are you willing to relocate?"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    api._limiter.reset()
    svc._PAST_CACHE.clear()
    svc._PAST_BYTES[0] = 0
    monkeypatch.setattr(settings, "admin_email", "  USER@Test.dev ")

    async def no_ai(*a, **k):  # never the network
        raise AssertionError("no AI call in these tests")

    monkeypatch.setattr(ai_boost, "ask", no_ai)


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    test_user.smart_boost = False
    await db_session.commit()
    return test_user


async def teach(db, user, wording, value, *, kind="radio", options=("Yes", "No")):
    (res,) = await write.save_form_answers(
        db,
        user.id,
        [
            write.FormAnswer(
                wording=wording, kind=kind, value=value, options=list(options)
            )
        ],
        site=SITE_A,
    )
    assert res.error is None, res
    await db.commit()
    return res.field_key


def box(id, question, kind="radio", options=("Yes", "No"), **ctx):
    out = {"id": id, "question": question, "kind": kind, "options": list(options)}
    if ctx:
        out["ctx"] = ctx
    return out


async def phase1(client, *boxes) -> dict:
    r = await client.post(URL, json={"boxes": list(boxes)})
    assert r.status_code == 200, r.text
    return r.json()


# ── T211: the engine behind decide(v=None), owner pilot ──────────────────
async def test_owner_gets_a_rules_fill(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    (r,) = (await phase1(client, box("b1", "Would you be willing to relocate?")))[
        "boxes"
    ]
    assert r["decision"] == "fill" and r["source"] == "rules" and r["value"] == "Yes"
    assert r["why"].startswith(("exact", "canonical", "catalog"))


async def test_engine_off_keeps_264s_cards(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    await answer_once_switch.set_setting(db_session, mode="off", key="answer_anywhere")
    await db_session.commit()
    (r,) = (await phase1(client, box("b1", RELOCATE)))["boxes"]
    assert r["decision"] == "card"


async def test_not_the_owner_gets_the_rules_fill_too(
    client, on, db_session, monkeypatch
):
    # Spec 088: the engine is on for everyone by default (it was the owner's
    # pilot), so someone else gets the same rules fill the owner gets.
    monkeypatch.setattr(settings, "admin_email", "someone-else@test.dev")
    await answer_once_switch.set_setting(db_session, mode="on")  # answer once itself on
    await db_session.commit()
    await teach(db_session, on, RELOCATE, "Yes")
    (r,) = (await phase1(client, box("b1", RELOCATE)))["boxes"]
    assert r["decision"] == "fill" and r["source"] == "rules" and r["value"] == "Yes"


async def test_not_the_owner_keeps_264s_cards_under_a_pilot(
    client, on, db_session, monkeypatch
):
    # Admin sets the engine back to a pilot: someone else keeps #264's cards.
    monkeypatch.setattr(settings, "admin_email", "someone-else@test.dev")
    await answer_once_switch.set_setting(db_session, mode="on")  # answer once itself on
    await answer_once_switch.set_setting(
        db_session, mode="pilot", key="answer_anywhere"
    )
    await db_session.commit()
    await teach(db_session, on, RELOCATE, "Yes")
    (r,) = (await phase1(client, box("b1", RELOCATE)))["boxes"]
    assert r["decision"] == "card"


async def test_switch_is_admin_only(client):
    assert (await client.put(SW, json={"mode": "on"})).status_code == 403
    assert (await client.get(SW)).json() == {"on": True}  # on for everyone (088)


async def test_admin_sees_on_by_default_and_can_change_it(admin_client):
    # Spec 088: on for everyone by default (it was the owner's pilot).
    s = (await admin_client.get(SW)).json()
    assert s["setting"] == {"mode": "on", "pilot_users": []}
    r = await admin_client.put(SW, json={"mode": "off"})
    assert r.status_code == 200 and r.json()["setting"]["mode"] == "off"


async def test_relocate_never_fills_travel(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    (r,) = (await phase1(client, box("b1", "Are you willing to travel?")))["boxes"]
    assert r["decision"] != "fill"


async def test_phase_two_keeps_the_rules_fill(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    r = await client.post(AI_URL, json={"boxes": [box("b1", RELOCATE)]})
    (d,) = r.json()["boxes"]
    assert d["decision"] == "fill" and d["source"] == "rules"


# ── values ────────────────────────────────────────────────────────────────
async def test_two_answers_that_differ_are_a_card(client, on, db_session):
    a = await teach(db_session, on, RELOCATE, "Yes")
    b = await teach(db_session, on, "Are you open to relocating?", "No")
    assert a != b
    (r,) = (await phase1(client, box("b1", RELOCATE)))["boxes"]
    assert r["decision"] == "card" and "different_values" in r["why"]


async def test_a_past_date_never_fills_a_date_box(client, on, db_session):
    q = "What is your earliest available start date?"
    await teach(db_session, on, q, "2026-01-05", kind="date", options=())
    (r,) = (await phase1(client, box("b1", q, kind="date", options=())))["boxes"]
    assert r["decision"] == "card" and "past_date" in r["why"]


async def test_a_future_date_may_fill(client, on, db_session):
    q = "What is your earliest available start date?"
    later = (date.today() + timedelta(days=30)).isoformat()
    await teach(db_session, on, q, later, kind="date", options=())
    (r,) = (await phase1(client, box("b1", q, kind="date", options=())))["boxes"]
    assert r["decision"] == "fill"


# ── FR-11 / T209: what the page says about a box ─────────────────────────
async def test_hidden_and_repeatable_boxes_are_skipped(client, on, db_session):
    await teach(db_session, on, RELOCATE, "Yes")
    out = await phase1(
        client,
        box("b1", RELOCATE, hidden=True),
        box("b2", RELOCATE, repeatable=True, row=1),
    )
    assert [r["decision"] for r in out["boxes"]] == ["none", "none"]
    assert {r["why"] for r in out["boxes"]} == {"skipped"}


async def test_ctx_is_checked(client, on):
    r = await client.post(URL, json={"boxes": [box("b1", RELOCATE, colour="red")]})
    assert r.status_code == 422


# ── T207: past() holds every own answer, marked ──────────────────────────
async def test_past_holds_catalog_and_sensitive_rows_marked(db_session, on):
    await write.set_answer(
        db_session,
        on.id,
        "contact.email",
        "me@example.com",
        source="you",
        wording="Email address",
    )
    await teach(
        db_session,
        on,
        "Are you legally authorized to work in the United States?",
        "Yes",
    )
    await teach(db_session, on, RELOCATE, "Yes")
    rows = await svc.past(db_session, on.id)
    by = {p.wording: p for p in rows}
    assert by["Email address"].ai_ok is False and by["Email address"].sensitive is False
    auth = by["Are you legally authorized to work in the United States?"]
    assert auth.sensitive is True and auth.ai_ok is False
    assert by[RELOCATE].ai_ok is True and by[RELOCATE].sensitive is False
    # What the AI path reads is exactly #264's list.
    assert [p.wording for p in svc.ai_rows(rows)] == [RELOCATE]


# ── T208: the cache is capped by bytes ────────────────────────────────────
def _fake_rows(n: int, user: int) -> list:
    return [
        svc.Past(
            handle=f"w{user:03d}{i:03d}",
            wording=f"Synthetic question number {i} about topic {i % 37}?",
            cleaned=f"synthetic question {i} topic {i % 37}",
            choices=("Yes", "No"),
            ftype="yes_no",
            field_key=f"custom.q{i}",
            scope="everywhere",
            company_key=None,
            saved_job_id=None,
            site=None,
            answered_at=None,
        )
        for i in range(n)
    ]


def test_past_cache_stays_under_40_mb_for_200_users():
    import uuid

    for u in range(200):
        svc._cache_put(uuid.uuid4(), ("v",), _fake_rows(300, u))
    assert svc._PAST_BYTES[0] <= svc.PAST_CACHE_BYTES == 40 * 1024 * 1024
    assert len(svc._PAST_CACHE) <= 200


def test_past_cache_evicts_oldest_over_the_cap(monkeypatch):
    import uuid

    monkeypatch.setattr(
        svc, "PAST_CACHE_BYTES", 2 * svc._entry_bytes(_fake_rows(300, 0))
    )
    ids = [uuid.uuid4() for _ in range(3)]
    for u, i in enumerate(ids):
        svc._cache_put(i, ("v",), _fake_rows(300, u))
    assert ids[0] not in svc._PAST_CACHE and ids[2] in svc._PAST_CACHE
    assert svc._PAST_BYTES[0] <= svc.PAST_CACHE_BYTES


def test_entry_bytes_is_not_an_underestimate():
    import tracemalloc

    tracemalloc.start()
    before = tracemalloc.take_snapshot()
    rows = _fake_rows(300, 1)
    after = tracemalloc.take_snapshot()
    tracemalloc.stop()
    used = sum(s.size_diff for s in after.compare_to(before, "filename"))
    assert svc._entry_bytes(rows) >= used


# ── review fixes (087 PR 2 review) ────────────────────────────────────────
async def test_a_past_start_date_never_fills_a_text_box(client, on, db_session):
    # A start date answered last month, in a plain text box: the wording is
    # the same, the date is gone. A card, never a fill.
    q = "When can you start?"
    gone = (date.today() - timedelta(days=10)).isoformat()
    await teach(db_session, on, q, gone, kind="text", options=())
    (r,) = (await phase1(client, box("b1", q, kind="text", options=())))["boxes"]
    assert r["decision"] != "fill", r


@pytest.mark.parametrize("fmt", ["%m/%d/%Y", "%B %d, %Y", "%d %B %Y", "%b %d %Y"])
async def test_a_past_date_in_any_format_never_fills(client, on, db_session, fmt):
    q = "What is your earliest available start date?"
    gone = (date.today() - timedelta(days=10)).strftime(fmt)
    await teach(db_session, on, q, gone, kind="text", options=())
    for kind in ("date", "text"):
        (r,) = (await phase1(client, box("b1", q, kind=kind, options=())))["boxes"]
        assert r["decision"] != "fill", (kind, r)


async def test_a_past_graduation_date_may_still_fill_a_text_box(client, on, db_session):
    # A date about the past is not stale: only time-bound wordings are checked.
    q = "When did you graduate?"
    await teach(db_session, on, q, "2019-05-15", kind="text", options=())
    (r,) = (await phase1(client, box("b1", q, kind="text", options=())))["boxes"]
    assert r["decision"] == "fill", r


@pytest.mark.parametrize("day", ["2027-01-18", "2027-01-21"])
async def test_a_start_date_on_the_18th_or_21st_still_fills(
    client, on, db_session, day
):
    """Its day is no age (CI on 2026-12-19: today + 30 was the 18th)."""
    q = "What is your earliest available start date?"
    later = date.fromisoformat(day)
    if later <= date.today():
        later = later.replace(year=date.today().year + 1)
    await teach(db_session, on, q, later.isoformat(), kind="date", options=())
    (r,) = (await phase1(client, box("b1", q, kind="date", options=())))["boxes"]
    assert r["decision"] == "fill", r
