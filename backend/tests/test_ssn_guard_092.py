"""Spec 092: the one rule that says what a Social Security number is.

Only made-up numbers (123-45-6789, 900-12-4471). The cases are shared with
Job Catcher's copy of the rule (extension/test/ssn-092.spec.js).
"""

import json
from pathlib import Path

import pytest

from app.services import ssn_guard as g
from app.services.secret_answers import (
    is_secret_answer,
    is_secret_question,
    secret_kind,
)

CASES = json.loads(
    (Path(__file__).parent / "data" / "ssn_cases.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("value", CASES["shape_yes"])
def test_shape_is_an_ssn_whatever_the_box_said(value):
    assert g.has_ssn_shape(value)
    assert g.is_ssn_value(value)
    assert g.is_ssn_value(value, "Favourite number")
    assert g.scrub_ssn(value) != value
    assert not g.has_ssn_shape(g.scrub_ssn(value))


@pytest.mark.parametrize("value", CASES["shape_no"])
def test_phones_zips_dates_pay_are_never_one(value):
    assert not g.has_ssn_shape(value)
    # 093: with no words at all nine digits are refused; a phone box keeps them.
    assert not g.is_ssn_value(value, "Phone")
    assert g.scrub_ssn(value) == value


@pytest.mark.parametrize("value", CASES["loose_yes"])
def test_a_whole_answer_with_any_marks_is_one(value):
    """Refused as an ANSWER; never rewritten inside longer text (a link)."""
    assert g.is_ssn_value(value)
    assert g.is_ssn_value(value, "Favourite number")
    assert not g.has_ssn_shape(f"see {value} here")
    assert g.scrub_ssn(f"see {value} here") == f"see {value} here"


@pytest.mark.parametrize("value", CASES["other_digits_yes"])
def test_digits_of_any_script(value):
    assert g.has_ssn_shape(value) and g.is_ssn_value(value)
    assert g.scrub_ssn(f"a {value} b") == "a [removed] b"


def test_a_scrub_changes_the_number_alone():
    """Every other character stays as it was (no NFKC of the whole text)."""
    page = "<p>Caf\u00e9\u2026 \u2122 \u00bd \ufb01 x\u200dy</p>"
    assert g.scrub_ssn(page + "XXX-XX-XXXX" + page) == page + "[removed]" + page
    assert g.scrub_ssn(page) is page or g.scrub_ssn(page) == page


def test_long_text_is_told_from_a_number():
    assert not g.is_long_text("123-45-6789")
    assert not g.is_long_text(" " * 60 + "123-45-6789")
    assert g.is_long_text("I managed a budget of 100-50-2000 across teams.")


@pytest.mark.parametrize("value", CASES["masked_yes"])
def test_a_masked_one_counts(value):
    assert g.is_ssn_value(value)


@pytest.mark.parametrize("value", CASES["named_nine_yes"])
def test_nine_digits_beside_its_name(value):
    assert g.is_ssn_value(value, "Anything else we should know?")
    assert "123456789" not in g.scrub_ssn(value)
    assert "900124471" not in g.scrub_ssn(value)


@pytest.mark.parametrize("value", CASES["named_nine_no"])
def test_nine_digits_of_something_else(value):
    assert not g.is_ssn_value(value, "Anything else we should know?")
    assert g.scrub_ssn(value) == value


@pytest.mark.parametrize("value,words,want", CASES["nine_with_words"])
def test_nine_digits_under_these_words(value, words, want):
    assert g.is_ssn_value(value, words) is want


@pytest.mark.parametrize("words", CASES["strong_yes"])
def test_strong_words(words):
    assert g.strong_id_words(words)
    assert secret_kind(words) == "private"
    assert is_secret_question(words)


@pytest.mark.parametrize("words", CASES["id_number_yes"])
def test_id_number_words_make_the_box_private(words):
    assert g.id_number_words(words) or g.strong_id_words(words)
    assert is_secret_question(words)


@pytest.mark.parametrize("words", CASES["words_no"])
def test_ordinary_questions_stay_ordinary(words):
    assert not g.strong_id_words(words)
    assert not g.id_number_words(words)
    assert not is_secret_question(words)
    assert not is_secret_answer("", words, "Yes")


@pytest.mark.parametrize("text,want", CASES["scrub"])
def test_scrub(text, want):
    assert g.scrub_ssn(text) == want


def test_the_incident():
    """The box said "Identification Number"; the answer was ###-##-####."""
    assert is_secret_answer("identification number", "Identification Number", "x")
    assert is_secret_answer("", "Favourite colour", "123-45-6789")
    assert is_secret_answer("custom.abc123", None, "900-12-4471")
    assert not is_secret_answer("", "Favourite colour", "503-555-0199")


def test_names_like_id_zip_are_not_an_id_box():
    # Django names every input id_<field>; a section says "self-identification".
    assert not g.is_ssn_value("612 345 678", "id_zip")
    assert not g.is_ssn_value("612 345 678", "Phone", "voluntary self-identification")
    assert not g.is_ssn_value("97201-1234", "id_zip", "zip code")
    # 093: words nobody knows no longer let nine digits through.
    assert g.is_ssn_value("612 345 678", "voluntary self-identification")


def test_values_that_are_not_text():
    assert g.is_ssn_value(["a", "123-45-6789"])
    assert g.is_ssn_value({"answer": "900 12 4471"})
    assert not g.is_ssn_value(["503-555-0199", "97201-1234"])
    assert g.is_ssn_value(123456789)  # 093: nine digits in a box nobody knows
    assert not g.is_ssn_value(123456789, "Phone")
    assert g.is_ssn_value(123456789, "SSN")
    assert not g.is_ssn_value(None)
    assert not g.is_ssn_value(True)


def test_scrub_deep_walks_everything():
    got = g.scrub_deep({"a": ["x 123-45-6789", {"b": "900.12.4471"}], "c": 5})
    assert got == {"a": ["x [removed]", {"b": "[removed]"}], "c": 5}
    same = {"phone": "503-555-0199", "zip": "97201-1234"}
    assert g.scrub_deep(same) == same


def test_full_width_digits():
    assert g.is_ssn_value("１２３-４５-６７８９")
