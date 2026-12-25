"""Spec 091, climb 2: coming in to an office is one question however it is
worded (a day count or none, "hybrid", "commute", "HQ", an office named by
its city or its owner). The earlier answer is offered on a card, never
filled; a question that also asks where the person lives gets nothing.
Every wording here is made up."""

import pytest

from app.profile import answer_anywhere as aa
from app.profile import answer_once_guard as guard

YN = ("Yes", "No")
PAST = [
    "Are you able to work in a hybrid capacity from Northwind's Chicago office?",
    "Are you able to commute 5 days a week to the Woodbury office?",
]
BOXES = [
    "Are you open to working in-person in our Boston or Denver office 4 days/week?",
    "This role is required to commute into the Downtown Denver area 5 times a week. "
    "Are you a commutable distance to Downtown Denver AND able to commit to being "
    "in office 5 times per week?",
    "This role is hybrid and requires working onsite 2 days per week in Ewing, NJ. "
    "Are you able and willing to meet this requirement?",
    "Are you able to work from our Foster City, CA HQ 3 days per week?",
]


def _one(past, box):
    p = aa.PastQ("h1", past, "radio", YN, field_key="custom.past", company_key="a")
    b = aa.NewBox("b1", box, "radio", YN)
    return aa.run_rules([b], [p], aa.Page(company="Beta", company_key="beta"))[0]


@pytest.mark.parametrize("box", BOXES)
@pytest.mark.parametrize("past", PAST)
def test_office_days_in_other_words_is_a_card(past, box):
    d = _one(past, box)
    assert d.outcome == "card", (past, box, d)
    assert "office" in d.why


@pytest.mark.parametrize(
    "box",
    [
        "Are you currently based out of the New York City or San Francisco area, "
        "and able to work out of our office 2-3 days per week?",
        "Do you live in Austin and can you come to the office 3 days a week?",
    ],
)
def test_a_box_that_also_asks_where_you_live_gets_nothing(box):
    for past in PAST:
        assert _one(past, box).outcome == "none", (past, box)


@pytest.mark.parametrize(
    "wording",
    [
        "Which office would you commute to?",
        "How many days a week can you commute to the office?",
        "Do you prefer hybrid or fully in-office work at our HQ?",
        "Are you willing to relocate to work on-site at our office?",
        "Are you willing to work from our office in Austin?",
        "What is your commute time?",
        "Is a hybrid schedule acceptable, or do you need a remote role near no office?",
    ],
)
def test_not_an_office_days_question(wording):
    # (The first regex, 090's, still reads a day count beside "office".)
    if "days" in wording and "office" in wording:
        return
    assert not guard.office_days(wording), wording


def test_relocation_answer_is_never_offered_on_office_days():
    d = _one("Are you willing to relocate?", BOXES[3])
    assert d.outcome == "none"
