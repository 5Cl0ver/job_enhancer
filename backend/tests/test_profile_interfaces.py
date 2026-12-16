"""The interfaces later steps plug into (spec 083, T010, contracts 5)."""

import logging

from app.profile import interfaces, write
from app.profile.interfaces import ExactMatcher, NullSuggester, Question


async def test_exact_matcher_layers(db_session, test_user):
    uid = test_user.id
    await write.link_wording(
        db_session,
        uid,
        "Your tenure in the field",
        "exp.years_total",
        from_form=True,
        linked_by="form",
    )
    await write.set_answer(
        db_session,
        uid,
        "app.how_heard",
        "LinkedIn",
        source="form",
        legacy_key="where did you find this posting",
    )
    qs = [
        Question(id="a", text="Your tenure in the field?"),
        Question(id="b", text="What is your age?"),
        Question(id="c", text="Where did you find this posting"),
        Question(id="d", text="Favourite colour of the office?"),
    ]
    got = {m.id: m for m in await ExactMatcher().match(db_session, uid, qs)}
    assert (got["a"].field_key, got["a"].layer) == ("exp.years_total", "user_wording")
    assert (got["b"].field_key, got["b"].layer) == ("age.years", "catalog_example")
    assert (got["c"].field_key, got["c"].layer) == ("app.how_heard", "legacy_key")
    assert got["d"].field_key is None and got["d"].layer is None
    assert all(m.score in (0.0, 1.0) for m in got.values())


async def test_null_suggester_never_suggests():
    assert await NullSuggester().suggest("What is your age?", [], ["age.years"]) is None


async def test_may_suggest_guards_sensitive_and_never_sent():
    assert not interfaces.may_suggest(
        "Are you a protected veteran?", [], "selfid.veteran"
    )
    assert interfaces.may_suggest("How many years with Python?", [], "exp.years_total")


async def test_emit_only_logs(db_session, test_user, caplog):
    with caplog.at_level(logging.DEBUG, logger="app.profile.interfaces"):
        await interfaces.emit(db_session, test_user.id, "answer_saved", {"field": "x"})
    assert "answer_saved" in caplog.text


# --- spec 084, T003: the widened shapes (contracts/api.md 1.1) -------------


def test_question_gains_kind_attrs_system_company_with_defaults():
    q = Question(id="1", text="Email")
    assert (q.kind, q.attrs, q.system, q.company) == ("text", {}, None, None)
    q = Question(
        "2",
        "Email",
        kind="select",
        attrs={"type": "email"},
        system="greenhouse",
        company="Larkspur",
    )
    assert (q.kind, q.attrs["type"], q.system, q.company) == (
        "select",
        "email",
        "greenhouse",
        "Larkspur",
    )


def test_question_reads_page_attrs_as_attrs_when_attrs_is_empty():
    q = Question("1", "Email", page_attrs={"autocomplete": "email"})
    assert q.attrs == {"autocomplete": "email"}
    q = Question("1", "Email", page_attrs={"type": "tel"}, attrs={"type": "email"})
    assert q.attrs == {"type": "email"}


def test_match_gains_decision_and_friends_with_defaults():
    from app.profile.interfaces import Match

    m = Match("1", None, None, 0.0)
    assert m.decision == "fallback"
    assert (m.transform, m.runner_up, m.ai, m.hint_sensitive) == (
        None,
        None,
        None,
        False,
    )


def test_literals_name_every_layer_decision_and_ai_status():
    from typing import get_args

    assert set(get_args(interfaces.Layer)) == {
        "user_wording",
        "shared_wording",
        "catalog_example",
        "seed_wording",
        "legacy_key",
        "attribute",
        "pattern",
        "near",
        "options",
        "ai",
    }
    assert set(get_args(interfaces.Decision)) == {
        "fill",
        "check",
        "ask",
        "never",
        "fallback",
        "unknown",
    }
    assert set(get_args(interfaces.AiStatus)) == {
        "off",
        "used",
        "cache",
        "busy",
        "cap",
        "timeout",
        "failed",
        "refused",
    }


async def test_exact_matcher_decides_fill_for_a_hit_and_fallback_otherwise(
    db_session, test_user
):
    qs = [Question("a", "What is your age?"), Question("b", "Favourite colour?")]
    got = {m.id: m for m in await ExactMatcher().match(db_session, test_user.id, qs)}
    assert (got["a"].decision, got["a"].score) == ("fill", 1.0)
    assert (got["b"].decision, got["b"].field_key) == ("fallback", None)


async def test_null_suggester_suggest_many_says_off_for_every_item(
    db_session, test_user
):
    from app.profile.interfaces import Suggestion

    got = await NullSuggester().suggest_many(
        db_session, test_user, [("Q one", []), ("Q two", ["Yes", "No"])], ["age.years"]
    )
    assert got == [
        Suggestion(1, None, False, "off"),
        Suggestion(2, None, False, "off"),
    ]
