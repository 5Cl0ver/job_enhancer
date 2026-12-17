"""Spec 085 part E, round 2: what the live re-run still found (no AI is
reached: the rules matcher and the AI's answers handed in by hand).

- A whole list (skills, certifications) never answers a question asking for
  one thing ("What is your primary programming language and/or
  framework?", GitLab), from any layer but the catalog's and seed's own
  wordings, and the AI's list answer to a question that asks for no list is
  only offered (``ask``), never filled to check.
- A site's own job search box ("Start your job search here", iCIMS) is never
  imported as a question with an answer.
"""

from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.models.custom_answer import CustomAnswer
from app.profile import matcher, migrate, store, suggest, switch
from app.profile.clean import clean_question
from app.profile.interfaces import Match, Question, Suggestion
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileAnswer, ProfileCustomField

PRIMARY = "What is your primary programming language and/or framework?"


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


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


def _words(text):
    return clean_question(text).split()


# ── a list for one thing ─────────────────────────────────────────────────
@pytest.mark.parametrize(
    "text",
    [
        PRIMARY,
        "What is your main programming language?",
        "What is your favorite framework?",
        "Which one tool do you use most?",
        "What is your strongest skill?",
    ],
)
def test_a_list_never_answers_a_question_asking_for_one_thing(text):
    assert matcher.list_for_experience("exp.skills", _words(text)) is True
    assert matcher.list_for_experience("exp.certifications", _words(text)) is True
    assert matcher.ai_keeps(_q(text), "exp.skills") is False


def test_a_list_question_and_a_plain_field_are_untouched():
    for text in ("Skills", "List your skills", "Which certifications do you hold?"):
        assert matcher.list_for_experience("exp.skills", _words(text)) is False
    # Not a list field: the rule never applies.
    assert matcher.list_for_experience("contact.full_name", _words(PRIMARY)) is False


async def test_even_the_users_own_link_never_fills_it(db_session, on):
    # The laundered kind of row, made trusted by hand.
    await store.upsert_wording(
        db_session, on.id, PRIMARY, "exp.skills", linked_by="you"
    )
    (m,) = await RulesMatcher().match(db_session, on.id, [_q(PRIMARY)])
    assert m.field_key != "exp.skills" and m.decision not in {"fill", "check"}


def _ai(text, key="exp.skills", sure=True):
    q = _q(text)
    m = Match(q.id, None, None, 0.0, decision="fallback")
    return suggest._ai_match(q, m, Suggestion(1, key, sure, "used"))


def test_the_ais_list_answer_is_only_offered_unless_a_list_is_asked():
    # Asking for one thing: refused outright (left at fallback, today's path).
    assert _ai(PRIMARY).decision == "fallback"
    # No list asked ("Anything else we should know about your background?"): offered.
    m = _ai("Tell us about your background")
    assert (m.field_key, m.decision) == ("exp.skills", "ask")
    # A list asked: offered too, at the sure score (087 FR-14: an AI answer
    # is never "please check" any more, only offered).
    m = _ai("Please list your technical skills")
    assert (m.field_key, m.decision, m.score) == ("exp.skills", "ask", 0.8)
    # Any other field: offered, never checked (087).
    m = _ai("Website", key="links.portfolio")
    assert m.decision == "ask"


# ── a site's own job search box ──────────────────────────────────────────
@pytest.mark.parametrize(
    "wording,search",
    [
        ("Start your job search here", True),
        ("Search jobs", True),
        ("Keywords", True),
        ("Job search", True),
        ("How long have you been on your job search?", False),
        ("Which job search website did you use?", False),
        ("Describe your research interests", False),
        (None, False),
    ],
)
def test_site_search_wordings(wording, search):
    assert migrate.site_search(wording) is search


async def test_the_import_never_keeps_a_search_box_answer(db_session, test_user):
    """The live run's Hyland page: an old answer typed into another site's
    iCIMS search box came back as a custom field and filled this one."""
    for key, text, answer in (
        ("start your job search here", "Start your job search here", "analyst"),
        ("favorite color", "What is your favorite color?", "Teal"),
    ):
        db_session.add(
            CustomAnswer(
                user_id=test_user.id,
                question_key=key,
                question_text=text,
                answer=answer,
                updated_at=datetime(2026, 6, 1, tzinfo=UTC),
            )
        )
    await db_session.commit()
    run = await migrate.run_user(db_session, test_user, "apply")
    assert run.error is None and run.counts["skipped_junk"] == 1
    labels = {
        cf.label
        for cf in await db_session.scalars(
            select(ProfileCustomField).where(ProfileCustomField.user_id == test_user.id)
        )
    }
    assert "Start your job search here" not in labels
    values = {
        a.value
        for a in await db_session.scalars(
            select(ProfileAnswer).where(ProfileAnswer.user_id == test_user.id)
        )
    }
    assert "analyst" not in values and "Teal" in values
