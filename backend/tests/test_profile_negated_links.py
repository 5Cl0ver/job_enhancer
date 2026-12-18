"""A wording that reads its yes/no field's opposite is never linked (spec 084
PR 1 review; research.md, Notes from the build).

"Are you under 18?" matches ``age.over_18`` under ``negate``. Linked plainly,
the user's own wording would match it next time at 1.0 with no ``negate``
and fill the opposite answer. So the link is refused (POST and PATCH
``/wordings``), skipped (a saved answer's wording, form answers, the
import), never shared, never in the match index, and an old plain link is
left out of the exact layers, so the pattern layer decides it each time.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.api.v1 import profile as profile_api
from app.profile import shared, store, switch, write
from app.profile.clean import clean_question
from app.profile.models import ProfileWording
from app.services.users import create_user

PASS = {"Authorization": "Bearer jcx_test-pass"}
UNDER = "Are you under 18?"
BOX = {"kind": "radio", "options": ["Yes", "No"]}


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture(autouse=True)
def fresh_limit():
    profile_api._limiter.reset()
    yield
    profile_api._limiter.reset()


def _plain_row(user_id, text, key) -> ProfileWording:
    """A plain link as one made before the guard would be."""
    return ProfileWording(
        id=uuid.uuid4(),
        user_id=user_id,
        cleaned=clean_question(text),
        original=text,
        field_key=key,
        linked_by="form",
        from_form=True,
    )


async def _words(db) -> list[ProfileWording]:
    return list(await db.scalars(select(ProfileWording)))


async def _resolve(client, text: str) -> dict:
    r = await client.post(
        "/v1/profile/resolve",
        json={"questions": [{"id": "1", "text": text, **BOX}]},
    )
    assert r.status_code == 200, r.text
    return r.json()["matches"][0]


async def test_the_whole_scenario(client, on, db_session):
    uid = on.id
    await write.set_answer(db_session, uid, "age.over_18", True, source="you")
    await db_session.commit()

    # The server's match: over 18, under negate.
    m = await _resolve(client, UNDER)
    assert (m["field_key"], m["transform"]) == ("age.over_18", "negate")

    # Job Catcher keeps the fill and links the wording: refused, clearly.
    for headers in (PASS, {}):
        r = await client.post(
            "/v1/profile/wordings",
            headers=headers,
            json={"text": UNDER, "field_key": "age.over_18", "linked_by": "rule"},
        )
        assert r.status_code == 422
        assert r.json()["detail"]["code"] == "NEGATED_WORDING"
    assert await _words(db_session) == []

    # Saving the answer with that wording keeps the answer, not the link.
    r = await client.put(
        "/v1/profile/fields/age.over_18",
        headers=PASS,
        json={"value": True, "wording": UNDER, "site": "a.com"},
    )
    assert r.status_code == 200
    r = await client.post(
        "/v1/profile/form-answers",
        headers=PASS,
        json={
            "site": "a.com",
            "items": [
                {"wording": UNDER, **BOX, "value": "Yes", "field_key": "age.over_18"}
            ],
        },
    )
    assert r.status_code == 200 and "error" not in r.json()["results"][0]
    assert await _words(db_session) == []

    # Moving another wording onto the field with that text is refused too.
    db_session.add(_plain_row(uid, UNDER, "contact.first_name"))
    await db_session.commit()
    (w,) = await _words(db_session)
    r = await client.patch(
        f"/v1/profile/wordings/{w.id}", json={"field_key": "age.over_18"}
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "NEGATED_WORDING"
    await db_session.delete(w)
    await db_session.commit()

    # Next time: still the pattern, still negate, and the answer to flip.
    m = await _resolve(client, UNDER)
    assert (m["field_key"], m["layer"], m["transform"]) == (
        "age.over_18",
        "pattern",
        "negate",
    )
    assert m["answer"]["value"] is True

    # An old plain link (made before the guard) can't fill the opposite:
    # left out of the exact layers and of the match index.
    db_session.add(_plain_row(uid, UNDER, "age.over_18"))
    await db_session.commit()
    m = await _resolve(client, UNDER)
    assert (m["layer"], m["transform"]) == ("pattern", "negate")
    index = (await client.get("/v1/profile/match-index")).json()
    assert clean_question(UNDER) not in index["wordings"]


async def test_the_form_answer_of_a_new_question_never_lands_on_the_opposite(
    db_session, test_user
):
    """A plain link left from before: a form answer with no field for that
    wording gets its own custom field, never the linked yes/no field."""
    db_session.add(_plain_row(test_user.id, UNDER, "age.over_18"))
    await db_session.flush()
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [write.FormAnswer(wording=UNDER, kind="radio", value="No")],
        site="a.com",
    )
    assert res.error is None and res.field_key.startswith("custom.")
    assert await store.get_answer(db_session, test_user.id, "age.over_18") is None


async def test_never_shared(db_session):
    old = datetime.now(UTC) - timedelta(days=30)
    for i in range(3):
        u = await create_user(
            db_session, email=f"n{uuid.uuid4().hex[:8]}@test.dev", name=f"N{i}"
        )
        u.created_at = old
        await db_session.flush()
        db_session.add(_plain_row(u.id, UNDER, "age.over_18"))
        db_session.add(_plain_row(u.id, "Are you over 18?", "age.over_18"))
    await db_session.flush()
    assert await shared.promote(db_session) == 1
    rows = await store.shared_wordings(db_session)
    assert [w.cleaned for w in rows] == [clean_question("Are you over 18?")]


async def test_the_import_and_set_answer_skip_the_link(db_session, test_user):
    assert (
        await store.upsert_wording(
            db_session, test_user.id, UNDER, "age.over_18", linked_by="import"
        )
        is None
    )
    await write.set_answer(
        db_session, test_user.id, "age.over_18", True, source="form", wording=UNDER
    )
    assert await _words(db_session) == []
    with pytest.raises(write.NegatedWording):
        await write.link_wording(
            db_session,
            test_user.id,
            UNDER,
            "age.over_18",
            from_form=True,
            linked_by="form",
        )


# ── re-check of f5f2a106: only a true reversal is refused ─────────────────
PLAIN = [
    ("Are you permitted to work in the U.S. without restriction?", "auth.authorized"),
    ("Are you able to work without visa sponsorship?", "auth.authorized"),
    (
        "Are you legally eligible to work in the US without sponsorship?",
        "auth.authorized",
    ),
    ("Can you work in the US without restriction?", "auth.authorized"),
    (
        "Have you ever been convicted of a felony? A conviction will not "
        "automatically disqualify you.",
        "legal.criminal_record",
    ),
    (
        "Are you authorized to work in the United States? (Answering no will not "
        "disqualify you)",
        "auth.authorized",
    ),
    ("Are you at least 18 years old? (no minors)", "age.over_18"),
]


@pytest.mark.parametrize(("text", "key"), PLAIN)
async def test_a_plain_wording_with_a_negation_word_is_linked_as_083_links_it(
    db_session, test_user, text, key
):
    """Switch off: the link is made by every 083 writer, and 083's exact
    matcher fills from it. (Spec 088: on by default now; admin turned it off.)"""
    from app.profile import matcher_switch
    from app.profile.interfaces import ExactMatcher, Question

    await matcher_switch.set_setting(db_session, mode="off")
    assert (await matcher_switch.setting(db_session))["mode"] == "off"
    w = await write.link_wording(
        db_session, test_user.id, text, key, from_form=True, linked_by="form"
    )
    assert w is not None and w.field_key == key
    await write.set_answer(
        db_session, test_user.id, key, True, source="form", wording=text + " "
    )
    (m,) = await ExactMatcher().match(db_session, test_user.id, [Question("1", text)])
    assert (m.field_key, m.layer) == (key, "user_wording")


async def test_plain_wordings_with_negation_words_stay_shared(db_session):
    old = datetime.now(UTC) - timedelta(days=30)
    for i in range(3):
        u = await create_user(
            db_session, email=f"s{uuid.uuid4().hex[:8]}@test.dev", name=f"S{i}"
        )
        u.created_at = old
        await db_session.flush()
        for text, key in PLAIN:
            db_session.add(_plain_row(u.id, text, key))
    await db_session.flush()
    assert await shared.promote(db_session) == len(PLAIN)
    # A second run keeps them (never withdrawn).
    assert await shared.promote(db_session) == len(PLAIN)
    got = {w.cleaned: w.field_key for w in await store.shared_wordings(db_session)}
    assert got == {clean_question(t): k for t, k in PLAIN}
