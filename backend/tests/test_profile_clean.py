"""The profile cleaner (spec 083, contracts 1.4) against the shared vectors.

``legacy_key`` values in the vectors were produced by the extension's own
``normalizeQuestion``, so a pass here means the adapters compute the keys
Job Catcher sends.
"""

import json
from pathlib import Path

import pytest

from app.profile.clean import clean_question, legacy_key

VECTORS = json.loads(
    (Path(__file__).parent / "data" / "clean_vectors.json").read_text("utf-8")
)["vectors"]


@pytest.mark.parametrize("v", VECTORS, ids=lambda v: v["input"][:30] or "empty")
def test_vectors(v):
    assert clean_question(v["input"]) == v["clean_question"]
    assert legacy_key(v["input"]) == v["legacy_key"]


def test_two_wordings_of_age_meet():
    assert clean_question("How old are you?") == clean_question("What is your age?")
    assert clean_question("Age *") == "age"


def test_accents_fold_and_other_scripts_stay():
    assert clean_question("Âge ?") == "age"
    assert clean_question("ＡＧＥ") == "age"  # full-width
    assert clean_question("年齢") == "年齢"
    assert clean_question("Год рождения") == "год рождения"
    # Today's key wipes them (kept as is for the adapters).
    assert legacy_key("年齢") == ""


def test_pivots_are_kept():
    assert "not" in clean_question("Are you NOT authorized to work in the US?")
    a = clean_question("Will you now or in the future require sponsorship?")
    assert "now" in a and "future" in a
    assert clean_question("Can you lift 50 lbs?") != clean_question(
        "Can you lift 25 lbs?"
    )


def test_numbering_and_required_go():
    assert clean_question("4) Are you 18 or older?") == clean_question(
        "Are you 18 or older? (required)"
    )
    assert legacy_key("4) Can you lift 50 lbs?") == "can you lift 50 lbs"


def test_endings_and_synonyms():
    assert clean_question("Relocating") == clean_question("Relocation") == "relocat"
    assert clean_question("Salary expectations") == clean_question(
        "What are your compensation expectations?"
    )
