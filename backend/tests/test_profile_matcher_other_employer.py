"""Questions about OTHER employers never fill a "this company" field
(spec 085, open item O3).

"Have you ever worked for a competitor before?" read as
``app.worked_here_before`` at 0.95 (fill): once the matcher is on, the
user's "worked here before" answer would land in a competitor question, a
wrong fill. The four "this company" fields (worked here before, applied
here before, relatives here, referred by) must stay silent when the
question is about someone else (a competitor, a client, an agency, another
company, a government, a nonprofit, a startup...); fallback, unknown or ask
is fine. The real ones still fill.

Worked here, applied here and relatives here fill from a rule, a near
wording, a shared wording or a legacy key only when the question's own
sentence points at this company (an anchor: here, us, our company, this
company / agency / organization, the page's company). "Have you ever worked
for a nonprofit before?" has none. An anchor that only qualifies someone
else ("a competitor of Larkspur", "a client of ours", "a Larkspur vendor",
"Larkspur's clients") is no anchor. Referred by is about this application by
nature, so it only needs no other employer named ("referred by a recruiting
agency"). An anchor wins over another employer named after it ("Have you
worked for Larkspur, including through a staffing agency?").
"""

import json
import shutil
import uuid

import pytest

from app.profile import match_index
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import DATA_DIR, DataError, RulesMatcher, ai_keeps, load
from app.profile.models import ProfileWording

COMPANY = "Larkspur"
HERE_FIELDS = {
    "app.worked_here_before",
    "app.applied_before",
    "app.relatives_here",
    "app.referred_by",
}

# Questions about another employer: none of them may fill a "here" field.
OTHERS = [
    "Have you ever worked for a competitor before?",
    "Have you worked for a competitor before?",
    "Have you ever worked for a competitor or client of ours?",
    "Have you ever been employed by a competitor of Larkspur?",
    "Have you worked for a government agency before?",
    "Have you previously worked for a government agency?",
    "Have you worked for a staffing agency?",
    "Have you ever worked for a staffing agency before?",
    "Have you previously worked for another company in this industry?",
    "Have you ever worked for a client of Larkspur?",
    "Have you ever worked for a vendor or supplier of Larkspur before?",
    "Have you previously been employed by a competitor?",
    "Have you previously applied to any other positions?",
    "Have you applied to other companies before?",
    "Do you have relatives working for a competitor?",
    "Do you have any relatives employed by a competitor or vendor?",
    "Were you referred by a recruiting agency?",
    "Were you referred by a staffing agency?",
    "Were you referred by a recruiter from an agency?",
    # No anchor: the question never says the employer is this company
    # (review of PR #252).
    "Have you ever worked for a nonprofit before?",
    "Have you ever worked for a startup before?",
    "Have you ever worked for a hospital before?",
    "Have you ever worked for a contractor before?",
    "Have you previously worked for a partner company?",
    "Have you ever worked for a rival firm before?",
    "Have you ever worked for a law firm before?",
    "Have you ever worked for a bank before?",
    "Have you ever worked for a university before?",
    "Have you ever worked for a consulting firm before?",
    "Have you ever worked for a Fortune 500 company before?",
    "Have you ever worked in a competitive environment before?",
    "Have you worked remotely before?",
    "Have you previously worked in the US?",
    "Have you ever worked with Python before?",
    "Have you ever applied for U.S. citizenship?",
    "Have you ever applied for a security clearance before?",
    "Do you have relatives in the military?",
    "Have you worked for a nonprofit before? If so, describe it here.",
    "Larkspur is an equal opportunity employer. Have you worked for a competitor?",
    "Have you ever been employed by Acme Corp?",
    # An anchor that only qualifies someone else.
    "Have you ever worked for a subsidiary of Larkspur?",
    "Have you ever worked for a contractor of Larkspur?",
    "Have you ever worked for one of Larkspur's clients?",
    "Have you ever worked for a Larkspur competitor?",
]

# The real ones: each still fills its field.
HERE = [
    ("Have you worked for Larkspur before?", "app.worked_here_before"),
    ("Have you ever been employed by us?", "app.worked_here_before"),
    ("Have you previously worked here?", "app.worked_here_before"),
    ("Have you ever worked for us before?", "app.worked_here_before"),
    ("Have you previously worked for this company?", "app.worked_here_before"),
    ("Have you applied to Larkspur before?", "app.applied_before"),
    ("Have you applied here before?", "app.applied_before"),
    ("Do you have relatives working at this company?", "app.relatives_here"),
    ("Do you have any relatives currently employed by Larkspur?", "app.relatives_here"),
    ("Were you referred by an employee?", "app.referred_by"),
    # A here anchor wins over another employer named after it (review of
    # PR #252: these filled on main).
    (
        "Have you ever worked for Larkspur as an employee, contractor, or "
        "through a staffing agency?",
        "app.worked_here_before",
    ),
    (
        "Have you previously worked for Larkspur, including as a contractor "
        "through an agency?",
        "app.worked_here_before",
    ),
    ("Have you previously worked for this agency?", "app.worked_here_before"),
    ("Have you ever been employed by this agency before?", "app.worked_here_before"),
    (
        "Have you ever worked for Larkspur under any other name?",
        "app.worked_here_before",
    ),
    (
        "Have you previously worked for Larkspur or any of its clients?",
        "app.worked_here_before",
    ),
    ("Have you ever been an employee of Larkspur?", "app.worked_here_before"),
    (
        "Have you previously worked here? If yes, list the dates.",
        "app.worked_here_before",
    ),
    ("Have you ever applied to this company before?", "app.applied_before"),
    ("Do you have any relatives who work here?", "app.relatives_here"),
    ("Do you have family members employed by the company?", "app.relatives_here"),
    # No anchor, but these short ones only ever mean this company: seed
    # wordings, read by a person.
    ("Have you applied before?", "app.applied_before"),
    ("Have you ever applied before?", "app.applied_before"),
    ("Have you previously applied?", "app.applied_before"),
]

# With no company sent, a name right after "for", "by", "at" or "to" stands
# for the page's company (the form names its own); a plain noun never does.
NO_COMPANY_HERE = [
    ("Have you previously worked for Acme?", "app.worked_here_before"),
    ("Do you have any relatives currently employed by Acme?", "app.relatives_here"),
    ("Have you ever applied to Acme before?", "app.applied_before"),
]
NO_COMPANY_OTHERS = [
    "Have you ever worked for a nonprofit before?",
    "Have you ever applied for U.S. citizenship?",
    "Have you ever worked with Python before?",
    "Have you previously worked in Canada?",
    "Have you ever worked for a Fortune 500 company before?",
    "Have you ever worked for an Acme competitor?",
    "Have you ever worked for one of Acme's clients?",
]

# Referred by is a text box: about this application unless another employer
# is named.
REFERRED_HERE = [
    "Were you referred by an employee?",
    "Who referred you to this position?",
    "Were you referred by a current employee? If so, who?",
]
REFERRED_ELSEWHERE = [
    "Were you referred by a recruiting agency? If so, which one?",
    "Which staffing agency referred you?",
]


def _q(i: int, text: str, company: str = COMPANY) -> Question:
    return Question(
        id=f"q{i}",
        text=text,
        options=("Yes", "No"),
        kind="radio",
        company=company,
    )


def _text(text: str) -> Question:
    return Question(id="q0", text=text, kind="text", company=COMPANY)


def _shared(text: str, field_key: str) -> ProfileWording:
    return ProfileWording(
        id=uuid.uuid4(),
        user_id=None,
        cleaned=clean_question(text),
        original=text,
        field_key=field_key,
        linked_by="shared",
        from_form=True,
        people=3,
    )


@pytest.mark.parametrize("text", OTHERS)
async def test_another_employer_never_fills_a_here_field(db_session, test_user, text):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, text)])
    if m.field_key in HERE_FIELDS:
        assert m.decision not in ("fill", "check"), (text, m.field_key, m.decision)


@pytest.mark.parametrize(("text", "field"), HERE)
async def test_this_company_still_fills(db_session, test_user, text, field):
    q = _q(0, text)
    if field == "app.referred_by":
        q = _text(text)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    assert m.field_key == field, (text, m.field_key, m.decision)
    assert m.decision in ("fill", "check"), (text, m.decision)


@pytest.mark.parametrize("text", OTHERS)
def test_the_ai_may_not_answer_a_here_field_there(text):
    """Step 11: an AI answer naming a "here" field for a question about
    another employer is dropped (the question stays at fallback)."""
    q = _q(0, text)
    for field in HERE_FIELDS - {"app.referred_by"}:
        assert not ai_keeps(q, field), (text, field)


@pytest.mark.parametrize(("text", "field"), HERE)
def test_the_ai_may_answer_the_real_ones(text, field):
    q = _text(text) if field == "app.referred_by" else _q(0, text)
    assert ai_keeps(q, field), (text, field)


@pytest.mark.parametrize(("text", "field"), NO_COMPANY_HERE)
async def test_a_name_stands_for_the_company_when_none_is_sent(
    db_session, test_user, text, field
):
    q = _q(0, text, company=None)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    assert (m.field_key, m.decision) == (field, "fill"), (text, m)
    assert ai_keeps(q, field)


@pytest.mark.parametrize("text", NO_COMPANY_OTHERS)
async def test_no_company_sent_still_needs_an_anchor(db_session, test_user, text):
    q = _q(0, text, company=None)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    if m.field_key in HERE_FIELDS:
        assert m.decision not in ("fill", "check"), (text, m)
    for field in HERE_FIELDS - {"app.referred_by"}:
        assert not ai_keeps(q, field), (text, field)


async def test_a_company_name_holding_an_elsewhere_word(db_session, test_user):
    """The page's company "Larkspur Staffing" is this company, not an
    agency."""
    q = _q(
        0,
        "Have you previously been employed by Larkspur Staffing?",
        company="Larkspur Staffing",
    )
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    assert (m.field_key, m.decision) == ("app.worked_here_before", "fill"), m
    assert ai_keeps(q, "app.worked_here_before")


@pytest.mark.parametrize("text", REFERRED_HERE)
async def test_a_referral_here_still_fills(db_session, test_user, text):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_text(text)])
    assert (m.field_key, m.decision) == ("app.referred_by", "fill"), (text, m)
    assert ai_keeps(_text(text), "app.referred_by")


@pytest.mark.parametrize("text", REFERRED_ELSEWHERE)
async def test_a_referral_by_an_agency_never_fills(db_session, test_user, text):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_text(text)])
    assert not (m.field_key == "app.referred_by" and m.decision in ("fill", "check")), (
        text,
        m,
    )
    assert not ai_keeps(_text(text), "app.referred_by")


async def test_a_shared_wording_needs_the_anchor_too(db_session, test_user):
    """Three people linking "worked for a nonprofit" to worked here before
    never puts that answer in the box; a shared wording with an anchor still
    fills from the shared layer."""
    nonprofit = "Have you ever worked for a nonprofit before?"
    payroll = "Have you been on the Larkspur payroll before?"
    db_session.add(_shared(nonprofit, "app.worked_here_before"))
    db_session.add(_shared(payroll, "app.worked_here_before"))
    await db_session.flush()
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, nonprofit)])
    assert m.decision not in ("fill", "check"), m
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(1, payroll)])
    assert (m.field_key, m.layer, m.decision) == (
        "app.worked_here_before",
        "shared_wording",
        "fill",
    ), m


async def test_the_index_leaves_shared_here_wordings_to_the_server(
    db_session, test_user
):
    """Job Catcher's local match fills an index wording at once, with no
    anchor check: a shared wording for a here field is left to the server."""
    db_session.add(
        _shared(
            "Have you ever worked for a nonprofit before?", "app.worked_here_before"
        )
    )
    db_session.add(_shared("Town you live in", "address.city"))
    await db_session.flush()
    index = await match_index.build(db_session, test_user.id)
    wordings = index["wordings"]
    assert (
        clean_question("Have you ever worked for a nonprofit before?") not in wordings
    )
    assert wordings[clean_question("Town you live in")] == [
        "address.city",
        "shared_wording",
    ]


def test_a_here_field_must_be_in_the_catalog(tmp_path):
    folder = tmp_path / "data"
    shutil.copytree(DATA_DIR, folder)
    raw = json.loads((folder / "patterns_en.json").read_text("utf-8"))
    raw["here_fields"] = ["app.nope"]
    (folder / "patterns_en.json").write_text(json.dumps(raw), "utf-8")
    with pytest.raises(DataError, match="here_fields"):
        load(folder)


# ── another person (spec 085, O3 review) ──────────────────────────────────

# Questions about ANOTHER PERSON's work or application at this company: the
# user's own "worked here before" / "applied here before" answer never lands
# in them, even with an anchor (here, us, the page's company).
OWN_FIELDS = {"app.worked_here_before", "app.applied_before"}
OTHER_PERSON = [
    "Has your spouse ever worked for Larkspur?",
    "Has a family member previously worked here?",
    "Has anyone in your household been employed by us?",
    "Did your father work for this company?",
    "Has your partner applied here before?",
    "Has your spouse or partner ever been employed by Larkspur?",
    "Has a relative of yours ever applied to Larkspur?",
    "Have any of your family members previously applied here?",
    "Has your brother or sister ever worked for us?",
    "Has someone in your family worked here before?",
    "Did your mother previously work at Larkspur?",
    "Has your husband or wife ever been an employee of Larkspur?",
    "Have any of your relatives previously worked for this company?",
    "Has your son or daughter applied to Larkspur before?",
    "Has anyone in your immediate family ever worked here?",
]

# A relative who worked here once is not a relative working here now: the
# user's "relatives here" answer (about today) never fills a past question.
RELATIVES_PAST = [
    "Has a family member previously worked here?",
    "Have any of your relatives previously worked for this company?",
    "Has anyone in your immediate family ever worked here?",
    "Have any of your family members ever been employed by Larkspur?",
    "Do you have relatives who formerly worked for Larkspur?",
]

# Relatives working here now: still "relatives here".
RELATIVES_NOW = [
    "Do you have any relatives working for Larkspur?",
    "Are any of your family members employed here?",
    "Do you have relatives working at this company?",
    "Do you have any relatives currently employed by Larkspur?",
    "Do you have any relatives who work here?",
    "Do you have family members employed by the company?",
]


@pytest.mark.parametrize("text", OTHER_PERSON)
async def test_another_persons_work_here_is_never_the_users(
    db_session, test_user, text
):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, text)])
    assert not (m.field_key in OWN_FIELDS and m.decision in ("fill", "check")), (
        text,
        m,
    )
    for field in OWN_FIELDS:
        assert not ai_keeps(_q(0, text), field), (text, field)


@pytest.mark.parametrize("text", OTHER_PERSON)
async def test_another_persons_work_here_with_no_company_sent(
    db_session, test_user, text
):
    q = _q(0, text, company=None)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [q])
    assert not (m.field_key in OWN_FIELDS and m.decision in ("fill", "check")), (
        text,
        m,
    )
    for field in OWN_FIELDS:
        assert not ai_keeps(q, field), (text, field)


@pytest.mark.parametrize("text", RELATIVES_PAST)
async def test_a_relative_who_worked_here_once_is_not_relatives_here(
    db_session, test_user, text
):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, text)])
    assert not (m.field_key in HERE_FIELDS and m.decision in ("fill", "check")), (
        text,
        m,
    )
    assert not ai_keeps(_q(0, text), "app.relatives_here"), text


@pytest.mark.parametrize("text", RELATIVES_NOW)
async def test_relatives_working_here_now_still_fill(db_session, test_user, text):
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, text)])
    assert (m.field_key, m.decision) == ("app.relatives_here", "fill"), (text, m)
    assert ai_keeps(_q(0, text), "app.relatives_here"), text


async def test_another_persons_shared_or_legacy_wording_never_fills(
    db_session, test_user
):
    """Three people linking "Has your spouse ever worked for Larkspur?" to
    worked here before never puts the user's answer in that box; the
    legacy key layer is checked the same way."""
    spouse = "Has your spouse ever worked for Larkspur?"
    db_session.add(_shared(spouse, "app.worked_here_before"))
    await db_session.flush()
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, spouse)])
    assert not (
        m.field_key == "app.worked_here_before" and m.decision in ("fill", "check")
    ), m


async def test_the_users_own_question_with_a_follow_up_still_fills(
    db_session, test_user
):
    """Only the asking sentence counts: a follow-up about a manager or a
    referrer leaves the user's own question alone."""
    text = "Have you previously worked here? If so, who was your manager?"
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_q(0, text)])
    assert (m.field_key, m.decision) == ("app.worked_here_before", "fill"), m


def test_an_own_here_field_must_be_a_here_field(tmp_path):
    folder = tmp_path / "data"
    shutil.copytree(DATA_DIR, folder)
    raw = json.loads((folder / "patterns_en.json").read_text("utf-8"))
    raw["here_own"] = ["address.city"]
    (folder / "patterns_en.json").write_text(json.dumps(raw), "utf-8")
    with pytest.raises(DataError, match="here_own"):
        load(folder)
