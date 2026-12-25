"""Spec 091 US2 / US3 (T202, T204, T305): what you answer is kept, and comes
back in another wording.

A pre-088 account moved to the profile store (as a normal account is) types
a gender, a veteran status and an age gate on one site. Each lands on its
catalog field (never a field tied to that page's wording), waits for the
"Save for next time?" tap, and after the tap answers another site's wording
of the same question. Never through the AI. Made-up data only.
"""

from __future__ import annotations

import pytest

from app.api.v1 import answer_once as api
from app.api.v1 import profile as profile_api
from app.config import settings
from app.profile import answer_once as svc
from app.profile import migrate, store, write
from app.services import ai_boost

RESOLVE = "/v1/profile/resolve"
FORMS = "/v1/profile/form-answers"
SITE_A = "jobs.ashbyhq.com"

GENDER = ["Male", "Female", "Non-binary", "I don't wish to answer"]
VETERAN = [
    "I am not a protected veteran",
    "I identify as one or more of the classifications of a protected veteran",
    "I don't wish to answer",
]
TEACH = [
    ("Gender", "select", GENDER, "Male", "selfid.gender"),
    ("Veteran Status", "select", VETERAN, VETERAN[0], "selfid.veteran"),
    ("Are you at least 18 years of age?", "radio", ["Yes", "No"], "Yes", "age.over_18"),
]


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    api._limiter.reset()
    profile_api._limiter.reset()
    svc._PAST_CACHE.clear()
    svc._PAST_BYTES[0] = 0
    monkeypatch.setattr(settings, "admin_email", "owner@test.dev")

    async def no_ai(*a, **k):
        raise AssertionError("a private answer never goes to the AI")

    monkeypatch.setattr(ai_boost, "ask", no_ai)


async def _moved(db, user):
    run = await migrate.run_user(db, user, "apply")
    await db.commit()
    assert user.profile_store_since is not None, run.error
    return user


def _item(row, **more):
    wording, kind, options, value, _key = row
    return {"wording": wording, "kind": kind, "options": options, "value": value} | more


async def _post(client, items):
    profile_api._limiter.reset()
    r = await client.post(FORMS, json={"site": SITE_A, "items": items})
    assert r.status_code == 200, r.text
    return r.json()["results"]


async def _resolve(client, text, kind, options):
    profile_api._limiter.reset()
    q = {"id": "q", "text": text, "kind": kind, "options": options, "site": "x.example"}
    r = await client.post(RESOLVE, json={"questions": [q], "ai": False})
    assert r.status_code == 200, r.text
    return r.json()["matches"][0]


def test_the_fields_a_typed_private_answer_may_settle_on():
    assert {
        "selfid.gender",
        "selfid.race",
        "selfid.hispanic",
        "selfid.veteran",
        "selfid.disability",
        "age.over_18",
        "auth.authorized",
        "auth.sponsorship",
    } <= write.SETTLE_SENSITIVE
    # Never by this road: a criminal record, a birth date, a consent, pay.
    for key in ("legal.criminal_record", "age.birth_date", "consent.sms"):
        assert key not in write.SETTLE_SENSITIVE
    assert not any(k.startswith(("pay.", "wants.")) for k in write.SETTLE_SENSITIVE)


@pytest.mark.asyncio
async def test_typed_private_answers_land_on_their_field_and_wait_for_the_tap(
    client, db_session, test_user
):
    alex = await _moved(db_session, test_user)
    results = await _post(client, [_item(row) for row in TEACH])
    for row, res in zip(TEACH, results, strict=True):
        key = row[4]
        assert res.get("error") is None, res
        assert res["field_key"] == key, (row[0], res)  # not a custom.* field
        assert res.get("confirm") is True  # "Save for next time?"
        kept = await store.get_answer(db_session, alex.id, key)
        assert kept is not None and kept.confirmed_at is None
    gender = await store.get_answer(db_session, alex.id, "selfid.gender")
    assert gender.value == {"on": True, "choices": ["Male"]}
    # Not handed out before the tap (D14), in any wording.
    m = await _resolve(client, "Gender Identity", "select", GENDER)
    assert m["answer"] is None
    # None of them is in the AI's list.
    rows = await svc.past(db_session, alex.id)
    private = {row[4] for row in TEACH}
    assert all(p.field_key not in private for p in svc.ai_rows(rows))


@pytest.mark.asyncio
async def test_after_the_tap_another_wording_gets_the_answer(
    client, db_session, test_user
):
    await _moved(db_session, test_user)
    await _post(client, [_item(row) for row in TEACH])
    await _post(client, [_item(row, field_key=row[4], confirmed=True) for row in TEACH])
    m = await _resolve(client, "What is your gender identity?", "select", GENDER)
    assert m["field_key"] == "selfid.gender" and m["decision"] in ("fill", "check")
    assert m["answer"]["value"] == {"on": True, "choices": ["Male"]}
    m = await _resolve(client, "Protected veteran status", "select", VETERAN)
    assert m["field_key"] == "selfid.veteran"
    assert m["answer"]["value"]["choices"] == [VETERAN[0]]
    m = await _resolve(
        client, "Are you 18 years of age or older?", "radio", ["Yes", "No"]
    )
    assert m["field_key"] == "age.over_18" and m["answer"]["value"] is True
    # The opposite question is answered with the opposite, never the same.
    m = await _resolve(client, "Are you under 18 years of age?", "radio", ["Yes", "No"])
    assert m["answer"] is None or m["transform"] == "negate"
