"""Spec 085 part E, round 3: the live re-run's false clearance claim (no AI
is reached: the rules matcher only).

Lyntris (Rippling), second visit: "Do you currently hold an active U.S.
Department of Defense (DoD) security clearance?" was filled Yes. The only Yes
the user gave was on Palantir's "eligible to obtain" question, saved as the
clearance HELD (``auth.clearance``) because one pattern read every clearance
question as that field. Being eligible to obtain one is a different fact
(``auth.clearance_eligible``).
"""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.profile import catalog, match_index, matcher, store, switch, write
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileAnswer, ProfileWording

# The recorded questions (Lyntris on Rippling, Palantir on Lever).
LYNTRIS_ELIGIBLE = (
    "Do you believe you are you eligible to obtain and maintain a U.S. national "
    "security clearance?"
)
LYNTRIS_HOLD = (
    "Do you currently hold an active U.S. Department of Defense (DoD) security "
    "clearance?"
)
LYNTRIS_LEVEL = (
    "If yes, what level of U.S. Department of Defense (DoD) security clearance "
    "do you hold?"
)
PALANTIR_ELIGIBLE = "Are you eligible to obtain a U.S. security clearance?"
PALANTIR_HOLD = "Do you currently hold an active U.S. security clearance?"


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


def _q(text, kind="radio", options=("Yes", "No")):
    return Question(
        id="q",
        text=text,
        options=tuple(options),
        site="ats.rippling.com",
        kind=kind,
        attrs={},
        system=None,
        company="Lyntris",
    )


async def _one(db, user_id, text, **kw):
    (m,) = await RulesMatcher().match(db, user_id, [_q(text, **kw)])
    return m


def test_the_catalog_has_the_eligibility_field():
    f = catalog.field("auth.clearance_eligible")
    assert f is not None and f.type == "yes_no" and f.sensitive


@pytest.mark.parametrize("text", [LYNTRIS_ELIGIBLE, PALANTIR_ELIGIBLE])
async def test_an_eligibility_question_is_never_the_clearance_held(
    db_session, on, text
):
    m = await _one(db_session, on.id, text)
    assert m.field_key == "auth.clearance_eligible"
    assert m.field_key != "auth.clearance"


@pytest.mark.parametrize("text", [LYNTRIS_HOLD, PALANTIR_HOLD])
async def test_a_held_clearance_question_stays_the_clearance_held(db_session, on, text):
    m = await _one(db_session, on.id, text)
    assert m.field_key == "auth.clearance"


async def test_a_yes_typed_on_eligible_is_kept_as_eligible(db_session, on):
    """The old match named the clearance held for the eligibility box; the
    answer typed there lands on the eligibility field, and its wording never
    links to the clearance held."""
    await write.set_answer(
        db_session,
        on.id,
        "auth.clearance",
        "Yes",
        source="you",
        wording=PALANTIR_ELIGIBLE,
        site="jobs.lever.co",
    )
    await db_session.flush()
    keys = {
        a.field_key
        for a in (
            await db_session.execute(
                select(ProfileAnswer).where(ProfileAnswer.user_id == on.id)
            )
        ).scalars()
    }
    assert "auth.clearance" not in keys
    assert "auth.clearance_eligible" in keys
    links = {
        w.field_key
        for w in (
            await db_session.execute(
                select(ProfileWording).where(ProfileWording.user_id == on.id)
            )
        ).scalars()
    }
    assert "auth.clearance" not in links


async def test_an_eligibility_wording_never_links_to_the_clearance_held(db_session, on):
    row = await store.upsert_wording(
        db_session, on.id, LYNTRIS_ELIGIBLE, "auth.clearance", linked_by="you"
    )
    assert row is None
    assert not matcher.plain_link(clean_question(LYNTRIS_ELIGIBLE), "auth.clearance")


async def _old_bad_link(db, user_id):
    """The live run's data: the eligibility wording linked to the clearance
    held by a person's save (before this fix refused it), with a Yes."""
    stamp = datetime.now(UTC)
    db.add(
        ProfileWording(
            id=uuid.uuid4(),
            user_id=user_id,
            cleaned=clean_question(PALANTIR_ELIGIBLE),
            original=PALANTIR_ELIGIBLE,
            field_key="auth.clearance",
            lang="en",
            linked_by="you",
            from_form=True,
            sites_seen=["jobs.lever.co"],
            times_seen=1,
            created_at=stamp,
            updated_at=stamp,
        )
    )
    await store.save_answer(
        db,
        user_id,
        "auth.clearance",
        "Yes",
        value_text="Yes",
        source="you",
        scope="everywhere",
        company_key=None,
        saved_job_id=None,
        sensitive=True,
        confirmed=True,
    )
    await db.flush()


async def test_a_yes_learned_on_eligible_never_fills_currently_hold(db_session, on):
    """The live run's local data (cleaning it needs the owner's go): the
    clearance held says Yes only because of an eligibility wording. The
    held-clearance question is asked, never filled from it."""
    await _old_bad_link(db_session, on.id)
    for text in (LYNTRIS_HOLD, PALANTIR_HOLD):
        m = await _one(db_session, on.id, text)
        assert m.field_key == "auth.clearance"
        assert m.decision not in ("fill", "check"), text
    # And the eligibility question itself is the eligibility field's, never
    # the clearance held through the old link.
    m = await _one(db_session, on.id, PALANTIR_ELIGIBLE)
    assert m.field_key == "auth.clearance_eligible"


async def test_the_local_index_leaves_the_old_link_out(db_session, on):
    await _old_bad_link(db_session, on.id)
    index = await match_index.build(db_session, on.id)
    hit = index["wordings"].get(clean_question(PALANTIR_ELIGIBLE))
    assert not hit or hit[0] != "auth.clearance"


def test_a_level_question_is_never_eligibility():
    d = matcher.data()
    t = tuple(clean_question(LYNTRIS_LEVEL).split())
    assert "auth.clearance_eligible" not in {
        c.field_key for c in matcher.pattern_hits(t, (), d)
    }
