"""Questions about OTHER employers never fill a "this company" field
(spec 085, open item O3).

"Have you ever worked for a competitor before?" read as
``app.worked_here_before`` at 0.95 (fill): once the matcher is on, the
user's "worked here before" answer would land in a competitor question, a
wrong fill. The four "this company" fields (worked here before, applied
here before, relatives here, referred by) must stay silent when the
question names someone else (a competitor, a client, an agency, another
company, a government); fallback, unknown or ask is fine. The real ones
still fill.
"""

import json
import shutil

import pytest

from app.profile.interfaces import Question
from app.profile.matcher import DATA_DIR, DataError, RulesMatcher, ai_keeps, load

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
]


def _q(i: int, text: str) -> Question:
    return Question(
        id=f"q{i}",
        text=text,
        options=("Yes", "No"),
        kind="radio",
        company=COMPANY,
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
        q = Question(id="q0", text=text, kind="text", company=COMPANY)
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
    if field == "app.referred_by":
        q = Question(id="q0", text=text, kind="text", company=COMPANY)
    else:
        q = _q(0, text)
    assert ai_keeps(q, field), (text, field)


def test_a_here_field_must_be_in_the_catalog(tmp_path):
    folder = tmp_path / "data"
    shutil.copytree(DATA_DIR, folder)
    raw = json.loads((folder / "patterns_en.json").read_text("utf-8"))
    raw["here_fields"] = ["app.nope"]
    (folder / "patterns_en.json").write_text(json.dumps(raw), "utf-8")
    with pytest.raises(DataError, match="here_fields"):
        load(folder)
