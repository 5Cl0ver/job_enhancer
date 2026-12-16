"""The rules matcher against its specification (spec 084, T004;
data-model section 2; research D46).

``tests/data/match_vectors.json`` is a byte copy of the spec's
``data/match_vectors.json`` (``test_profile_matcher_data`` checks it). Each
case gives a question (wording, box kind, choices, attributes, hiring system,
the page's company, the user's and shared wordings) and what the matcher must
say. Never edit a vector to make this pass: ``tools/proto.py`` settles what
the spec means, and a vector that still looks wrong goes to the owner
(research.md, "Notes from the build").
"""

import json
import uuid
from pathlib import Path

import pytest

from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileWording

VECTORS = json.loads(
    (Path(__file__).parent / "data" / "match_vectors.json").read_text("utf-8")
)["vectors"]

# TEMPORARY SCAFFOLD (T004/T005 → removed by the agent that lands T006/T007).
# T005 builds steps 0 to 3 only (attestation, option sets, the fit check and
# the exact tables). The cases whose expected layer comes from a step not
# built yet are expected to fail until then, keyed by the expected layer and
# nothing else, so no case can hide behind this list by id. strict=False lets
# a case that already passes stay green. Delete NOT_BUILT_YET and its use in
# _cases() once steps 4 to 10 land (T006, T007): every vector must then pass
# with no mark at all.
NOT_BUILT_YET = {"attribute", "pattern", "near", "options"}


def _cases():
    for v in VECTORS:
        marks = []
        if v["expect"].get("layer") in NOT_BUILT_YET:
            marks.append(
                pytest.mark.xfail(
                    reason=f"layer {v['expect']['layer']} lands in T006/T007",
                    strict=False,
                )
            )
        yield pytest.param(v, id=v["id"], marks=marks)


async def _wordings(db, user_id, vector) -> None:
    """The case's own and shared wordings, as rows (083's table)."""
    for text, key in (vector.get("user_wordings") or {}).items():
        db.add(_row(user_id, text, key, "you"))
    for text, key in (vector.get("shared_wordings") or {}).items():
        db.add(_row(None, text, key, "shared"))
    await db.flush()


def _row(user_id, text, key, linked_by) -> ProfileWording:
    return ProfileWording(
        id=uuid.uuid4(),
        user_id=user_id,
        cleaned=clean_question(text),
        original=text,
        field_key=key,
        linked_by=linked_by,
        from_form=True,
        people=3 if user_id is None else None,
    )


def _question(v) -> Question:
    return Question(
        id=v["id"],
        text=v.get("question", ""),
        options=tuple(v.get("options") or ()),
        kind=v.get("kind", "text"),
        attrs=dict(v.get("attrs") or {}),
        system=v.get("system"),
        company=v.get("company"),
    )


@pytest.mark.parametrize("v", _cases())
async def test_vector(db_session, test_user, v):
    await _wordings(db_session, test_user.id, v)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_question(v)])
    exp = v["expect"]
    got = {
        "field_key": m.field_key,
        "decision": m.decision,
        "layer": m.layer,
        "transform": m.transform,
    }
    # A key missing from ``expect`` is not checked, except that a negation
    # nobody asked for is always wrong (the most harmful fill there is, D28;
    # tools/proto.py checks the same).
    want = {k: exp[k] for k in got if k in exp}
    if got["transform"] is not None:
        want.setdefault("transform", None)
    assert {k: got[k] for k in want} == want, v.get("note", "")


def test_every_vector_is_here():
    assert len(VECTORS) == 112
    assert len({v["id"] for v in VECTORS}) == 112


# --- steps 0 to 3, one by one (T005) -----------------------------------------

from app.profile import matcher, write  # noqa: E402


def test_option_sets_drop_placeholders_and_declines():
    d = matcher.data()
    # Plain Yes and No are both sets: each label also starts with yes or no.
    assert matcher.option_sets(["Select...", "Yes", "No"], d) == [
        "yes_no",
        "yes_no_long",
    ]
    assert "yes_no" in matcher.option_sets(["Yes", "No", "Decline to answer"], d)
    assert matcher.option_sets(["Select...", "Decline to answer"], d) == []
    assert matcher.option_sets([], d) == []


def test_option_sets_long_yes_no_and_minimums():
    d = matcher.data()
    got = matcher.option_sets(["Yes, I am authorized", "No, I am not"], d)
    assert "yes_no_long" in got and "yes_no" not in got
    assert matcher.option_sets(["Yes"], d) == []  # below every set's min


def test_fits_by_box_kind_and_vetoes():
    d = matcher.data()
    assert matcher.fits("contact.first_name", "text", [], None, d)
    assert not matcher.fits("contact.first_name", "file", [], None, d)
    assert not matcher.fits("selfid.gender", "text", [], None, d)  # D27
    assert not matcher.fits("address.state", "select", ["yes_no"], None, d)
    assert not matcher.fits("selfid.gender", "radio", ["yes_no"], None, d)
    assert matcher.fits("consent.sms", "checkbox", [], None, d)  # its own list


def test_fits_skips_never_fields_and_custom_fields():
    d = matcher.data()
    assert matcher.fits(matcher.ATTEST_FIELD, "file", ["yes_no"], None, d)
    assert matcher.fits("custom.ab12cd34", "file", ["us_states"], None, d)


async def _one(db, user, text, **kw):
    (m,) = await RulesMatcher().match(db, user.id, [Question("q", text, **kw)])
    return m


async def test_attestation_comes_first(db_session, test_user):
    m = await _one(db_session, test_user, "I agree to the terms", kind="checkbox")
    assert (m.field_key, m.layer, m.score, m.decision) == (
        "legal.agreement",
        "pattern",
        0.97,
        "never",
    )
    # A user's own wording doesn't beat it...
    db_session.add(_row(test_user.id, "I confirm my email", "contact.email", "you"))
    await db_session.flush()
    m = await _one(db_session, test_user, "I confirm my email", kind="checkbox")
    assert (m.field_key, m.decision) == ("legal.agreement", "never")
    # ...and the same words in a text box are not a statement to make.
    m = await _one(db_session, test_user, "I confirm my email", kind="text")
    assert (m.field_key, m.layer) == ("contact.email", "user_wording")


async def test_text_message_consent_is_the_one_exception(db_session, test_user):
    m = await _one(
        db_session,
        test_user,
        "Do you consent to receive text messages?",
        kind="checkbox",
    )
    assert (m.field_key, m.layer, m.decision) == (
        "consent.sms",
        "catalog_example",
        "fill",
    )


async def test_exact_layers_in_order_with_their_scores(db_session, test_user):
    db_session.add(_row(None, "Forename", "contact.preferred_name", "shared"))
    db_session.add(_row(test_user.id, "How old are you?", "exp.years_total", "you"))
    await db_session.flush()
    m = await _one(db_session, test_user, "How old are you?")  # beats the catalog
    assert (m.field_key, m.layer, m.score) == ("exp.years_total", "user_wording", 1.0)
    m = await _one(db_session, test_user, "Forename")  # shared beats seed
    assert (m.field_key, m.layer, m.score) == (
        "contact.preferred_name",
        "shared_wording",
        0.97,
    )
    m = await _one(db_session, test_user, "Email address")
    assert (m.field_key, m.layer, m.score) == ("contact.email", "catalog_example", 0.97)
    m = await _one(db_session, test_user, "Surname / family name")
    assert (m.field_key, m.layer, m.score) == (
        "contact.last_name",
        "seed_wording",
        0.96,
    )


async def test_legacy_key_layer(db_session, test_user):
    await write.set_answer(
        db_session,
        test_user.id,
        "app.how_heard",
        "LinkedIn",
        source="form",
        legacy_key="where did you find this posting",
    )
    m = await _one(db_session, test_user, "Where did you find this posting")
    assert (m.field_key, m.layer, m.score, m.decision) == (
        "app.how_heard",
        "legacy_key",
        0.95,
        "fill",
    )
    m = await _one(db_session, test_user, "@requires_sponsorship", kind="radio")
    assert (m.field_key, m.layer) == ("auth.sponsorship", "legacy_key")


async def test_an_exact_hit_that_does_not_fit_is_not_used(db_session, test_user):
    m = await _one(db_session, test_user, "How old are you?", kind="file")
    assert (m.field_key, m.decision) == (None, "unknown")
    m = await _one(db_session, test_user, "Gender", kind="text")
    assert (m.field_key, m.decision) == (None, "fallback")


async def test_a_never_field_is_recognised_and_never_filled(db_session, test_user):
    m = await _one(db_session, test_user, "Signature", kind="text")
    assert (m.field_key, m.decision) == ("legal.agreement", "never")


async def test_empty_wording_and_file_boxes_are_unknown(db_session, test_user):
    assert (await _one(db_session, test_user, "")).decision == "unknown"
    assert (await _one(db_session, test_user, "Résumé", kind="file")).decision == (
        "unknown"
    )
    assert (await _one(db_session, test_user, "Favourite colour?")).decision == (
        "fallback"
    )


async def test_many_questions_in_one_call_keep_their_order(db_session, test_user):
    qs = [
        Question("a", "How old are you?"),
        Question("b", "Favourite colour?"),
        Question("c", "Forename"),
    ]
    got = await RulesMatcher().match(db_session, test_user.id, qs)
    assert [m.id for m in got] == ["a", "b", "c"]
    assert [m.field_key for m in got] == ["age.years", None, "contact.first_name"]


async def test_a_strange_question_never_raises(
    db_session, test_user, monkeypatch, caplog
):
    def boom(*a, **k):
        raise RuntimeError("bad data")

    monkeypatch.setattr(matcher, "option_sets", boom)
    with caplog.at_level("WARNING", logger="app.profile.matcher"):
        m = await _one(db_session, test_user, "Secret wording 42")
    assert (m.field_key, m.decision, m.layer) == (None, "fallback", None)
    assert "Secret wording" not in caplog.text
    assert "question q" in caplog.text
