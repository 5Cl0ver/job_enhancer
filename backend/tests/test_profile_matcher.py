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


def _cases():
    for v in VECTORS:
        yield pytest.param(v, id=v["id"])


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
    assert len(VECTORS) == 118
    assert len({v["id"] for v in VECTORS}) == 118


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


# --- steps 4 to 8, one by one (T006) -----------------------------------------

from dataclasses import replace  # noqa: E402

from app.profile.matcher import Attributes, tokens  # noqa: E402


def _fields(cands):
    return [(c.field_key, c.score, c.layer, c.transform) for c in cands]


def test_attributes_autocomplete_and_input_type():
    d = matcher.data()
    got = matcher.attribute_hits({"autocomplete": "section-a given-name"}, None, d)
    assert _fields(got) == [("contact.first_name", 0.95, "attribute", None)]
    got = matcher.attribute_hits({"type": "tel"}, None, d)
    assert _fields(got) == [("contact.phone", 0.90, "attribute", None)]
    # Ignored tokens and odd values name nothing, and never raise.
    assert matcher.attribute_hits({"autocomplete": "off"}, None, d) == []
    assert matcher.attribute_hits({"type": ["email"], "autocomplete": 3}, None, d) == []


def test_attributes_per_hiring_system():
    d = matcher.data()
    got = matcher.attribute_hits({"automation": "formField-gender"}, "workday", d)
    assert _fields(got) == [("selfid.gender", 0.97, "attribute", None)]
    # iCIMS puts a number in front of the name: strip_prefix takes it off.
    got = matcher.attribute_hits(
        {"name": "-12_PersonProfileFields.FirstName"}, "icims", d
    )
    assert [c.field_key for c in got] == ["contact.first_name"]
    # A system's ids are only read on that system's pages.
    assert matcher.attribute_hits({"id": "first_name"}, None, d) == []
    assert matcher.attribute_hits({"id": "first_name"}, "lever", d) == []


def test_attributes_never_look_up_numbers_or_uuids():
    d = matcher.data()
    raw = d.attributes.model_dump(by_alias=True)
    raw["systems"]["greenhouse"]["id"].update(
        {
            "12345": "contact.email",
            "q-0b5e1c2a-3f4d-4e6f-8a9b-1c2d3e4f5a6b": "contact.email",
        }
    )
    d2 = replace(d, attributes=Attributes.model_validate(raw))
    for v in ("12345", "q-0b5e1c2a-3f4d-4e6f-8a9b-1c2d3e4f5a6b"):
        assert matcher.attribute_hits({"id": v}, "greenhouse", d2) == []
    assert [
        c.field_key for c in matcher.attribute_hits({"id": "email"}, "greenhouse", d2)
    ] == ["contact.email"]


def test_patterns_all_none_and_max_tokens():
    d = matcher.data()
    got = matcher.pattern_hits(tokens("First name"), (), d)
    assert ("contact.first_name", 0.92, "pattern", None) in _fields(got)
    # a 'none' item blocks the rule...
    got = matcher.pattern_hits(tokens("Reference first name"), (), d)
    assert "contact.first_name" not in [c.field_key for c in got]
    # ...and so does a wording longer than max_tokens.
    long = tokens("first name of the hiring manager who interviewed you")
    assert "contact.first_name" not in [
        c.field_key for c in matcher.pattern_hits(long, (), d)
    ]


def test_patterns_negation_guard_and_negate_rules():
    d = matcher.data()
    plain = matcher.pattern_hits(tokens("Are you willing to relocate?"), (), d)
    assert _fields(plain) == [("avail.relocate", 0.93, "pattern", None)]
    # 'not' is not covered by the plain rule: it is skipped (D28), and the
    # rule that reads the 'not' names the field with negate.
    got = matcher.pattern_hits(tokens("Are you NOT willing to relocate?"), (), d)
    assert _fields(got) == [("avail.relocate", 0.90, "pattern", "negate")]


def test_strict_fields_need_every_word_covered_with_the_company_as_filler():
    d = matcher.data()
    t = tokens("Will you require visa sponsorship to work for Larkspur?")
    assert matcher.pattern_hits(t, (), d) == []
    got = matcher.pattern_hits(t, tokens("Larkspur"), d)
    assert [c.field_key for c in got] == ["auth.sponsorship"]
    # Another company's name is not filler.
    assert matcher.pattern_hits(t, tokens("Acme"), d) == []
    # A word no item covers keeps a strict field out.
    t = tokens("Are you a naturalized U.S. citizen?")
    assert matcher.pattern_hits(t, (), d) == []


def test_near_wordings_need_the_same_pivots():
    d = matcher.data()
    mine = {
        clean_question(
            "Which team at the company would you most like to join first?"
        ): "custom.team1"
    }
    t = tokens("Which team at this company would you most like to join first?")
    got = matcher.near_hits(t, mine, d)
    assert [(c.field_key, c.layer) for c in got] == [("custom.team1", "near")]
    assert 0.75 <= got[0].score < 0.90  # weight 0.90 x the overlap
    # 'not' is a pivot: a wording that differs by it is never near.
    t = tokens("Are you NOT willing to relocate?")
    mine = {clean_question("Are you willing to relocate?"): "avail.relocate"}
    assert "avail.relocate" not in [c.field_key for c in matcher.near_hits(t, mine, d)]
    assert matcher.near_hits((), mine, d) == []


def test_near_reads_catalog_examples_and_seed_wordings():
    d = matcher.data()
    got = matcher.near_hits(
        tokens("Are you at present legally authorized to work in the United States?"),
        {},
        d,
    )
    assert all(c.layer == "near" and c.score <= 0.88 for c in got)


def test_option_sets_that_discover_name_their_field():
    d = matcher.data()
    got = matcher.option_hits(["race", "yes_no"], d)
    assert _fields(got) == [("selfid.race", 0.92, "options", None)]
    assert matcher.option_hits(["yes_no", "yes_no_long"], d) == []


async def test_attributes_fill_an_empty_wording(db_session, test_user):
    m = await _one(db_session, test_user, "", attrs={"autocomplete": "email"})
    assert (m.field_key, m.layer, m.decision) == ("contact.email", "attribute", "fill")


async def test_the_page_company_counts_only_when_sent(db_session, test_user):
    q = "Will you require visa sponsorship to work for Larkspur?"
    m = await _one(
        db_session,
        test_user,
        q,
        kind="radio",
        options=("Yes", "No"),
        company="Larkspur",
    )
    assert (m.field_key, m.layer, m.decision) == ("auth.sponsorship", "pattern", "fill")
    m = await _one(db_session, test_user, q, kind="radio", options=("Yes", "No"))
    assert (m.field_key, m.decision) == (None, "fallback")


async def test_a_pattern_rule_can_name_the_attestation_exception(db_session, test_user):
    m = await _one(
        db_session,
        test_user,
        "I consent to receive SMS updates about my application",
        kind="checkbox",
    )
    assert m.field_key == "consent.sms"


# --- steps 8 to 10 and 12 (T007) ---------------------------------------------

C = matcher.Candidate


def _decide(cands, sets=()):
    return matcher.decide(cands, list(sets), None, matcher.data(), qid="q")


def test_two_layers_agreeing_add_the_bonus():
    m = _decide(
        [C("contact.email", 0.90, "attribute"), C("contact.email", 0.92, "pattern")]
    )
    assert (m.field_key, m.layer, m.score, m.decision) == (
        "contact.email",
        "pattern",
        0.95,
        "fill",
    )
    # A near best with one other layer is no agreement...
    m = _decide([C("app.how_heard", 0.80, "near"), C("app.how_heard", 0.70, "pattern")])
    assert (m.score, m.decision) == (0.80, "check")
    # ...two non-near layers are, whatever the best one is.
    m = _decide(
        [
            C("app.how_heard", 0.80, "near"),
            C("app.how_heard", 0.70, "pattern"),
            C("app.how_heard", 0.70, "attribute"),
        ]
    )
    assert m.score == 0.83
    m = _decide(
        [C("contact.email", 0.98, "attribute"), C("contact.email", 0.97, "pattern")]
    )
    assert m.score == 0.99  # never above 0.99


def test_a_set_naming_the_field_adds_its_bonus_but_not_to_itself():
    m = _decide([C("app.how_heard", 0.84, "pattern")], ["how_heard"])
    assert (m.score, m.decision) == (0.86, "check")
    m = _decide([C("app.how_heard", 0.85, "options")], ["how_heard"])
    assert m.score == 0.85


def test_a_close_runner_up_makes_the_user_pick():
    m = _decide(
        [C("contact.email", 0.95, "attribute"), C("contact.phone", 0.92, "pattern")]
    )
    assert (m.field_key, m.decision, m.runner_up) == (
        "contact.email",
        "ask",
        "contact.phone",
    )
    m = _decide(
        [C("contact.email", 0.97, "attribute"), C("contact.phone", 0.91, "pattern")]
    )
    assert (m.decision, m.runner_up) == ("fill", None)


def test_sensitive_fields_fill_only_on_a_sure_strong_match():
    assert _decide([C("selfid.race", 0.92, "pattern")]).decision == "fill"
    assert _decide([C("selfid.race", 0.92, "options")]).decision == "ask"
    assert _decide([C("selfid.race", 0.85, "pattern")]).decision == "ask"
    m = _decide([C("selfid.race", 0.74, "pattern")])
    assert (m.field_key, m.decision) == (None, "fallback")


def test_scores_give_fill_check_or_nothing():
    assert _decide([C("contact.email", 0.90, "near")]).decision == "fill"
    assert _decide([C("contact.email", 0.75, "near")]).decision == "check"
    m = _decide([C("contact.email", 0.74, "near")])
    assert (m.field_key, m.decision) == (None, "fallback")
    assert _decide([]).decision == "fallback"


def test_negate_is_returned_only_for_yes_no_fields():
    m = _decide([C("avail.relocate", 0.93, "pattern", "negate")])
    assert m.transform == "negate"
    m = _decide([C("contact.email", 0.93, "pattern", "negate")])
    assert m.transform is None


async def test_strict_fields_are_dropped_when_the_question_names_someone_else(
    db_session, test_user
):
    m = await _one(
        db_session,
        test_user,
        "Is your spouse a U.S. citizen?",
        kind="radio",
        options=("Yes", "No"),
    )
    assert (m.field_key, m.decision) == (None, "fallback")
    # The user's own wording is exact: it is kept.
    db_session.add(
        _row(test_user.id, "Is your spouse a U.S. citizen?", "auth.citizen", "you")
    )
    await db_session.flush()
    m = await _one(
        db_session,
        test_user,
        "Is your spouse a U.S. citizen?",
        kind="radio",
        options=("Yes", "No"),
    )
    assert (m.field_key, m.layer) == ("auth.citizen", "user_wording")


async def test_hint_sensitive_marks_a_sensitive_candidate_even_if_cut(
    db_session, test_user
):
    races = (
        "American Indian or Alaska Native",
        "Asian",
        "Black or African American",
        "White",
    )
    m = await _one(
        db_session, test_user, "Please identify", kind="radio", options=races
    )
    assert (m.field_key, m.hint_sensitive) == ("selfid.race", True)
    # 'Gender' names a sensitive field that cannot live in a text box.
    m = await _one(db_session, test_user, "Gender", kind="text")
    assert (m.field_key, m.hint_sensitive) == (None, True)
    m = await _one(db_session, test_user, "Email address")
    assert m.hint_sensitive is False
    m = await _one(db_session, test_user, "Favourite colour?")
    assert m.hint_sensitive is False


# ── PR 1 review fixes ──────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "text, field",
    [
        ("Has your spouse ever been convicted of a felony?", "legal.criminal_record"),
        (
            "Has any member of your household been convicted of a crime?",
            "legal.criminal_record",
        ),
        ("Has a relative been convicted of a felony?", "legal.criminal_record"),
        ("Is your spouse a protected veteran?", "selfid.veteran"),
        ("Does your child have a disability?", "selfid.disability"),
        ("Does your spouse have a security clearance?", "auth.clearance"),
    ],
)
async def test_sensitive_fields_are_dropped_when_the_question_names_someone_else(
    db_session, test_user, text, field
):
    """D29 and D50: a question about another person never gets the user's
    own sensitive answer from a non-exact layer."""
    m = await _one(db_session, test_user, text, kind="radio", options=("Yes", "No"))
    assert m.decision not in ("fill", "check"), (m.field_key, m.layer, m.score)
    assert m.field_key != field
    assert m.hint_sensitive is True  # and never sent to the AI


async def test_a_legacy_key_hit_is_not_exact_for_a_question_about_someone_else(
    db_session, test_user
):
    """data-model 2.3 step 8: only the four exact layers are kept for a
    strict field when the question names another person."""
    from app.profile.clean import legacy_key

    text = "Is your spouse a U.S. citizen?"
    await write.set_answer(
        db_session,
        test_user.id,
        "auth.citizen",
        True,
        source="form",
        legacy_key=legacy_key(text),
    )
    m = await _one(db_session, test_user, text, kind="radio", options=("Yes", "No"))
    assert (m.field_key, m.decision) == (None, "fallback")
    # The same legacy key on a question about the user is still used.
    own = "Are you a citizen of the country you're applying in?"
    await write.set_answer(
        db_session,
        test_user.id,
        "auth.citizen",
        True,
        source="form",
        legacy_key=legacy_key(own),
    )
    m = await _one(db_session, test_user, own, kind="radio", options=("Yes", "No"))
    assert (m.field_key, m.layer) == ("auth.citizen", "legacy_key")


@pytest.mark.parametrize(
    "text",
    [
        "I agreed to a background check",
        "Agreed: I have a valid driver's license",
        "I certified I can work night shifts",
        "Acknowledged: I am willing to work weekends",
        "I verify that I have a valid driver's license",
        "I affirm I have a valid driver's license",
        "I have declared all my past employers",
        "The applicant agrees to a drug test",
        "I certify that I can work weekends",
    ],
)
async def test_attestation_reads_every_form_of_the_verbs(db_session, test_user, text):
    m = await _one(db_session, test_user, text, kind="checkbox")
    assert (m.field_key, m.decision) == ("legal.agreement", "never")


async def test_a_sensitive_custom_field_is_never_filled_on_a_near_guess(
    db_session, test_user
):
    cf = await write.create_custom_field(
        db_session,
        test_user.id,
        "Visa details",
        type="text",
        sensitive=True,
        created_from="form",
    )
    await write.link_wording(
        db_session,
        test_user.id,
        "What is your current immigration visa type and expiry details",
        cf.key,
        from_form=True,
        linked_by="you",
    )
    m = await _one(
        db_session,
        test_user,
        "What is your current immigration visa type and exact expiry details",
    )
    assert (m.field_key, m.layer) == (cf.key, "near")
    assert m.decision == "ask"
    assert m.hint_sensitive is True
    # Its own exact wording is a sure, strong match: filled as usual.
    m = await _one(
        db_session,
        test_user,
        "What is your current immigration visa type and expiry details",
    )
    assert (m.field_key, m.decision, m.hint_sensitive) == (cf.key, "fill", True)


async def test_an_offer_custom_field_is_offered_never_filled(db_session, test_user):
    """083 D19: reuse ``offer`` is only offered, never filled by itself."""
    cf = await write.create_custom_field(
        db_session, test_user.id, "Why us", type="essay", created_from="form"
    )
    assert cf.reuse == "offer"
    await write.link_wording(
        db_session,
        test_user.id,
        "Why do you want to work on our quill team",
        cf.key,
        from_form=True,
        linked_by="you",
    )
    m = await _one(db_session, test_user, "Why do you want to work on our quill team")
    assert (m.field_key, m.layer, m.decision) == (cf.key, "user_wording", "ask")


@pytest.mark.parametrize(
    "text, options, field",
    [
        ("Gender", ("Male", "Female", "Decline to self-identify"), "selfid.gender"),
        (
            "Veteran status",
            (
                "I am a protected veteran",
                "I am not a protected veteran",
                "I don't wish to answer",
            ),
            "selfid.veteran",
        ),
    ],
)
async def test_no_kind_with_choices_is_read_as_a_select(
    db_session, test_user, text, options, field
):
    """A 083-shaped question sends no kind: with choices it is a select, as
    ExactMatcher matched it (contracts/api.md section 2)."""
    q = Question("q", text, options=options)
    assert q.kind == "select"
    assert Question("q", text).kind == "text"
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    assert (m.field_key, m.decision) == (field, "fill")


# --- PR 1 review (Notes from the build) ---------------------------------------


def test_the_negation_words_are_cleaned_like_the_question():
    """The guard compares cleaned tokens, so its words are cleaned too:
    "unwilling" is "unwill", "unauthorized" is "unauthoriz"."""
    d = matcher.data()
    assert {"unwill", "unauthoriz", "not", "without"} <= d.negation
    assert "unwilling" not in d.negation


@pytest.mark.parametrize(
    "text, field",
    [
        ("Are you unwilling to travel?", "avail.travel"),
        ("Are you unwilling to undergo a background check?", "legal.background_check"),
        ("Are you unwilling to take a drug test?", "legal.drug_test"),
        ("Are you unauthorized to work in the United States?", "auth.authorized"),
        ("Are you unauthorized to work in the US?", "auth.authorized"),
    ],
)
async def test_an_unread_negation_word_never_fills_the_plain_answer(
    db_session, test_user, text, field
):
    t = matcher.tokens(text)
    assert all(c.transform for c in matcher.pattern_hits(t, (), matcher.data()))
    m = await _one(db_session, test_user, text, kind="radio", options=("Yes", "No"))
    plain_fill = (
        m.field_key == field and m.decision in {"fill", "check"} and not m.transform
    )
    assert not plain_fill, m


def test_weak_candidates_name_no_field_whatever_the_runner_up():
    """Step 10 applies the 0.75 floor first: two weak guesses are no
    question for the user. A never field wins at any score: a weak guess at
    it is still never filled, by any path (the legacy layer included)."""
    m = _decide([C("contact.email", 0.55, "near"), C("contact.phone", 0.53, "near")])
    assert (m.field_key, m.decision, m.runner_up) == (None, "fallback", None)
    for key in (matcher.ATTEST_FIELD, "app.cover_letter"):
        m = _decide([C(key, 0.60, "near")])
        assert (m.field_key, m.decision) == (key, "never"), key
        m = _decide([C(key, 0.60, "near"), C("contact.email", 0.58, "near")])
        assert (m.field_key, m.decision, m.runner_up) == (key, "never", None)
    m = _decide([C(matcher.ATTEST_FIELD, 0.80, "near")])
    assert (m.field_key, m.decision) == (matcher.ATTEST_FIELD, "never")
    # A runner-up still counts once the best clears the floor, even if the
    # runner-up itself is below it.
    m = _decide([C("contact.email", 0.78, "near"), C("contact.phone", 0.74, "near")])
    assert (m.decision, m.runner_up) == ("ask", "contact.phone")


@pytest.mark.parametrize(
    "text, field, negated",
    [
        ("Are you under 18?", "age.over_18", True),
        ("Are you a non-US citizen?", "auth.citizen", True),
        (
            "Are you unwilling to undergo a background check?",
            "legal.background_check",
            True,
        ),
        # A choice field has no opposite to fill.
        ("Are you unwilling to travel?", "avail.travel", False),
        ("Will you not require sponsorship?", "auth.sponsorship", True),
        ("Are you over 18?", "age.over_18", False),
        (
            "Are you willing to undergo a background check?",
            "legal.background_check",
            False,
        ),
        # The catalog's own example holds "without" and is plain by review.
        ("Can you work without restriction?", "auth.unrestricted", False),
        ("Are you under 18?", "contact.first_name", False),  # not a yes/no field
        # A negation word that doesn't turn this field over (re-check of
        # f5f2a106): plain links, kept as 083 keeps them.
        (
            "Are you permitted to work in the U.S. without restriction?",
            "auth.authorized",
            False,
        ),
        ("Are you able to work without visa sponsorship?", "auth.authorized", False),
        ("Are you able to work without visa sponsorship?", "auth.sponsorship", True),
        (
            "Are you legally eligible to work in the US without sponsorship?",
            "auth.authorized",
            False,
        ),
        ("Can you work in the US without restriction?", "auth.authorized", False),
        (
            "Have you ever been convicted of a felony? A conviction will not "
            "automatically disqualify you.",
            "legal.criminal_record",
            False,
        ),
        (
            "Are you authorized to work in the United States? (Answering no will "
            "not disqualify you)",
            "auth.authorized",
            False,
        ),
        ("Are you at least 18 years old? (no minors)", "age.over_18", False),
        ("You don't need sponsorship?", "auth.sponsorship", True),
        ("Do you not need sponsorship?", "auth.sponsorship", True),
    ],
)
def test_negated_wordings(text, field, negated):
    assert matcher.negated(clean_question(text), field) is negated
    assert matcher.plain_link(clean_question(text), field) is not negated


async def test_a_plain_link_that_reads_the_opposite_is_never_an_exact_fill(
    db_session, test_user
):
    """A link made before the guard (or by hand): "Are you under 18?" to
    over 18. The exact layers leave it out, so the pattern layer decides,
    with its transform; the same for a shared row."""
    db_session.add(_row(test_user.id, "Are you under 18?", "age.over_18", "you"))
    db_session.add(
        _row(
            None, "Are you unwilling to take a drug test?", "legal.drug_test", "shared"
        )
    )
    await db_session.flush()
    m = await _one(
        db_session, test_user, "Are you under 18?", kind="radio", options=("Yes", "No")
    )
    assert (m.field_key, m.layer, m.transform) == ("age.over_18", "pattern", "negate")
    m = await _one(
        db_session,
        test_user,
        "Are you unwilling to take a drug test?",
        kind="radio",
        options=("Yes", "No"),
    )
    assert not (m.field_key == "legal.drug_test" and m.transform is None), m
    assert m.layer != "shared_wording"


def test_contractions_are_negation_words():
    """ "cannot", "can't" and "don't" (cleaned "can t", "don t") are read by
    the guard; "can" alone is not a negation word."""
    d = matcher.data()
    t = matcher.tokens("You don't need sponsorship?")
    assert "sponsor" in t
    plain = [c for c in matcher.pattern_hits(t, (), d) if c.transform is None]
    assert not any(c.field_key == "auth.sponsorship" for c in plain)
    t = matcher.tokens("Can you work in the US without restriction?")
    assert any(
        c.field_key == "auth.unrestricted" for c in matcher.pattern_hits(t, (), d)
    )
    assert "cannot" in d.negation and "can" not in d.negation


@pytest.mark.parametrize(
    "text, field",
    [
        ("Is there any reason you cannot work in the US?", "auth.authorized"),
        ("You don't need sponsorship?", "auth.sponsorship"),
        ("You can't relocate?", "avail.relocate"),
    ],
)
async def test_contractions_never_fill_the_plain_answer(
    db_session, test_user, text, field
):
    m = await _one(db_session, test_user, text, kind="radio", options=("Yes", "No"))
    plain_fill = (
        m.field_key == field and m.decision in {"fill", "check"} and not m.transform
    )
    assert not plain_fill, m


@pytest.mark.parametrize(
    "text, field, negated",
    [
        # Reversals no plain rule reads, even with the negation taken out:
        # caught by the field's own words (re-check of 41090147).
        ("Are you ineligible to work in the US?", "auth.authorized", True),
        ("Is there any reason you cannot work in the US?", "auth.authorized", True),
        (
            "Are you able to start work without the company sponsoring a visa?",
            "auth.sponsorship",
            True,
        ),
        ("Can you work here without a visa?", "auth.sponsorship", True),
        # Disclaimers stay plain.
        (
            "Are you authorized to work in the US? We cannot sponsor",
            "auth.authorized",
            False,
        ),
        (
            "Are you authorized to work in the US? Not required for remote roles",
            "auth.authorized",
            False,
        ),
        (
            "Are you eligible to work in the US? (We do not sponsor visas)",
            "auth.authorized",
            False,
        ),
        ("Will you require sponsorship? If no, skip", "auth.sponsorship", False),
        ("Will you need sponsorship? Do not include OPT", "auth.sponsorship", False),
        ("Are you over 18? Not applicable to interns", "age.over_18", False),
        (
            "Are you willing to relocate? No relocation assistance provided",
            "avail.relocate",
            False,
        ),
        ("Are you able to pass a drug test? If not, explain", "legal.drug_test", False),
    ],
)
def test_negated_by_the_fields_own_words(text, field, negated):
    assert matcher.negated(clean_question(text), field) is negated


def test_no_plain_bank_item_is_refused_as_a_link():
    """Every yes/no bank item that doesn't turn its meaning around (no
    ``right``) and that the matcher doesn't read under ``negate`` stays a
    plain link."""
    import json as _json

    from tests.test_profile_matcher_bank import MEANING

    root = Path(__file__).parents[2] / "extension" / "test" / "questions"
    bank = _json.loads((root / "public-bank.json").read_text("utf-8"))["items"]
    res = _json.loads((root / "resolve_084.json").read_text("utf-8"))["answers"]
    wrong = []
    for it in bank:
        field = MEANING.get(it["meaning"])
        f = matcher.catalog.field(field) if field else None
        if f is None or f.type != "yes_no" or "right" in it:
            continue
        if res.get(it["id"], {}).get("transform") == "negate":
            continue
        if matcher.negated(clean_question(it["question"]), field):
            wrong.append((it["id"], it["question"]))
    assert wrong == []
