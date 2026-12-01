"""Rule scoring: 0–10, parts that add up, reasons in plain words, and the
user's rubric weights respected."""

from app.services.scout_rules import Criteria, score
from app.services.scout_rules.score import PARTS
from tests.scout_rules.bank_postings import IT_GOOD, IT_TOO_MANY_YEARS
from tests.scout_rules.profiles import SCOUT, criteria

GOOD = {
    "title": "IT Support Specialist",
    "place": "Austin, TX",
    "posted": "Just posted",
    "text": IT_GOOD,
}


def test_a_strong_match_scores_high_with_its_reasons():
    s = score(GOOD, criteria("it_us"))
    assert s.total >= 9
    assert set(s.parts) == set(PARTS)
    assert "Title matches IT Support Specialist" in s.reasons
    assert any(r.startswith("Has 5 of 5 key skills") for r in s.reasons)
    assert "Pay meets your minimum" in s.reasons
    assert "Posted today" in s.reasons


def test_parts_add_up_to_the_total():
    s = score(GOOD, criteria("it_us"))
    earned = sum(p.earned for p in s.parts.values())
    weight = sum(p.weight for p in s.parts.values())
    assert weight == 10
    assert s.total == round(10 * earned / weight)
    stored = s.as_parts()
    assert stored["total"] == s.total
    assert set(stored) == {*PARTS, "total"}


def test_years_over_lowers_the_score_but_keeps_a_reason():
    good = score(GOOD, criteria("it_us")).total
    many = score({**GOOD, "text": IT_TOO_MANY_YEARS}, criteria("it_us"))
    assert many.total < good
    assert "Asks 6+ years; you have 3" in many.reasons
    assert many.parts["years"].earned == 0


def test_title_level_pay_place_recency_each_count():
    c = criteria("it_us")
    base = score(GOOD, c).total
    assert score({**GOOD, "title": "Forklift Operator"}, c).total < base
    assert (
        score({**GOOD, "title": "Senior IT Support Specialist"}, c)
        .parts["level"]
        .earned
        < 1
    )
    assert score({**GOOD, "pay": "$15/hr"}, c).parts["pay"].earned == 0
    assert score({**GOOD, "place": "Remote, EMEA"}, c).parts["place"].earned == 0
    old = score({**GOOD, "posted": "30+ days ago"}, c)
    assert old.parts["recency"].earned < score(GOOD, c).parts["recency"].earned


def test_unknowns_score_in_the_middle_not_zero():
    c = criteria("open")
    s = score({"title": "Analyst", "text": ""}, c)
    assert 4 <= s.total <= 8
    assert s.parts["recency"].earned == 0.5


def test_no_key_skills_falls_back_to_the_resume():
    c = Criteria.from_scout(
        {**SCOUT["it_us"], "track": {**SCOUT["it_us"]["track"], "skills": []}}
    )
    resume = "Supported Windows and Active Directory; managed Office 365 and VPN."
    with_resume = score(GOOD, c, resume_text=resume)
    assert any("résumé covers" in r for r in with_resume.reasons)
    assert with_resume.parts["skills"].earned > 0


def test_rubric_weights_from_the_users_instructions():
    scout = {
        **SCOUT["it_us"],
        "rubric": {
            "skills": 0,
            "experience": 0,
            "title_level": 10,
            "recency": 0,
            "pay_location": 0,
        },
    }
    c = Criteria.from_scout(scout)
    s = score({**GOOD, "title": "Forklift Operator"}, c)
    assert s.parts["skills"].weight == 0
    assert s.total <= 4


def test_scores_stay_in_range_across_the_banks():
    from tests.scout_rules.bank_postings import POSTINGS

    for profile, posting, *_ in POSTINGS:
        s = score(posting, criteria(profile))
        assert 0 <= s.total <= 10
        assert all(0 <= p.earned <= p.weight for p in s.parts.values())
