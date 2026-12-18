"""Spec 085 part E, the live run's learning and matcher problems (no AI is
reached: the rules matcher only).

- W2: a kept fill's guess (a rule's or the AI's match) is never laundered
  into the user's own link, and only links a person made are trusted as the
  user's wording. A skills list never answers "experience with X".
- W6: a catch-all answer ("Other") never replaces a field's concrete value
  in the import.
- W8: a concept phrase that cleans to a bare generic word is refused when
  the data loads; "Website link" is the website, never LinkedIn.
- A learned language kept as a plain string broke every fill (bundle 500):
  values are shaped on write, and one bad row never fails the bundle.
- Cross-site carry: with the matcher on, a taught answer the rules settle on
  a catalog field is kept as that field's, never a sensitive one.
"""

import json
import shutil
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.profile import (
    catalog,
    match_index,
    matcher,
    matcher_switch,
    migrate,
    store,
    switch,
    write,
)
from app.profile.interfaces import Question
from app.profile.legacy import Placement
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileAnswer, ProfileCustomField, ProfileWording

PASS = {"Authorization": "Bearer jcx_test-pass"}
ZENDESK = (
    "What experience do you have working with Zendesk, and how have you used "
    "it in your previous roles?"
)


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture
async def matcher_on(db_session, on):
    await matcher_switch.set_setting(db_session, mode="pilot", pilot_users=[str(on.id)])
    await db_session.commit()
    return on


def _q(text, kind="text", options=()):
    return Question(
        id="q",
        text=text,
        options=tuple(options),
        site="jobs.example.com",
        kind=kind,
        attrs={},
        system=None,
        company="Larkspur",
    )


async def _one(db, user_id, text, kind="text", options=()):
    (m,) = await RulesMatcher().match(db, user_id, [_q(text, kind, options)])
    return m


# ── W2: no laundering, only a person's links are trusted ─────────────────
async def test_the_users_session_never_raises_a_guess_to_you(client, on, db_session):
    """Job Catcher signed in with the user's own session (no pass): the AI's
    match it sends stays the AI's (the live run's laundered Zendesk link)."""
    r = await client.post(
        "/v1/profile/wordings",
        json={"text": ZENDESK, "field_key": "exp.skills", "linked_by": "ai"},
    )
    assert r.status_code == 200 and r.json()["wording"]["linked_by"] == "ai"
    r = await client.post(
        "/v1/profile/wordings",
        json={"text": "Town you call home", "field_key": "address.city"},
    )
    assert r.json()["wording"]["linked_by"] == "you"


@pytest.mark.parametrize("by", ["ai", "rule"])
async def test_a_kept_fills_link_is_not_the_users_wording(db_session, on, by):
    await store.upsert_wording(
        db_session, on.id, "Town you call home", "address.city", linked_by=by
    )
    m = await _one(db_session, on.id, "Town you call home")
    assert m.layer != "user_wording"
    index = await match_index.build(db_session, on.id)
    assert "town you call home" not in {
        c for c, (_, layer) in index["wordings"].items() if layer == "user_wording"
    }


@pytest.mark.parametrize("by", ["you", "form", "import"])
async def test_a_persons_link_is_the_users_wording(db_session, on, by):
    await store.upsert_wording(
        db_session, on.id, "Town you call home", "address.city", linked_by=by
    )
    m = await _one(db_session, on.id, "Town you call home")
    assert (m.field_key, m.layer, m.decision) == (
        "address.city",
        "user_wording",
        "fill",
    )


async def test_a_guess_never_moves_a_persons_link(db_session, on):
    await store.upsert_wording(
        db_session, on.id, "Where do you live", "address.city", linked_by="you"
    )
    for by in ("ai", "rule"):
        await store.upsert_wording(
            db_session, on.id, "Where do you live", "address.state", linked_by=by
        )
    (w,) = list(await db_session.scalars(select(ProfileWording)))
    assert (w.field_key, w.linked_by) == ("address.city", "you")
    # The user's own move still moves it.
    await store.upsert_wording(
        db_session, on.id, "Where do you live", "address.state", linked_by="you"
    )
    await db_session.refresh(w)
    assert w.field_key == "address.state"


async def test_a_skills_list_never_answers_experience_with_x(db_session, on):
    # Even a link the user made (the laundered row, made trusted by hand).
    await store.upsert_wording(
        db_session, on.id, ZENDESK, "exp.skills", linked_by="you"
    )
    m = await _one(db_session, on.id, ZENDESK)
    assert m.field_key != "exp.skills" and m.decision not in {"fill", "check"}
    index = await match_index.build(db_session, on.id)
    assert not any(
        key == "exp.skills" and "zendesk" in c
        for c, (key, _) in index["wordings"].items()
    )
    # The AI's answer is refused the same way.
    assert matcher.ai_keeps(_q(ZENDESK), "exp.skills") is False
    assert (
        matcher.ai_keeps(_q("Do you have experience with SQL?"), "exp.skills") is False
    )
    # The catalog's own wording still fills it.
    m = await _one(db_session, on.id, "Skills")
    assert (m.field_key, m.decision) == ("exp.skills", "fill")


# ── W8: a phrase that cleans to a bare generic word ───────────────────────
def test_website_link_is_the_website_never_linkedin():
    m = RulesMatcher()._one(_q("Website link"), matcher._Tables({}, {}, {}, {}))
    assert m.field_key == "links.portfolio"
    m = RulesMatcher()._one(_q("LinkedIn profile"), matcher._Tables({}, {}, {}, {}))
    assert m.field_key == "links.linkedin"


def test_a_phrase_cleaning_to_a_bare_word_is_refused_at_load(tmp_path):
    for name in matcher.DATA_FILES:
        shutil.copy(matcher.DATA_DIR / name, tmp_path / name)
    path = tmp_path / "concepts_en.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["concepts"]["linkedin"].append("linked in")
    path.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(matcher.DataError, match="linked in"):
        matcher.load(tmp_path)


# ── the bundle 500: shapes on write, one bad row never fails a read ──────
async def test_languages_are_kept_as_entries(db_session, on):
    change = await write.set_answer(
        db_session, on.id, "exp.languages", "English, Spanish", source="form"
    )
    assert change.answer.value == [{"language": "English"}, {"language": "Spanish"}]
    change = await write.set_answer(
        db_session, on.id, "exp.languages", ["French"], source="form"
    )
    assert change.answer.value == [{"language": "French"}]
    for bad in ([1], [{"language": "x" * 61}], [{"overall": 3}]):
        with pytest.raises(write.BadValue):
            await write.set_answer(
                db_session, on.id, "exp.languages", bad, source="form"
            )


async def test_a_languages_box_saved_through_the_pass(client, on):
    r = await client.put(
        "/v1/profile/fields/exp.languages",
        headers=PASS,
        json={"value": ["English", "Spanish"], "wording": "Language Skill(s)"},
    )
    assert r.status_code == 200
    assert r.json()["answer"]["value"] == [
        {"language": "English"},
        {"language": "Spanish"},
    ]
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert [x["language"] for x in bundle["profile"]["languages"]] == [
        "English",
        "Spanish",
    ]


async def test_a_bad_row_never_fails_the_bundle(client, db_session, on, caplog):
    """The live run's row: a language kept as a plain string (saved before
    values were shaped). The bundle, the profile and a save still answer."""
    await store.save_answer(
        db_session,
        on.id,
        "exp.languages",
        "Klingon",
        value_text="Klingon",
        source="form",
    )
    await write.set_answer(
        db_session, on.id, "contact.first_name", "Robin", source="you"
    )
    await db_session.commit()
    with caplog.at_level("WARNING"):
        r = await client.get("/v1/autofill/bundle")
    assert r.status_code == 200
    got = r.json()
    assert got["profile"]["languages"] is None
    assert got["profile"]["first_name"] == "Robin"
    assert "exp.languages" not in got["fields"]
    assert "contact.first_name" in got["fields"]
    # Logged by its name only, never its value.
    assert "languages" in caplog.text and "Klingon" not in caplog.text
    assert (await client.get("/v1/users/me/application-profile")).status_code == 200
    # The live run's sponsorship save failed on this same read.
    r = await client.put(
        "/v1/users/me/application-profile", json={"requires_sponsorship": False}
    )
    assert r.status_code == 200 and r.json()["requires_sponsorship"] is False


# ── W6: a catch-all never replaces a concrete value ──────────────────────
def _row(ref, value, stamp, field="exp.education_level"):
    return migrate.Row(
        ref=ref,
        tag=f"t-{ref}",
        place=Placement(field, kind="key"),
        value=value,
        value_text=value,
        stamp=datetime(2026, 1, stamp, tzinfo=UTC),
    )


@pytest.mark.parametrize(
    "other", ["Other", "other (please specify)", "None of the above"]
)
def test_a_catch_all_never_replaces_a_concrete_value(other):
    concrete = _row("application_profiles.education_level", "Bachelor's", 1)
    newer = _row("custom_answers:@education_level", other, 9)
    groups = migrate.decide([concrete, newer])
    (members,) = groups.values()
    assert members[-1] is concrete and concrete.action == "moved"
    assert newer.action == "joined_field"


def test_a_catch_all_alone_is_still_kept():
    only = _row("custom_answers:@education_level", "Other", 9)
    migrate.decide([only])
    assert only.action == "moved"


async def test_the_import_keeps_the_concrete_level(db_session, test_user):
    """The live run's Wealthfront list: the level kept first, a newer
    "Other" for the same field (by its meaning) after it."""
    from app.models.custom_answer import CustomAnswer

    for key, text, answer, month in (
        ("@education_level", "Highest level of education", "Bachelor's", 1),
        ("@m:education_level", "Education", "Other", 6),
    ):
        db_session.add(
            CustomAnswer(
                user_id=test_user.id,
                question_key=key,
                question_text=text,
                answer=answer,
                updated_at=datetime(2026, month, 1, tzinfo=UTC),
            )
        )
    await db_session.commit()
    await migrate.run_user(db_session, test_user, "apply")
    a = await store.get_answer(db_session, test_user.id, "exp.education_level")
    assert a.value == "Bachelor's"


# ── cross-site carry, never a sensitive field ────────────────────────────
HEARD = "Please tell us how you heard about this opportunity."


async def _custom_keys(db, user_id):
    return {
        cf.key
        for cf in await db.scalars(
            select(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
        )
    }


async def test_a_taught_answer_goes_to_the_field_the_rules_settle_on(
    client, db_session, matcher_on
):
    r = await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "please tell us how you heard about this opportunity",
                    "question_text": HEARD,
                    "answer": "LinkedIn",
                }
            ]
        },
    )
    assert r.status_code == 200
    a = await store.get_answer(db_session, matcher_on.id, "app.how_heard")
    assert a is not None and a.value == "LinkedIn"
    assert not await _custom_keys(db_session, matcher_on.id)
    # Another site's other wording of it now fills from it.
    m = await _one(db_session, matcher_on.id, "How did you hear about us?")
    assert m.field_key == "app.how_heard"


async def test_with_the_matcher_off_it_stays_as_it_was(client, db_session, on):
    from app.profile import matcher_switch

    # Admin turned it off (spec 088: no row is on for everyone).
    await matcher_switch.set_setting(db_session, mode="off")
    await db_session.commit()
    await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "please tell us how you heard about this opportunity",
                    "question_text": HEARD,
                    "answer": "LinkedIn",
                }
            ]
        },
    )
    assert await store.get_answer(db_session, on.id, "app.how_heard") is None
    assert len(await _custom_keys(db_session, on.id)) == 1


async def test_form_answers_settle_on_a_catalog_field(client, db_session, matcher_on):
    r = await client.post(
        "/v1/profile/form-answers",
        headers=PASS,
        json={
            "site": "jobs.example.com",
            "items": [{"wording": HEARD, "kind": "select", "value": "LinkedIn"}],
        },
    )
    assert r.status_code == 200
    assert r.json()["results"][0]["field_key"] == "app.how_heard"
    assert not await _custom_keys(db_session, matcher_on.id)


async def test_a_sensitive_field_is_never_settled_on(db_session, matcher_on):
    for text, options, value in (
        ("Do you require visa sponsorship?", ["Yes", "No"], "No"),
        ("Are you a protected veteran?", ["Yes", "No"], "No"),
    ):
        key = await write.settled_field(
            db_session,
            matcher_on.id,
            text,
            kind="radio",
            options=options,
            value=value,
        )
        assert key is None or not catalog.field(key).sensitive
        assert key is None
    rows = list(
        await db_session.scalars(
            select(ProfileAnswer).where(ProfileAnswer.user_id == matcher_on.id)
        )
    )
    assert rows == []


async def test_a_settled_answer_never_replaces_a_different_kept_one(
    client, db_session, matcher_on
):
    """A taught answer is kept as a catalog field's only when that field has
    nothing yet or already says the same: a different value would replace
    the user's own without the "Update your profile?" tap. The rules read
    "City of the office you're applying to" as the home city, so settling it
    would put an office's city in every later application's home city."""
    await write.set_answer(
        db_session, matcher_on.id, "address.city", "Harborview", source="you"
    )
    await write.set_answer(
        db_session, matcher_on.id, "app.how_heard", "Indeed", source="you"
    )
    await db_session.commit()
    # The same value as the kept one settles (nothing changes); a different
    # one doesn't.
    assert (
        await write.settled_field(
            db_session,
            matcher_on.id,
            HEARD,
            kind="select",
            options=None,
            value="Indeed",
        )
        == "app.how_heard"
    )
    assert (
        await write.settled_field(
            db_session,
            matcher_on.id,
            HEARD,
            kind="select",
            options=None,
            value="LinkedIn",
        )
        is None
    )
    office = "City of the office you're applying to"
    assert (await _one(db_session, matcher_on.id, office)).field_key == "address.city"
    r = await client.put(
        "/v1/users/me/custom-answers",
        json={
            "answers": [
                {
                    "question_key": "city of the office you re applying to",
                    "question_text": office,
                    "answer": "Lakeport",
                },
                {
                    "question_key": "please tell us how you heard about this opportunity",
                    "question_text": HEARD,
                    "answer": "LinkedIn",
                },
            ]
        },
    )
    assert r.status_code == 200
    r = await client.post(
        "/v1/profile/form-answers",
        headers=PASS,
        json={
            "site": "jobs.example.com",
            "items": [{"wording": office, "kind": "text", "value": "Mill Creek"}],
        },
    )
    assert r.status_code == 200
    assert r.json()["results"][0]["field_key"] != "address.city"
    city = await store.get_answer(db_session, matcher_on.id, "address.city")
    heard = await store.get_answer(db_session, matcher_on.id, "app.how_heard")
    assert city.value == "Harborview"
    assert heard.value == "Indeed"


async def test_a_forgotten_field_is_never_brought_back_by_settling(
    db_session, matcher_on
):
    await write.set_answer(
        db_session, matcher_on.id, "app.how_heard", "Indeed", source="you"
    )
    await write.forget_answer(db_session, matcher_on.id, "app.how_heard")
    await db_session.commit()
    assert (
        await write.settled_field(
            db_session,
            matcher_on.id,
            HEARD,
            kind="select",
            options=None,
            value="LinkedIn",
        )
        is None
    )
