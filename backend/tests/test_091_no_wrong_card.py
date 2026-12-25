"""Spec 091 FR-101 to FR-103, FR-304, FR-308 (T101, T102): a past answer is
never offered on a résumé entry's own label, a "how did you hear" answer is
never offered on anything else, and the same question in other words is
still offered. The rows are the wrong-card table from Grok's 0.98.0 report
(SBT Global's "Title") and its look-alikes; every wording here is made up or
a plain form label."""

import pytest

from app.profile import answer_anywhere as aa
from app.profile.answer_anywhere import decide as dec

HEARD = "How did you hear about this position?"
PAST = [
    HEARD,
    "Who is your current employer?",
    "Are you currently employed?",
    "Date available to begin work",
    "How many years of IT support experience do you have?",
    "What is your current job title?",
    "Are you able to work in the office 4 days a week?",
]
ENTRY = [
    "Title",
    "Job title",
    "Job Title*",
    "Position",
    "Role",
    "Position title",
    "Position/Title",
    "Company",
    "Company name",
    "Employer",
    "Present",
    "Start",
    "Experience",
    "Description",
    "I currently work here",
]


def _one(past, box, *, ctx=aa.Ctx(), kind_p="text", kind_b="text", ch_p=(), ch_b=()):
    p = aa.PastQ("h1", past, kind_p, ch_p, field_key="custom.past", company_key="a")
    b = aa.NewBox("b1", box, kind_b, ch_b, ctx)
    return aa.run_rules([b], [p], aa.Page(company="Beta", company_key="beta"))[0]


@pytest.mark.parametrize("box", ENTRY)
@pytest.mark.parametrize("past", PAST)
def test_entry_label_gets_no_past_answer(past, box):
    assert _one(past, box).outcome == "none", (past, box)


@pytest.mark.parametrize("past", ENTRY)
def test_entry_label_answer_is_offered_nowhere_else(past):
    for box in ("Current company", "What is your current job title?", HEARD):
        d = _one(past, box)
        assert d.outcome == "none" or d.route == "exact", (past, box, d)


@pytest.mark.parametrize(
    "box",
    [
        "Which position are you applying for?",
        "What is your desired job title?",
        "Open source contributions",
        "Additional information",
    ],
)
def test_how_heard_is_offered_only_on_how_heard(box):
    assert _one(HEARD, box).outcome == "none"
    assert _one(box, HEARD).outcome == "none"


@pytest.mark.parametrize(
    "box",
    [
        "How did you hear about us?",
        "How did you hear about this job?",
        "Where did you first hear about Beta?",
        "How did you find out about this opportunity?",
    ],
)
def test_how_heard_carries_as_a_card_in_any_wording(box):
    d = _one(HEARD, box)
    assert d.outcome == "card", (box, d)  # the job's own answer: never a fill


def test_office_days_carry_as_a_card_with_reasons():
    d = _one(
        "Are you able to work from our Chicago office 4 days per week?",
        "Are you able to commute to our New York office 5 days a week?",
        kind_p="radio",
        kind_b="radio",
        ch_p=("Yes", "No"),
        ch_b=("Yes", "No"),
    )
    assert d.outcome == "card"
    assert "place" in d.why and "number" in d.why


def test_office_days_are_offered_only_on_office_days():
    past = "Are you able to work in the office 4 days a week?"
    for box in ("Are you able to work 4 days a week?", "Office location", "Title"):
        assert _one(past, box).outcome == "none", box


@pytest.mark.parametrize(
    ("past", "box"),
    [
        ("Desired salary", "Desired Salary"),
        ("Are you willing to relocate?", "Relocation"),
        ("Current company", "Current Company"),
        ("Location (City)", "Location"),
        ("What are your salary expectations for this role?", "Desired Pay"),
    ],
)
def test_person_labels_still_carry(past, box):
    assert _one(past, box).outcome in ("card", "fill"), (past, box)


def test_entry_box_by_its_neighbours_is_skipped():
    """FR-103: "Start date" under a heading with no row number, between
    "Company" and "Title": the entry's own box, never answer-once's."""
    ctx = aa.Ctx(section="Experience", neighbours=("Company", "Title", "End date"))
    d = _one("Start date", "Start date", ctx=ctx)
    assert (d.outcome, d.why) == ("none", "skipped")
    alone = _one("Start date", "Start date", ctx=aa.Ctx(neighbours=("Email", "Phone")))
    assert alone.outcome != "none"


def test_is_entry_label_table():
    for t in ENTRY + ["From", "To", "End date", "School", "Degree"]:
        assert dec.is_entry_label(t), t
    for t in (
        "Current company",
        "Desired salary",
        "Location",
        "Start date availability",
        "Why this role?",
        "Company website",
    ):
        assert not dec.is_entry_label(t), t


# ── FR-202: a self-ID pick typed on a form is kept (it was refused, 422) ──
def test_self_id_pick_is_kept_as_the_users_choice():
    from app.profile import write

    assert write.coerce("selfid.gender", "self_id", "Male") == (
        {"on": True, "choices": ["Male"]},
        "Male",
    )
    assert write.coerce("selfid.race", "self_id", ["White", "Asian"])[0] == {
        "on": True,
        "choices": ["White", "Asian"],
    }
    kept = {"on": False, "choices": ["Male"]}
    assert write.coerce("selfid.gender", "self_id", kept) == (kept, "")
    for bad in ("", [], None, 5):
        with pytest.raises(write.BadValue):
            write.coerce("selfid.gender", "self_id", bad)
    # A consent kept in the same shape is never switched on by its words.
    with pytest.raises(write.BadValue):
        write.coerce("consent.sms", "self_id", "No")


# 091 review: a question that only MENTIONS hearing or an office is not the
# ask itself. Each row was a card "whatever the score" before the fix.
_YN = ("Yes", "No")
_SRC = ("LinkedIn", "Indeed", "Company website", "Referral", "Other")
_O3 = "Are you able to work in the office 3 days per week?"
_O4 = "Are you able to work in our office 4 days a week?"
_H = "How did you hear about this job?"


@pytest.mark.parametrize(
    "past,box,kp,cp,kb,cb",
    [
        (
            _O3,
            "Have you worked in an office in the last 90 days?",
            "radio",
            _YN,
            "radio",
            _YN,
        ),
        (
            _O3,
            "Do you have experience managing on-site teams for more than 30 days?",
            "radio",
            _YN,
            "radio",
            _YN,
        ),
        (_O3, "Can you start in person within 30 days?", "radio", _YN, "radio", _YN),
        (
            _O3,
            "Do you need accommodation to work on-site 5 days a week?",
            "radio",
            _YN,
            "radio",
            _YN,
        ),
        (_O4, "How many days per week can you work on-site?", "radio", _YN, "text", ()),
        (
            _O4,
            "How many days per week can you work on-site?",
            "radio",
            _YN,
            "select",
            ("1", "2", "3", "4", "5"),
        ),
        (
            _H,
            "Have you heard about Acme's products before applying?",
            "select",
            _SRC,
            "radio",
            _YN,
        ),
        (
            _H,
            "Did you hear about this role from a current employee?",
            "select",
            _SRC,
            "radio",
            _YN,
        ),
        (_H, "Have you heard of Globex before applying?", "select", _SRC, "radio", _YN),
        (_H, "Have you heard of Globex before applying?", "text", (), "radio", _YN),
        (
            _H,
            "Did you hear about us through a recruiting agency?",
            "select",
            _SRC,
            "radio",
            _YN,
        ),
        (
            _H,
            "Did you hear about us through a recruiting agency?",
            "text",
            (),
            "text",
            (),
        ),
        (
            _H,
            "Have you heard about our hybrid work policy?",
            "select",
            _SRC,
            "radio",
            _YN,
        ),
    ],
)
def test_a_mention_of_hearing_or_an_office_is_not_the_ask(past, box, kp, cp, kb, cb):
    d = _one(past, box, kind_p=kp, ch_p=cp, kind_b=kb, ch_b=cb)
    assert d.outcome == "none", (past, box, d)


@pytest.mark.parametrize(
    "past,box,kp,cp,kb,cb",
    [
        (
            _H,
            "Where did you first hear about us?",
            "select",
            _SRC,
            "select",
            ("LinkedIn", "Job board", "Friend", "Other"),
        ),
        (_H, "How did you hear about us?", "text", (), "select", _SRC),
        (_H, "Heard about us from", "text", (), "text", ()),
        (
            _O4,
            "Are you able to commute to our Chicago office 3 days a week?",
            "radio",
            _YN,
            "radio",
            _YN,
        ),
        (
            _O4,
            "This role requires 5 days per week on-site. Are you willing to do that?",
            "radio",
            _YN,
            "radio",
            _YN,
        ),
    ],
)
def test_the_ask_itself_is_still_offered(past, box, kp, cp, kb, cb):
    d = _one(past, box, kind_p=kp, ch_p=cp, kind_b=kb, ch_b=cb)
    assert d.outcome == "card", (past, box, d)


# A list whose choices show only when opened (a drawn Yes/No list) is still
# the same ask; a count of days to type or pick never takes a Yes/No.
@pytest.mark.parametrize(
    "past,box,kp,cp,kb,cb",
    [
        (
            _O4,
            "Are you open to working in-person in our Denver or Austin office 4 days a week?",
            "radio",
            _YN,
            "combobox",
            (),
        ),
        (
            _O4,
            "Are you able and willing to join us in the office 3 days/week?",
            "combobox",
            (),
            "combobox",
            (),
        ),
        (
            "Are you able and willing to join us in the office 3 days/week?",
            _O4,
            "combobox",
            (),
            "radio",
            _YN,
        ),
    ],
)
def test_office_days_on_a_drawn_list_is_still_offered(past, box, kp, cp, kb, cb):
    d = _one(past, box, kind_p=kp, ch_p=cp, kind_b=kb, ch_b=cb)
    assert d.outcome == "card", (past, box, d)


@pytest.mark.parametrize(
    "box,kind,choices",
    [
        ("How many days per week can you work on-site?", "combobox", ()),
        ("How often can you come to the office each week (days)?", "text", ()),
        ("Which days of the week can you be in the office?", "select", ("1", "2", "3")),
    ],
)
def test_a_count_of_office_days_never_takes_a_yes_or_no(box, kind, choices):
    d = _one(_O4, box, kind_p="radio", ch_p=_YN, kind_b=kind, ch_b=choices)
    assert d.outcome == "none", (box, d)
