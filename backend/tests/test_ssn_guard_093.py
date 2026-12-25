"""Spec 093: the rule, hardened ("never again, by name, by number, by anything").

Every input the attackers tried is in the shared cases file
(tests/data/ssn_cases.json), with the verdict Job Catcher's copy of the rule
must give too (extension/test/ssn-093.spec.js). Only made-up numbers.
"""

import json
from pathlib import Path

import pytest

from app.services import ssn_guard as g
from app.services.secret_answers import (
    asks_for_secret,
    is_secret_answer,
    names_a_secret,
    never_keep,
    secret_kind,
)

CASES = json.loads(
    (Path(__file__).parent / "data" / "ssn_cases.json").read_text(encoding="utf-8")
)
NINE = "123456789"


def _wrong(rows, want):
    return [ascii(r)[:120] for r in rows if never_keep(r[0], *r[1]) is not want]


# ── By number ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "label",
    ["", "Number", "Other", "NSS", "Unique ID", "Applicant number", "Document Number"],
)
def test_nine_digits_are_refused_whatever_the_box_is_called(label):
    assert g.is_ssn_value(NINE, label)
    assert g.is_ssn_value("123 456 789", label)
    assert never_keep(NINE, label)


@pytest.mark.parametrize("value", CASES["unknown_box_yes"])
def test_a_box_nobody_knows_never_keeps_nine_digits(value):
    assert g.is_ssn_value(value)
    assert g.is_ssn_value(value, "Additional information")
    assert not g.is_ssn_value(value, "Phone")


@pytest.mark.parametrize(
    "value,label",
    [
        (NINE, "Phone"),
        ("612 345 678", "Mobile number"),
        (NINE, "Employee ID"),
        (NINE, "Requisition number"),
        (NINE, "ZIP code"),
        ("97201-1234", ""),
        ("97201-1234", "Favourite number"),
        ("100000000", ""),  # a round number is never one (serial 0000)
        ("$1,234,567.89", "Desired salary"),
        ("2026-12-24", ""),
        ("5035550199", ""),
    ],
)
def test_ordinary_numbers_still_save(value, label):
    assert not g.is_ssn_value(value, label)
    assert not never_keep(value, label)


def test_a_zip_plus_four_is_never_let_through_under_id_words():
    assert g.is_ssn_value("12345-6789", "Social Security Number")
    assert g.is_ssn_value("6789", "Last 4 of SSN")
    assert not g.is_ssn_value("12345-6789", "ZIP")


def test_the_kind_of_a_box_can_only_let_nine_digits_be():
    assert not g.is_ssn_value(NINE, "Number", kind="contact.phone")
    assert not g.is_ssn_value(NINE, kind=["tel"])
    assert g.is_ssn_value(NINE, "SSN", kind="tel")  # many sites make it type=tel
    assert g.is_ssn_value("123-45-6789", "Phone", kind="tel")


def test_pieces_of_one_in_a_list_or_a_dict():
    assert g.is_ssn_value(["123", "45", "6789"], "Favourite numbers")
    assert g.is_ssn_value(["123-45", "-6789"])
    assert g.is_ssn_value({"a": "123", "b": "-45-6789"})
    assert g.is_ssn_value({"ssn": NINE})
    assert g.is_ssn_value(["SSN", NINE])
    assert not g.is_ssn_value(["503", "555", "0199"], "Phone")


def test_a_number_is_read_the_same_way_as_job_catcher_reads_it():
    assert g.is_ssn_value(123456789.0, "SSN")
    assert g.is_ssn_value(123456789, "Number")
    assert not g.is_ssn_value(1234567890, "Number")


def test_every_input_the_attackers_tried_and_we_closed():
    assert _wrong(CASES["attack_refused"], True) == []


def test_the_attackers_inputs_still_kept_are_exactly_the_listed_ones():
    """Not closed, each for a reason written in specs/093-ssn-hardening: a
    lone "6789" with no words, a number hidden in base64, a ZIP+4."""
    assert _wrong(CASES["attack_kept"], False) == []


def test_normal_answers_still_save():
    assert _wrong(CASES["must_save"], False) == []


def test_false_blocks_left_alone_because_loosening_them_opens_a_hole():
    assert _wrong(CASES["false_block_hole_closed"], True) == []


def test_a_huge_text_is_scrubbed_and_never_hangs():
    big = "lorem ipsum " * 15000 + "my SSN is 123-45-6789 " + "dolor " * 3000
    assert "123-45-6789" not in g.scrub_ssn(big)
    assert g.is_ssn_value(big)
    assert g.scrub_out("1" * 200000) == "1" * 200000


# ── By name ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("family", sorted(CASES["secret_words_yes"]))
def test_the_words_for_a_secret_in_five_languages(family):
    missed = [
        w
        for w in CASES["secret_words_yes"][family]
        if not (asks_for_secret(w) or names_a_secret(w))
    ]
    assert missed == []


@pytest.mark.parametrize("words", CASES["secret_words_no"])
def test_ordinary_questions_are_not_secrets(words):
    assert not asks_for_secret(words)
    assert not never_keep("Yes", words)
    assert not never_keep("3", words)


@pytest.mark.parametrize(
    "label",
    [
        "S.S. #",
        "S.S. No.",
        "Soc.Sec.No.",
        "Social-Security",
        "SOCIALSECURITY",
        "S S N",
        "SSNs",
        "\uff33\uff33\uff2e",
        "S\u200bSN",
        "Social\u00adSecurity",
        "Social Secuirty Number",
        "Socail Security",
        "Social Securtiy",
        "N\u00famero de la Seguridad Social",
        "Num\u00e9ro de s\u00e9curit\u00e9 sociale",
        "N\u00famero de Seguran\u00e7a Social",
        "Sozialversicherungsnummer",
        "SV-Nummer",
        "Steuer-ID",
        "NSS",
        "NISS",
        "NAS",
        "social-security-number",
        "Last 4",
        "Last four digits",
        "Last 4 of SS",
        "Verification digits",
        "4 derniers chiffres du NAS",
        "Passport number",
        "Alien Registration Number",
        "USCIS number",
    ],
)
def test_an_id_box_by_any_of_its_names(label):
    assert g.id_box_words(label)
    assert never_keep("6789", label)  # the last four, with no shape to see
    assert never_keep("no", label) or g.is_ssn_value("12345-6789", label)


@pytest.mark.parametrize(
    "name",
    [
        "ssn",
        "ssn3",
        "ssn_4",
        "applicantssn",
        "ssnlast4",
        "social_security_number",
        "socialSecurityNumber",
        "SSNumber",
        "taxid",
        "tax_id",
        "taxId",
        "national_id",
        "nationalId",
        "govId",
        "tin",
        "itin",
        "nino",
        "cpf",
        "passportNumber",
        "routingNumber",
        "accountNumber",
        "iban",
        "ccNumber",
        "password2",
        "confirm_password",
        "cardNumber",
    ],
)
def test_a_box_by_its_html_name(name):
    assert names_a_secret(name)


@pytest.mark.parametrize(
    "name",
    [
        "businessName",
        "className",
        "first_name",
        "id",
        "field_17",
        "id_zip",
        "phone",
        "address_line2",
        "city",
        "session",
    ],
)
def test_ordinary_html_names(name):
    assert not names_a_secret(name)


def test_a_password_asked_in_a_long_sentence_is_still_a_password():
    q = "Choose a password to protect your saved application and return later"
    assert secret_kind(q) == "password"
    assert secret_kind("What is your PIN?") == "private"
    assert secret_kind("Contrase\u00f1a") == "password"


def test_spanish_sin_is_not_canadas_number():
    assert not asks_for_secret("Sin experiencia")
    assert asks_for_secret("SIN")
    assert asks_for_secret("SIN number")


def test_the_one_check_reads_every_word_given():
    assert never_keep("hello", "Number", "social_security_number")
    assert never_keep("hello", "Is 123-45-6789 your correct number?")
    assert is_secret_answer("", "Number", "x", "Social Security Number")
    assert not never_keep("hello", "Number", "field_17")


# ── Text that mentions one ─────────────────────────────────────────────────


def test_the_scrubs_give_what_job_catcher_gives():
    wrong = [
        ascii(t)[:100]
        for t, kept, out in CASES["scrub_both"]
        if g.scrub_ssn(t) != kept or g.scrub_out(t) != out
    ]
    assert wrong == []


@pytest.mark.parametrize(
    "text",
    [
        "my social is 123456789",
        "social: 123456789",
        "ss number 123456789",
        "soc sec 123456789",
        "TIN 123456789",
        "ssn123456789",
        "ssn_123456789",
        "SSN\n123456789",
        "Social Security Number\n123456789",
        "My SSN is 123 456 789",
        "SSN 1234 56789",
        "SSN 123-456-789",
        "SSN 1 2 3 4 5 6 7 8 9",
        "S S N 123456789",
        "SSN #1: 123456789",
        "seguridad social 123456789",
        "s\u00e9curit\u00e9 sociale 123456789",
        "identification number 123456789",
        "social_security_number=123456789",
        "socialSecurityNumber: 123456789",
        "SSN 123/45/6789",
        "SSN: 123_45_6789",
        "12\u200e3-45-6789",
        "(123) 45-6789",
        "[123]-[45]-[6789]",
        "123\u30fc45\u30fc6789",
        "DOB 01/02/1990 123 45 6789",
        "\u2022\u2022\u2022\u2022\u20226789",
        "XXX-XX 6789",
        "*****-6789",
        "123-45-XXXX",
        "SSN: ****6789",
        "SSN ending in 6789",
        "Last 4 of SSN: 6789",
        "123%2D45%2D6789",
        "123&#45;45&#45;6789",
        "123&ndash;45&ndash;6789",
        "l23-45-6789",
        "123-45-67O9",
    ],
)
def test_text_that_mentions_one_is_scrubbed(text):
    clean = g.scrub_ssn(text)
    assert g.REMOVED in clean
    assert "6789" not in clean


@pytest.mark.parametrize(
    "text",
    [
        "my number is 123456789",
        "It's 123456789.",
        "Your number 123456789 was saved",
        "Identification Number: 123456789",
    ],
)
def test_what_goes_out_loses_any_nine_digits_standing_alone(text):
    assert NINE not in g.scrub_out(text)


@pytest.mark.parametrize(
    "text",
    [
        "call 612345678 tomorrow",
        "phone: 612345678",
        "Requisition 123456789",
        "order #123456789 shipped",
        "https://x.example/u/123456789",
        "id=123456789",
        "Processed 250000000 rows",
        "### 2026 goals",
        "Card ending *****1234",
        "97201-1234",
        "503-555-0199",
    ],
)
def test_what_goes_out_keeps_phones_links_and_order_numbers(text):
    assert g.scrub_out(text) == text


@pytest.mark.parametrize("value,want", CASES["deep_out"])
def test_a_value_is_read_with_the_label_beside_it(value, want):
    assert g.scrub_deep(value, out=True) == want


def test_the_deep_scrub_reads_its_keys_and_goes_to_any_depth():
    assert g.scrub_deep({"q": "National ID", "a": NINE}) == {
        "q": "National ID",
        "a": g.REMOVED,
    }
    assert g.scrub_deep({"ssn": 123456789}) == {"ssn": g.REMOVED}
    assert g.scrub_deep({"q": "Phone", "a": "612345678"}) == {
        "q": "Phone",
        "a": "612345678",
    }
    deep: object = "123-45-6789"
    for _ in range(60):
        deep = {"x": [deep]}
    assert "123-45-6789" not in json.dumps(g.scrub_deep(deep))
    assert g.holds_ssn(deep)


@pytest.mark.parametrize("page,want", CASES["html_out"])
def test_a_saved_page_has_no_number_in_it(page, want):
    clean = g.scrub_html(page)
    assert clean == want
    assert "6789" not in clean or "97201" in clean or "0199" in clean
    assert NINE not in clean


# ── The two copies of the rule read characters the same way ────────────────


def test_every_digit_script_unicode_knows_is_folded():
    import unicodedata

    zeros = {
        cp
        for cp in range(0x80, 0x20000)
        if unicodedata.category(chr(cp)) == "Nd" and unicodedata.digit(chr(cp)) == 0
    }
    assert zeros <= set(g.DIGIT_ZEROS)
    for zero in g.DIGIT_ZEROS:
        d = [chr(zero + i) for i in range(10)]
        text = "".join(d[1:4]) + "-" + "".join(d[4:6]) + "-" + "".join(d[6:10])
        assert g.has_ssn_shape(text), hex(zero)


def test_characters_that_cannot_be_seen_never_hide_one():
    for cp in (
        0x200E,
        0x200F,
        0x202A,
        0x2066,
        0x2061,
        0x034F,
        0x061C,
        0x180E,
        0xFE0F,
        0x00AD,
        0x7F,
        0x0301,
    ):
        assert g.has_ssn_shape(f"12{chr(cp)}3-45-6789"), hex(cp)
        assert g.has_ssn_shape(f"123{chr(cp)}-45-6789"), hex(cp)
    for cp in (0x1F, 0x85, 0x0B):
        assert g.is_ssn_value(f"123{chr(cp)}45{chr(cp)}6789"), hex(cp)


# ── Second round: only a box's OWN words can let nine digits be ────────────


def test_only_what_is_asked_for_lets_nine_digits_be():
    """An ordinary word counts only right before ID / number / no / # / code;
    never in a sentence, between brackets, or beside "social", "background
    check", "federal" or "tax"."""
    for label in (
        "Employee ID",
        "Order number",
        "Requisition #",
        "What is your employee ID?",
        "Phone",
        "Telefonnummer",
        "ZIP",
        "Desired salary",
    ):
        assert g.nine_ok_words(label), label
    for label in (
        "Number (for payroll)",
        "Number required for this job",
        "Background check: number for this job",
        "Phone (or Social)",
        "Enter the 9 digit number for this application",
        "Employee tax number",
        "Federal employee number",
        "Number we need to pay you",
        "Job",
        "Application",
    ):
        assert not g.nine_ok_words(label), label
        assert never_keep(NINE, label), label


def test_a_name_an_id_a_section_or_a_type_can_only_ever_refuse():
    # A whole phone or ZIP word in a name is the one thing a name may say.
    assert not g.is_ssn_value(NINE, "Number", names=["home_phone"])
    assert not g.is_ssn_value(NINE, "Number", names=["postal-code"])
    for name in (
        "job_application[answers_attributes][0][text_value]",
        "emp_field",
        "application-field",
        "customer_field",
        "form-part-b",
        "payroll_ref",
        "telemetry",  # "tel" is not a whole word here
    ):
        assert g.is_ssn_value(NINE, "Number", names=[name]), name
        assert never_keep(NINE, "Number", names=[name]), name
    # What stands around a box never lets anything through.
    for section in ("Application questions", "Employee information", "Phone"):
        assert g.is_ssn_value(NINE, "Number", around=[section]), section
    # ...and can refuse: a short number under a section that names an ID.
    assert never_keep("6789", "Serial", around=["Social Security Number"])
    assert not never_keep("Wren", "First name", around=["Tax information (SSN)"])
    # A name that says "ssn" wins over a label that says "phone".
    assert g.is_ssn_value(NINE, "Phone", names=["ssn"])


@pytest.mark.parametrize("fp,answer", CASES["taught_refused"])
def test_a_taught_box_is_refused_by_every_word_job_catcher_sends(fp, answer):
    from app.services.secret_answers import taught_never_keep

    assert taught_never_keep(fp, answer)
    # The deep scrub (what goes out, what is stored beside it) agrees.
    out = g.scrub_deep({"fingerprint": fp, "answer": answer}, out=True)
    if answer.isdigit() and len(answer) == 9:
        assert out["answer"] == g.REMOVED


@pytest.mark.parametrize("fp,answer", CASES["taught_saved"])
def test_an_ordinary_taught_box_still_saves(fp, answer):
    from app.services.secret_answers import taught_never_keep

    assert not taught_never_keep(fp, answer)


def test_the_database_lets_through_whatever_the_app_does():
    """The database's list of words is a substring of every label the app
    accepts for nine digits: a CHECK is never the first to say no."""
    import re

    pg = re.compile(g.PG_NINE_OK)
    wrong = [
        row
        for row in CASES["must_save"]
        if g.SSN_NINE
        and re.match(g.SSN_NINE, row[0].strip())
        and not pg.search(" ".join(row[1]).lower())
    ]
    assert wrong == []
