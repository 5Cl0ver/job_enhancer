"""The row and posting banks: every entry gets exactly its expected keep or
drop reason (spec 046 SC-002), and every drop says why (SC-007)."""

import time

import pytest

from app.services.scout_rules import Drop, Keep, decide_posting, decide_row, flags
from app.services.scout_rules.facts import REASONS
from app.services.scout_rules.years import read_years
from tests.scout_rules.bank_postings import POSTINGS
from tests.scout_rules.bank_rows import KEEP, ROWS
from tests.scout_rules.profiles import criteria


def _id(entry) -> str:
    profile, facts = entry[0], entry[1]
    return f"{profile}:{facts.get('title')}|{facts.get('place')}|{facts.get('pay', '')}"


@pytest.mark.parametrize("entry", ROWS, ids=[_id(e) for e in ROWS])
def test_row_bank(entry):
    profile, row, expected = entry
    decision = decide_row(row, criteria(profile))
    got = KEEP if isinstance(decision, Keep) else decision.reason
    assert got == expected, getattr(decision, "why", decision)


@pytest.mark.parametrize("entry", POSTINGS, ids=[_id(e) for e in POSTINGS])
def test_posting_bank(entry):
    profile, posting, expected, flag_kinds, years = entry
    c = criteria(profile)
    decision = decide_posting(posting, c)
    got = KEEP if isinstance(decision, Keep) else decision.reason
    assert got == expected, getattr(decision, "why", decision)
    if isinstance(decision, Keep):
        assert [f.kind for f in decision.flags] == flag_kinds
        assert [f.kind for f in flags(posting, c)] == flag_kinds
    assert read_years(posting["text"]).years == years


def test_every_drop_has_a_known_reason_and_plain_words():
    for profile, row, _ in ROWS:
        decision = decide_row(row, criteria(profile))
        if isinstance(decision, Drop):
            assert decision.reason in REASONS
            assert decision.why and len(decision.why) < 140


def test_years_flag_reads_plainly():
    profile, posting = POSTINGS[1][0], POSTINGS[1][1]
    decision = decide_posting(posting, criteria(profile))
    assert decision.flags[0].text == "Asks 6+ years; you have 3"
    assert decision.flags[0].detail["asked"] == 6


def test_whole_bank_is_fast():
    start = time.perf_counter()
    for profile, row, _ in ROWS:
        decide_row(row, criteria(profile))
    for profile, posting, *_ in POSTINGS:
        decide_posting(posting, criteria(profile))
    assert time.perf_counter() - start < 1.0
