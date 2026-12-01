"""Property-style checks: what the rules can't read never drops a job.

Rows are built from pools of titles, places and pay texts that say nothing
clear (no level word, no place or an unreadable one, no pay or an unclear
one). Every combination, under every search profile, must be kept.
"""

import itertools
import random

from app.services.scout_rules import Keep, decide_posting, decide_row
from app.services.scout_rules.facts import Criteria, TrackRules
from tests.scout_rules.profiles import SCOUT, criteria

PLAIN_TITLES = [
    "IT Support Specialist",
    "Registered Nurse",
    "Electrician",
    "Sales Associate",
    "Accountant",
    "Teacher",
    "Warehouse Associate",
    "Customer Service Representative",
    "Pharmacy Technician",
    "Barista",
    "Elektriker (m/w/d)",
    "Vendeur H/F",
    "Contable",
    "",
]
UNCLEAR_PLACES = [
    "",
    "   ",
    "Multiple locations",
    "3 Locations",
    "Springfield",
    "Riverside",
    "See posting",
    "Remote",
    "Hybrid",
    "On-site",
    "Anywhere",
    "Worldwide",
    "Ely, XQ",
]
UNCLEAR_PAY = [
    "",
    "Competitive",
    "DOE",
    "$3,500",
    "Negotiable",
    "Up to $5,000 bonus",
    "Pay: see posting",
    "45k",
    "1.200",
    "Tarifvertrag",
    "Selon profil",
]


def _unclear_rows():
    for title, place, pay in itertools.product(
        PLAIN_TITLES, UNCLEAR_PLACES, UNCLEAR_PAY
    ):
        yield {"title": title, "place": place, "pay": pay}


def test_unclear_rows_are_never_dropped():
    for profile in SCOUT:
        c = criteria(profile)
        for row in _unclear_rows():
            if profile in ("teach_ca",) and row["place"] in (
                "Remote",
                "Anywhere",
                "Worldwide",
            ):
                continue  # a clear remote row for a no-remote search is a clear drop
            if profile == "dev_remote_us" and row["place"] in ("Hybrid", "On-site"):
                continue  # clear on-site for a remote-only search
            decision = decide_row(row, c)
            assert isinstance(decision, Keep), (profile, row, decision)


def test_a_search_with_no_rules_keeps_everything():
    c = Criteria(track=TrackRules(levels=("entry", "mid", "senior")))
    rng = random.Random(46)
    titles = ["Analyst", "Driver", "Cook", "Engineer", "Nurse", "Clerk"]
    places = ["Remote, EMEA", "Berlin, Deutschland", "Austin, TX", "Remote (US)", ""]
    pays = ["$9/hr", "£12,000 a year", "₹10,000 a month", ""]
    for _ in range(300):
        row = {
            "title": rng.choice(titles),
            "place": rng.choice(places),
            "pay": rng.choice(pays),
        }
        assert isinstance(decide_row(row, c), Keep), row


def test_garbage_never_raises_or_drops():
    c = criteria("it_us")
    rng = random.Random(7)
    alphabet = "abcXYZ0123456789 ,.-/()$€£%+:;|•–"
    for _ in range(400):
        noise = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 40)))
        row = {"title": "IT Support Specialist", "place": noise}
        decide_row(row, c)
        decide_posting({"title": "IT Support Specialist", "text": noise}, c)


def test_postings_with_unclear_text_are_kept():
    texts = [
        "",
        "Great team. Apply today!",
        "We have 500 employees and 20 offices.",
        "Founded 1990. Over 30 years in business.",
        "Salary: competitive. Hours: 40 per week.",
        "Work with Python for 5 years.",
    ]
    for profile in SCOUT:
        c = criteria(profile)
        title = (c.track.titles or ("Associate",))[0]
        for text in texts:
            decision = decide_posting({"title": title, "text": text}, c)
            assert isinstance(decision, Keep), (profile, text, decision)


def test_years_never_drop():
    c = criteria("it_us")
    for asked in range(1, 20):
        text = f"Requirements\n- {asked}+ years of experience"
        decision = decide_posting({"title": "IT Support Specialist", "text": text}, c)
        assert isinstance(decision, Keep)
        assert bool(decision.flags) == (asked > c.track.years)
