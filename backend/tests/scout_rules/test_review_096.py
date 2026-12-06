"""Wrong drops found in review of PR #96, kept as a bank so they stay fixed.
The owner's first rule: keep when in doubt."""

import pytest

from app.services.scout_rules import (
    Criteria,
    Keep,
    TrackRules,
    decide_posting,
    decide_row,
    score,
)
from app.services.scout_rules.levels import read_level, too_senior
from app.services.scout_rules.pay import parse_pay

ENTRY_MID = ("entry", "mid")

# B1: titles that read senior only by a word that isn't about seniority.
KEEP_TITLES = [
    "Senior Living Caregiver",
    "Senior Care Aide",
    "Senior Center Aide",
    "Sr. Center Aide",
    "Senior Citizen Companion",
    "Senior Services Coordinator",
    "Senior Housing Maintenance Tech",
    "Senior-Betreuer (m/w/d)",
    "Principal's Assistant",
    "Director's Assistant",
    "Assistant to the Director",
    "Executive Director Assistant",
    "Chief of Staff Assistant",
    "Director of First Impressions (Receptionist)",
    "Manager in Training",
    "Manager Trainee",
    "Management Trainee",
    "Supervisor in Training",
    "Assistant Store Manager",
    "Assistant Branch Manager",
    "Assistant General Manager",
    "Assistant Manager",
    "Assistant Head Coach",
    "Lead Hazard Inspector",
    "Lead Abatement Worker",
    "Lead Teacher",
    "Lead Cashier",
    "Lead Teller",
    "Lead Barista",
    "Lead Line Cook",
    "Warehouse Lead",
    "Production Lead",
    "Customer Success Lead",
    "Lead Generation Specialist",
    "Chief Cook",
    "Head Cashier",
    "Head Barista",
    "Head Lifeguard",
    "Expert Witness Coordinator",
    "Distinguished Visitors Coordinator",
    "Auxiliar de jefe",
]

# Still clearly above Entry–Mid.
DROP_TITLES = [
    "Senior Software Engineer",
    "Lead Engineer",
    "Lead Data Analyst",
    "Tech Lead",
    "Restaurant Manager",
    "Director of Nursing",
    "Head of Sales",
    "Shift Supervisor",
    "Assistant Principal",
]


@pytest.mark.parametrize("title", KEEP_TITLES)
def test_not_seniority_words_keep(title):
    assert too_senior(title, ENTRY_MID) is None, read_level(title)


@pytest.mark.parametrize("title", DROP_TITLES)
def test_real_seniority_still_drops(title):
    assert too_senior(title, ENTRY_MID) is not None


def test_assistant_to_a_role_is_mid():
    assert read_level("Assistant Branch Manager").tier == "mid"
    assert read_level("Assistant Head Coach").tier == "mid"
    assert read_level("Manager in Training").tier == "entry"


def test_french_and_spanish_heads_are_supervisors():
    assert read_level("Responsable de rayon").tier == "supervisor"
    assert read_level("Jefe de cocina").tier == "supervisor"
    assert read_level("Jefa de sala").tier == "supervisor"


US = Criteria(track=TrackRules(), location="Austin, TX", country="US", min_pay=40000)
CA = Criteria(track=TrackRules(), location="Toronto, ON", country="CA", min_pay=50000)


# B2: a period after each end of a range.
@pytest.mark.parametrize(
    "text",
    [
        "$17/hr - $22/hr",
        "$17/hr – $22/hr",
        "$17 /hr to $22 /hr",
        "$17.00 per hour - $22.00 per hour",
        "$17 an hour to $22 an hour",
        "$17/hour-$22/hour",
    ],
)
def test_ranges_with_a_period_on_each_end(text):
    pay = parse_pay(text, "USD", field=True)
    assert (pay.low, pay.high, pay.period) == (17, 22, "hour")
    assert isinstance(decide_row({"title": "Clerk", "pay": text}, US), Keep)


# B3: a currency written after "$" wins over the country's dollar.
def test_written_currency_wins_over_the_bare_dollar():
    assert parse_pay("$45,000 USD", "CAD", field=True).currency == "USD"
    assert isinstance(decide_row({"title": "Clerk", "pay": "$45,000 USD"}, CA), Keep)
    assert parse_pay("C$45,000 USD", "CAD", field=True).currency is None
    drop = decide_row({"title": "Clerk", "pay": "$45,000 CAD"}, CA)
    assert drop.reason == "pay_too_low"


# B4 + B5 + bleed: per-unit pay, several amounts, bonus and OTE lines.
@pytest.mark.parametrize(
    "text",
    [
        "$15 per delivery",
        "$12 per lesson",
        "$16 per visit",
        "$20 per stop",
        "$0.50 per mile",
        "$25 per session",
        "$1,200 per shift",
        "$15/hr (training) then $25/hr",
        "$18/hr + tips (avg $30/hr)",
        "Base pay: $30k; OTE: $60k",
        "$35K base, $65K OTE",
        "$12/hr plus commission, OTE $70k",
        "$500 sign-on bonus",
        "Up to $80,000 DOE",
        "$45,000 USD",
    ],
)
def test_unclear_or_higher_pay_keeps(text):
    assert isinstance(decide_row({"title": "Clerk", "pay": text}, US), Keep)


def test_ote_does_not_take_the_hourly_period():
    pay = parse_pay("$12/hr plus commission, OTE $70k", "USD", field=True)
    assert (pay.high, pay.period) == (70000, "year")


def test_millions_are_not_pay():
    assert parse_pay("Join our $20M company.", "USD") is None
    assert parse_pay("a $1.5 billion budget", "USD") is None


# B6: pay in free posting text never drops; a labeled pay line may.
FREE_TEXT_PAY = [
    "Pay: $18-$25/hr plus tips. Earn a $500 sign-on bonus!",
    "Join our $20M company. Pay is competitive.",
    "Shift differential: $2/hr for nights.",
    "Tuition reimbursement up to $5,250 per year.",
    "Employee discount of $10 per month on phone plan",
    "Overtime at $30/hr after 40 hours.",
    "$15 per hour while in training, increasing to $22 per hour after 90 days",
    "Starting pay $16.50/hr. Experienced drivers earn up to $25/hr.",
    "The pay range in Colorado is $15-$17/hr. In California, $20-$28/hr.",
    "Gas card $50/week. Pay DOE.",
    "Uniform allowance $300 per year",
    "Earn $500/week guaranteed plus commission",
    "Parking $15/day reimbursed",
    "Must lift 50 lbs. $19 per hour",
    "Cost $25 per month for health insurance. Wage DOE",
    "We grew revenue by $5 million last year",
]


@pytest.mark.parametrize("text", FREE_TEXT_PAY)
def test_free_text_pay_never_drops(text):
    assert isinstance(decide_posting({"title": "Clerk", "text": text}, US), Keep)


@pytest.mark.parametrize(
    "text",
    [
        "Salary: $30,000 a year",
        "- Pay: $15 per hour",
        "Compensation: $28,000 - $32,000 per year",
        "Requires 2 years of experience. Pay: $18/hr",
    ],
)
def test_labeled_pay_lines_still_drop(text):
    drop = decide_posting({"title": "Clerk", "text": text}, US)
    assert drop.reason == "pay_too_low"


def test_free_text_pay_still_counts_in_the_score():
    low = score({"title": "Clerk", "text": "We pay $10 per hour."}, US)
    assert low.parts["pay"].earned == 0


# B7: remote-only keeps rows that name remote and another mode.
@pytest.mark.parametrize(
    "where",
    [
        "Remote or Hybrid",
        "Hybrid/Remote",
        "Hybrid or Remote",
        "Remote (Hybrid optional)",
        "Remote (Austin, TX hybrid optional)",
        "Remote, with occasional onsite",
        "Remote / On-site",
    ],
)
def test_remote_only_keeps_mixed_modes(where):
    c = Criteria(location="Austin, TX", country="US", remote="remote_only")
    assert isinstance(decide_row({"title": "Clerk", "place": where}, c), Keep)


def test_remote_only_still_drops_a_clear_on_site_row():
    c = Criteria(location="Austin, TX", country="US", remote="remote_only")
    assert decide_row(
        {"title": "Clerk", "place": "Austin, TX (On-site)"}, c
    ).reason == ("not_remote")


# B8: no-remote keeps rows that can't be told; prose never decides. Spec 054:
# a row that reads remote is dropped even when it names a town.
NO_REMOTE = Criteria(location="Austin, TX", country="US", remote="no_remote")


@pytest.mark.parametrize("where", ["Remote or Hybrid", "Remote or On-site"])
def test_no_remote_keeps_rows_that_name_two_modes(where):
    assert isinstance(decide_row({"title": "Clerk", "place": where}, NO_REMOTE), Keep)


@pytest.mark.parametrize(
    "where",
    [
        "Remote (US)",
        "Remote / Austin, TX",
        "Austin, TX (Remote)",
        "Remote - Austin, TX",
    ],
)
def test_no_remote_drops_every_remote_row(where):
    assert decide_row({"title": "Clerk", "place": where}, NO_REMOTE).reason == "remote"


@pytest.mark.parametrize("rule", ["no_remote", "remote_only"])
@pytest.mark.parametrize(
    "text",
    [
        "Is this role remote? No, this is in our Austin office.",
        "Remote work: occasionally allowed",
        "We support remote employees across the country with our HR tools",
        "Workplace: On-site with remote flexibility",
        "Location: Austin, TX\nWork from home 1 day/week",
        "Location: Remote or Austin office",
    ],
)
def test_posting_prose_never_decides_the_mode(rule, text):
    c = Criteria(location="Austin, TX", country="US", remote=rule)
    posting = {"title": "Clerk", "place": "Austin, TX", "text": text}
    assert isinstance(decide_posting(posting, c), Keep)


def test_a_labeled_workplace_line_still_decides():
    c = Criteria(location="Austin, TX", country="US", remote="remote_only")
    posting = {"title": "Clerk", "text": "Workplace type: On-site"}
    assert decide_posting(posting, c).reason == "not_remote"


# Non-blocker: a rubric weight that isn't a number falls back to the default.
def test_bad_rubric_weight_falls_back():
    c = Criteria(rubric={"skills": "x", "recency": None})
    s = score({"title": "Clerk"}, c)
    assert s.parts["skills"].weight == 4
    assert s.parts["recency"].weight == 1


# Base + commission, tips, OTE or a bonus: total pay is unknown, never a drop.
@pytest.mark.parametrize(
    "text",
    [
        "$12/hr base + commission",
        "$10 tips + $15",
        "$9/hr plus tips",
        "$25,000 - $35,000 + bonus",
        "$30,000 base, uncapped commission",
        "$28k OTE",
        "$11 per hour + gratuities",
        "£20,000 + incentives",
    ],
)
def test_variable_pay_never_drops(text):
    assert isinstance(decide_row({"title": "Clerk", "pay": text}, US), Keep)
    posting = {"title": "Clerk", "text": f"Pay: {text}"}
    assert isinstance(decide_posting(posting, US), Keep)


def test_a_one_off_bonus_still_lets_low_pay_drop():
    drop = decide_row({"title": "Clerk", "pay": "$15/hr; $1,000 sign-on bonus"}, US)
    assert drop.reason == "pay_too_low"


def test_variable_pay_still_counts_in_the_score():
    s = score({"title": "Clerk", "pay": "$9/hr plus tips"}, US)
    assert s.parts["pay"].earned == 0
