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
from app.services.scout_rules.score import PLACE_UNCLEAR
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

    @pytest.mark.parametrize("place", ["Remote", "", "Remote - Kraków"])
    def test_an_unreadable_place_stays_but_is_marked(self, place):
        assert _drop_reason(place) is None
        s = score({"title": "IT Support Specialist", "place": place}, US)
        assert PLACE_UNCLEAR in s.gaps
        assert PLACE_UNCLEAR not in s.fits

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
def _kind(title, text, c=US, resume=IT_RESUME):
    p = {"title": title, "place": "Remote - USA", "text": text}
    return not_your_kind(p, c, score(p, c, resume))


class TestNotYourKind:
    def test_no_title_word_and_no_skill_drops(self):
        d = _kind("Inside Sales Representative", "Cold calling and sales quotas.")
        assert d is not None and d.reason == NOT_YOUR_KIND
        assert d.why.startswith("Not your kind of job")

    def test_a_title_word_in_common_keeps_it_without_skills(self):
        assert _kind("Desktop Support Analyst", "Cold calling.") is None

    def test_two_of_your_skills_keep_another_title(self):
        text = "Manage Active Directory, Intune and Windows laptops."
        assert _kind("Endpoint Engineer", text) is None

    def test_one_shared_word_is_not_enough(self):
        assert _kind("Legal Operations Analyst", "Some SQL reports.") is not None

    def test_nothing_to_compare_keeps_it(self):
        # No résumé or skills at all: the skills can't be judged.
        assert _kind("Inside Sales Representative", "Sales.", resume=None) is None
        # Not opened: no posting text.
        assert _kind("Inside Sales Representative", "") is None

    def test_a_search_with_no_titles_never_drops_on_kind(self):
        # "Anything I'd be good at" (spec 009) may pick no titles itself.
        broad = Criteria.from_scout({"location": "Hillsboro, OR", "track": {}})
        assert _kind("Inside Sales Representative", "Sales.", c=broad) is None

    def test_related_titles_count_as_titles(self):
        c = Criteria.from_scout(
            {"track": {"titles": ["IT Support"], "related": ["Network Technician"]}}
        )
        assert _kind("Network Operations Analyst", "Cold calling.", c=c) is None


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
    titles = {p["title"] for p, _ in kept}
    assert "Tier III Service Desk Engineer" in titles
    assert "Inside Sales Representative" not in titles
