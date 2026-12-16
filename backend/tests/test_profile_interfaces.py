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
