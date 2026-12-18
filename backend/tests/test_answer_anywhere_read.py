"""Spec 087 FR-1 (T202): each slot tells two wordings apart, and wordings
that agree on it are not told apart by it. Three each way per slot."""

import pytest

from app.profile.answer_anywhere import decide as dec
from app.profile.answer_anywhere.read import reading


def _why(a: str, b: str, ka="text", kb="text", same_company=False) -> list[str]:
    return dec.vetoes(reading(a, ka), reading(b, kb), same_company=same_company)


# (slot, a, b): the slot differs → the pair is vetoed for that reason.
DIFFER = [
    (
        "number",
        "Do you have at least 3 years of Python experience?",
        "Do you have at least 5 years of Python experience?",
    ),
    ("number", "Can you lift 25 pounds?", "Can you lift 50 pounds?"),
    ("number", "Are you 18 years or older?", "Are you 21 years or older?"),
    (
        "currency",
        "What is your expected salary in USD?",
        "What is your expected salary in EUR?",
    ),
    ("currency", "Desired pay (USD)", "Desired pay (GBP)"),
    ("currency", "Salary expectation in US dollars?", "Salary expectation in euros?"),
    ("time_zone", "Can you work PST hours?", "Can you work EST hours?"),
    (
        "time_zone",
        "Are you able to work in the Pacific time zone?",
        "Are you able to work in the Eastern time zone?",
    ),
    (
        "time_zone",
        "Are you available during CET business hours?",
        "Are you available during PST business hours?",
    ),
    (
        "place",
        "Are you willing to relocate to Texas?",
        "Are you willing to relocate to California?",
    ),
    ("place", "Do you live in Canada?", "Do you live in Mexico?"),
    ("place", "Can you commute to Seattle?", "Can you commute to Boston?"),
    (
        "skill",
        "Do you have experience with Python?",
        "Do you have experience with Java?",
    ),
    ("skill", "Years of experience with React?", "Years of experience with Angular?"),
    ("skill", "Are you proficient in SQL?", "Are you proficient in Excel?"),
    ("level", "Do you have a Bachelor's degree?", "Do you have a Master's degree?"),
    ("level", "Do you have a high school diploma?", "Do you have a PhD?"),
    (
        "level",
        "Are you looking for a full-time role?",
        "Are you looking for a part-time role?",
    ),
    ("name", "Have you used Zorblax before?", "Have you used Quintrel before?"),
    ("name", "Are you familiar with Vexlo?", "Are you familiar with Drimmet?"),
    ("name", "Do you hold a Krellon certificate?", "Do you hold a Bastow certificate?"),
    ("subject", "Is your spouse a protected veteran?", "Are you a protected veteran?"),
    (
        "subject",
        "Will your spouse require sponsorship?",
        "Will you require sponsorship?",
    ),
    ("subject", "Does a relative of yours work here?", "Do you work here?"),
    ("polarity", "Are you willing to relocate?", "Are you unwilling to relocate?"),
    ("polarity", "Are you under 18 years of age?", "Are you over 18 years of age?"),
    ("polarity", "Can you work without sponsorship?", "Can you work with sponsorship?"),
    ("qualifier", "Home phone", "Phone"),
    ("qualifier", "Minimum salary", "Salary"),
    ("qualifier", "Emergency contact phone", "Contact phone"),
    ("time", "Current employer", "Previous employer"),
    ("time", "What is your current salary?", "What is your expected salary?"),
    ("time", "Current job title", "Previous job title"),
    ("company", "Have you worked for <co> before?", "Have you worked for <co> before?"),
    ("company", "Why do you want to work at <co>?", "Why do you want to work at <co>?"),
    (
        "company",
        "Do you know anyone who works at <co>?",
        "Do you know anyone who works at <co>?",
    ),
    (
        "jurisdiction",
        "Are you authorized to work in the United States?",
        "Are you authorized to work in the country for which you applied?",
    ),
    (
        "jurisdiction",
        "Are you authorized to work in your country of residence?",
        "Are you authorized to work in the United States?",
    ),
    (
        "jurisdiction",
        "Are you eligible to work in the country you are applying to?",
        "Are you eligible to work in your current country?",
    ),
]

# (slot, a, b): the slot agrees → never vetoed for that reason.
AGREE = [
    (
        "number",
        "Do you have 3 years of Python experience?",
        "Do you have three years of Python experience?",
    ),
    ("number", "Are you 18 years or older?", "Are you at least 18 years old?"),
    ("number", "Are you willing to relocate?", "Would you relocate for this role?"),
    (
        "currency",
        "Expected salary (USD)?",
        "What is your expected salary in US dollars?",
    ),
    ("currency", "What is your desired salary?", "Desired salary"),
    ("currency", "Expected pay in EUR", "Expected pay (EUR)"),
    ("time_zone", "Can you work PST hours?", "Can you work Pacific hours?"),
    ("time_zone", "Are you willing to travel?", "Would you travel for work?"),
    ("time_zone", "Can you work EST hours?", "Can you work EST hours each day?"),
    ("place", "Are you willing to relocate?", "Would you be open to relocating?"),
    ("place", "Do you live in Canada?", "Are you based in Canada?"),
    (
        "place",
        "Are you authorized to work in the U.S.?",
        "Are you legally authorized to work in the United States?",
    ),
    (
        "skill",
        "Do you have experience with Python?",
        "How many years of Python experience do you have?",
    ),
    ("skill", "Are you willing to relocate?", "Are you open to relocation?"),
    ("skill", "Do you know SQL?", "Are you proficient in SQL?"),
    (
        "level",
        "Do you have a Bachelor's degree?",
        "Have you completed a bachelor's degree?",
    ),
    ("level", "Are you willing to travel?", "Can you travel for work?"),
    (
        "level",
        "Are you looking for full-time work?",
        "Are you seeking a full-time role?",
    ),
    ("name", "Are you willing to relocate?", "Are you open to relocating?"),
    ("name", "What is your LinkedIn profile?", "LinkedIn URL"),
    (
        "name",
        "Do you have a valid driver's license?",
        "Do you hold a valid driver's license?",
    ),
    ("subject", "Are you a protected veteran?", "Veteran status"),
    ("subject", "Will you require sponsorship?", "Do you need visa sponsorship?"),
    ("subject", "Are you willing to relocate?", "Would you relocate?"),
    ("polarity", "Are you willing to relocate?", "Would you be willing to relocate?"),
    ("polarity", "Are you 18 or older?", "Are you over 18?"),
    ("polarity", "Do you need sponsorship?", "Will you require sponsorship?"),
    ("qualifier", "Phone", "Phone number"),
    ("qualifier", "Salary", "Desired salary"),
    ("qualifier", "Home phone", "Home phone number"),
    ("time", "Current employer", "Current company"),
    ("time", "Expected salary", "Desired salary"),
    ("time", "Company", "Current company"),
    (
        "jurisdiction",
        "Are you authorized to work in the U.S.?",
        "Are you legally authorized to work in the United States?",
    ),
    (
        "jurisdiction",
        "Are you authorized to work?",
        "Are you authorized to work in the United States?",
    ),
    (
        "jurisdiction",
        "Are you eligible to work in your country of residence?",
        "Are you authorized to work in your country of residence?",
    ),
]


@pytest.mark.parametrize("slot,a,b", DIFFER)
def test_slot_tells_apart(slot, a, b):
    assert slot in _why(a, b), _why(a, b)
    assert slot in _why(b, a)


@pytest.mark.parametrize("slot,a,b", AGREE)
def test_slot_agrees(slot, a, b):
    assert slot not in _why(a, b, same_company=True), _why(a, b)


def test_company_same_company_carries():
    assert "company" not in _why(
        "Have you worked for <co> before?",
        "Have you previously worked at <co>?",
        same_company=True,
    )


@pytest.mark.parametrize(
    "past,now",
    [
        (
            "Do you require sponsorship?",
            "Will you now or in the future require sponsorship?",
        ),
        ("Do you need a visa sponsor?", "Will you ever need visa sponsorship?"),
        (
            "Do you currently need sponsorship?",
            "Will you require sponsorship at any time?",
        ),
    ],
)
def test_sponsorship_tense_is_a_block(past, now):
    v = dec.decide(
        reading(past, "radio", ("Yes", "No")), reading(now, "radio", ("Yes", "No"))
    )
    assert v.outcome != "fill"
    assert "tense" in v.why or v.outcome == "none"


@pytest.mark.parametrize(
    "a,b",
    [
        ("Do you require sponsorship?", "Do you require sponsorship now?"),
        ("Will you need sponsorship in the future?", "Will you ever need sponsorship?"),
        ("Do you need a visa sponsor?", "Do you need visa sponsorship?"),
    ],
)
def test_same_tense_not_blocked_for_tense(a, b):
    v = dec.decide(
        reading(a, "radio", ("Yes", "No")), reading(b, "radio", ("Yes", "No"))
    )
    assert "tense" not in v.why


def test_company_name_becomes_a_placeholder():
    r = reading(
        "Why do you want to work at Acme Rockets?", "textarea", (), "Acme Rockets"
    )
    assert "<co>" in r.q and "Acme" not in r.q
    assert r.scoped


def test_reading_lru_is_bounded_and_holds_no_value():
    from app.profile.answer_anywhere import read as rd

    assert rd.MAX_READINGS == 20_000
    assert rd.reading.cache_info().maxsize == 20_000
