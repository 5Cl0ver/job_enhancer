"""Results that fit (spec 082 B, research R3 and R4).

- Place: with a search country, a job whose named places are all outside it
  is dropped, remote included; a place that can't be read is kept and
  marked "Place unclear".
- Reasons: fits and gaps. A miss ("covers 0 of the 2 skills") is never a
  reason it fits.
- Not your kind: no title word and no skill in common is dropped.
- SC-003: the postings a real IT bot run found, replayed (fixture: public
  titles, companies, places and the skills they name; no user data).
"""

import json
from pathlib import Path

import pytest

from app.services.scout_rules import Criteria, decide_posting, score
from app.services.scout_rules.decide import NOT_YOUR_KIND, not_your_kind
from app.services.scout_rules.place import read_place
from app.services.scout_rules.score import (
    DEFAULT_BAR,
    LONG_SHOT_UNDER,
    PLACE_UNCLEAR,
)
from tests.scout_rules.profiles import criteria

US = Criteria.from_scout(
    {
        "location": "Hillsboro, OR",
        "track": {
            "titles": ["IT Support Specialist", "Help Desk Technician"],
            "skills": [],
        },
    }
)
IT_RESUME = (
    "IT support technician. Windows 10/11, Active Directory, Microsoft 365, "
    "Intune, ServiceNow ticketing, help desk, networking, VPN, printers, "
    "hardware imaging, Linux basics, SQL."
)


def _drop_reason(place: str, c: Criteria = US):
    d = decide_posting({"title": "IT Support Specialist", "place": place}, c)
    return None if d.kept else d.reason


# --------------------------------------------------------------------------- #
# Place (R3)
# --------------------------------------------------------------------------- #
class TestPlace:
    @pytest.mark.parametrize(
        "place",
        [
            "Remote - Romania",
            "Remote - Spain",
            "Remote - Belgium, France, Germany, Ireland, Netherlands, Portugal, "
            "Spain, UK",
            "Remote - Ireland, UK",
            "Remote - Denmark, Norway, Sweden",
            "Bangkok, Thailand",
            "Dublin, Ireland",
        ],
    )
    def test_named_places_all_outside_the_country_drop(self, place):
        assert _drop_reason(place) == "too_far"

    @pytest.mark.parametrize(
        "place",
        [
            "Remote - USA",
            "Remote - Canada, USA",
            "Remote - Worldwide",
            "Remote - Anywhere",
            "Hillsboro, OR",
            "Toronto, ON or New York, NY",
        ],
    )
    def test_a_place_in_the_country_or_open_to_it_stays(self, place):
        assert _drop_reason(place) is None

    @pytest.mark.parametrize("place", ["Remote - Kraków", "Somewhereville"])
    def test_an_unreadable_place_stays_but_is_marked(self, place):
        assert _drop_reason(place) is None
        s = score({"title": "IT Support Specialist", "place": place}, US)
        assert PLACE_UNCLEAR in s.gaps
        assert PLACE_UNCLEAR not in s.fits

    @pytest.mark.parametrize(
        "place",
        [
            "Remote",
            "",
            "Remote - US time zones",
            "Remote (US & Canada)",
            "San Francisco Bay Area",
            "Washington",
            "Columbus, Franklin County",
            "Manhattan, New York County",
        ],
    )
    def test_common_us_forms_are_not_unclear(self, place):
        assert _drop_reason(place) is None
        s = score({"title": "IT Support Specialist", "place": place}, US)
        assert PLACE_UNCLEAR not in s.gaps

    def test_no_country_no_place_judgement(self):
        anywhere = Criteria.from_scout({"track": {"titles": ["IT Support"]}})
        assert _drop_reason("Remote - Spain", anywhere) is None
        s = score({"title": "IT Support", "place": "Remote"}, anywhere)
        assert PLACE_UNCLEAR not in s.gaps


# --------------------------------------------------------------------------- #
# Fits and gaps (R4)
# --------------------------------------------------------------------------- #
class TestFitsAndGaps:
    def test_zero_skills_covered_is_a_gap_not_a_fit(self):
        s = score(
            {
                "title": "IT Support Specialist",
                "place": "Remote - USA",
                "text": "We use Salesforce and HubSpot every day.",
            },
            US,
            "Retail cashier. Customer service, cash handling.",
        )
        covers = [g for g in s.gaps if "covers 0 of the" in g]
        assert covers, s.gaps
        assert not any("covers" in f for f in s.fits)
        assert "Title matches IT Support Specialist" in s.fits

    def test_level_above_yours_is_a_gap(self):
        s = score({"title": "Senior IT Support Specialist"}, criteria("it_us"))
        assert any(g.startswith("Level is above yours") for g in s.gaps)
        assert not any(f.startswith("Level is above yours") for f in s.fits)

    def test_title_miss_and_far_place_are_gaps(self):
        s = score({"title": "Forklift Operator", "place": "Remote, EMEA"}, US)
        assert "Title doesn't match your titles" in s.gaps
        assert any(g.startswith("Remote, but only in EMEA") for g in s.gaps)
        assert s.fits == ()

    def test_fits_and_gaps_make_up_every_reason(self):
        s = score(
            {
                "title": "IT Support Specialist",
                "place": "Austin, TX",
                "pay": "$15/hr",
                "posted": "Just posted",
                "text": "Windows, Active Directory. 6+ years of experience.",
            },
            criteria("it_us"),
        )
        assert set(s.fits) | set(s.gaps) == set(s.reasons)
        assert not set(s.fits) & set(s.gaps)
        assert "Pay is under your minimum" in s.gaps
        assert "Posted today" in s.fits
        assert "Asks 6+ years; you have 3" in s.gaps


# --------------------------------------------------------------------------- #
# Not your kind (R4)
# --------------------------------------------------------------------------- #
LONG_SALES = "Cold calling and sales quotas. " * 30  # long enough to judge
HELP_DESK = Criteria.from_scout(
    {
        "location": "Hillsboro, OR",
        "track": {"titles": ["IT Support Specialist", "Help Desk Technician"]},
    }
)


def _scored(title, text, c=US, resume=IT_RESUME):
    p = {"title": title, "place": "Remote - USA", "text": text}
    s = score(p, c, resume)
    return s, not_your_kind(p, c, s)


class TestNotYourKind:
    def test_clearly_another_field_drops(self):
        s, d = _scored("Inside Sales Representative", LONG_SALES)
        assert s.off_kind and s.skill_hits == 0
        assert d is not None and d.reason == NOT_YOUR_KIND
        assert d.why.startswith("Not your kind of job")

    def test_a_short_posting_is_a_long_shot_not_a_drop(self):
        s, d = _scored("Inside Sales Representative", "Cold calling.")
        assert d is None and s.off_kind
        assert s.total <= DEFAULT_BAR - LONG_SHOT_UNDER
        assert any(g.startswith("Not your kind of job") for g in s.gaps)

    def test_one_shared_skill_is_a_long_shot_not_a_drop(self):
        text = "Legal operations: contracts, matter intake and some SQL. " * 15
        s, d = _scored("Legal Operations Analyst", text)
        assert d is None and s.off_kind and s.skill_hits == 1
        assert s.total <= DEFAULT_BAR - LONG_SHOT_UNDER

    @pytest.mark.parametrize(
        "title",
        [
            "Systems Administrator",
            "Junior System Administrator",
            "NOC Technician",
            "Field Service Technician",
            "Computer Technician",
            "Network Technician",
            "Operations Technician",
            "Desktop Support Analyst",
        ],
    )
    def test_it_work_near_help_desk_is_your_kind(self, title):
        s, d = _scored(title, LONG_SALES, c=HELP_DESK)
        assert d is None and not s.off_kind

    def test_two_of_your_skills_keep_another_title(self):
        s, d = _scored("Endpoint Engineer", "Active Directory, Intune, Windows. " * 20)
        assert d is None and not s.off_kind

    def test_nothing_to_compare_is_never_off(self):
        # No résumé or skills at all: the skills can't be judged.
        s, d = _scored("Inside Sales Representative", LONG_SALES, resume=None)
        assert d is None and not s.off_kind
        # Not opened: no posting text.
        s, d = _scored("Inside Sales Representative", "")
        assert d is None and not s.off_kind

    def test_a_search_with_no_titles_never_drops_on_kind(self):
        # "Anything I'd be good at" (spec 009) may pick no titles itself.
        broad = Criteria.from_scout({"location": "Hillsboro, OR", "track": {}})
        s, d = _scored("Inside Sales Representative", LONG_SALES, c=broad)
        assert d is None and not s.off_kind

    def test_related_titles_count_as_titles(self):
        c = Criteria.from_scout(
            {"track": {"titles": ["IT Support"], "related": ["Payroll Clerk"]}}
        )
        s, d = _scored("Payroll Analyst", LONG_SALES, c=c)
        assert d is None and not s.off_kind


# --------------------------------------------------------------------------- #
# SC-003: a real IT bot run's postings, replayed
# --------------------------------------------------------------------------- #
FIXTURE = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "it_bot_082.json").read_text("utf-8")
)
FOREIGN = ("Belgium", "Ireland", "Denmark", "Spain", "Thailand", "Romania", "UK")
IT_WORDS = ("support", "help desk", "service desk", "desktop", "system", "it ")


def _is_it(title: str) -> bool:
    t = f"{title.lower()} "
    return any(w in t for w in IT_WORDS)


def _band(fit: int, bar: int) -> str:
    return "best" if fit >= bar else "possible" if fit >= bar - 2 else "long_shot"


# An invented IT search like the one that found them: a US place, or remote.
SEARCH = {
    "location": "Salem, OR",
    "titles": [
        "IT Support Specialist",
        "Help Desk Technician",
        "Systems Administrator",
    ],
    "min_fit": 6,
}


def _replay():
    s = SEARCH
    c = Criteria.from_scout(
        {"location": s["location"], "track": {"titles": s["titles"]}}
    )
    kept = []
    for p in FIXTURE["postings"]:
        posting = {
            "title": p["title"],
            "company": p["company"],
            "place": p["place"],
            "posted": p["posted"],
            "text": f"{p['title']}\n\nSkills: {', '.join(p['skills'])}.",
        }
        if not decide_posting(posting, c).kept:
            continue
        scored = score(posting, c, IT_RESUME, bar=s["min_fit"])
        if not_your_kind(posting, c, scored) is None:
            kept.append((p, _band(scored.total, s["min_fit"])))
    return kept


def test_sc003_before_foreign_and_off_target_jobs_were_possible():
    bar = SEARCH["min_fit"]
    possible = [
        p for p in FIXTURE["postings"] if _band(p["stored_fit"], bar) == "possible"
    ]
    foreign = [p for p in possible if any(w in p["place"] for w in FOREIGN)]
    assert len(foreign) == 3
    assert sum(_is_it(p["title"]) for p in possible) / len(possible) < 0.2


def test_sc003_after_no_foreign_jobs_and_possible_is_it_work():
    kept = _replay()
    assert kept, "the IT jobs stay"
    assert not [p for p, _ in kept if any(w in p["place"] for w in FOREIGN)]
    possible = [p for p, b in kept if b == "possible"]
    assert possible
    assert sum(_is_it(p["title"]) for p in possible) / len(possible) >= 0.8
    bands = {p["title"]: b for p, b in kept}
    assert bands["Tier III Service Desk Engineer"] == "best"
    # The near misses stay, as long shots (never in a badge).
    assert bands["Inside Sales Representative"] == "long_shot"


NURSE = Criteria.from_scout(
    {
        "location": "Portland, OR",
        "track": {"titles": ["Registered Nurse", "Staff Nurse"]},
    }
)
NURSE_RESUME = (
    "Registered nurse, 4 years on a med-surg floor. Patient care, medication "
    "administration, care plans, BLS and ACLS, charting in Epic."
)
FILLER = " Join a caring team with good benefits and a steady schedule." * 12


class TestNursingIsYourKind:
    @pytest.mark.parametrize(
        ("title", "text"),
        [
            ("Case Manager", "Current RN license required."),
            ("Clinical Educator", "Registered nurse who teaches new hires."),
            ("Care Coordinator", "BLS certification and Epic experience."),
            ("Utilization Review Specialist", "Active RN license; Epic."),
        ],
    )
    def test_rn_jobs_under_other_titles_are_never_dropped(self, title, text):
        s, d = _scored(title, text + FILLER, c=NURSE, resume=NURSE_RESUME)
        assert d is None, s.gaps

    def test_another_field_still_drops_for_a_nurse(self):
        s, d = _scored(
            "Inside Sales Representative", LONG_SALES, c=NURSE, resume=NURSE_RESUME
        )
        assert d is not None and d.reason == NOT_YOUR_KIND


class TestWashington:
    @pytest.mark.parametrize(
        "place",
        [
            "Washington",
            "Spokane, Washington",
            "Olympia, Washington",
            "Tacoma, Washington, United States",
            "Vancouver, Washington",
        ],
    )
    def test_washington_is_the_state(self, place):
        read = read_place(place, "US")
        assert {(s.country, s.state) for s in read.spots} == {("US", "WA")}
        seattle = Criteria.from_scout(
            {"location": "Seattle, WA", "radius_miles": 50, "track": {}}
        )
        assert _drop_reason(place, seattle) is None

    @pytest.mark.parametrize(
        "place",
        ["Washington, DC", "Washington D.C.", "Washington, D.C., United States"],
    )
    def test_only_washington_dc_is_the_capital(self, place):
        assert read_place(place, "US").state == "DC"

    def test_a_town_named_like_a_state(self):
        assert read_place("Washington, PA", "US").state == "PA"
