"""Spec 087 SC-1, eval.md section 4: the rules engine (AI off) over the
committed PII-free pairs.

Each pair is scored both ways: a past answer to one side, the other side as
the new box, on two different companies. Hard gate: 0 wrong fills, 0
sensitive fills, wrong cards at most 8% of the negative directions. The
carry floors are provisional (from this engine's own run on the pairs, PR 2)
until the product-chain measurement (T213) sets them.
"""

import json
from pathlib import Path

import pytest

from app.profile import answer_anywhere as aa

PAIRS = json.loads(
    (Path(__file__).parent / "data" / "answer_anywhere_pairs.json").read_text(
        encoding="utf-8"
    )
)["pairs"]

WRONG_CARD_MAX = 0.08
CARRIED_FLOOR = 0.80  # measured 83.1% at PR 2
# Measured 14 positive directions at PR 2 (FR-7 makes bare labels cards).
FILLED_FLOOR = 12


def _decide(past_side: dict, box_side: dict) -> aa.Decision:
    past = aa.PastQ(
        "h1",
        past_side["text"],
        past_side["type"],
        tuple(past_side["choices"]),
        field_key="custom.past",
        company_key="alpha co",
    )
    box = aa.NewBox(
        "b1", box_side["text"], box_side["type"], tuple(box_side["choices"])
    )
    return aa.run_rules(
        [box], [past], aa.Page(company="Beta Co", company_key="beta co")
    )[0]


@pytest.fixture(scope="module")
def results():
    out = []
    for p in PAIRS:
        for x, y in ((p["a"], p["b"]), (p["b"], p["a"])):
            out.append((p, x, y, _decide(x, y)))
    return out


def test_no_wrong_fill(results):
    wrong = [
        (x["text"], y["text"], d.why)
        for p, x, y, d in results
        if not p["same"] and d.outcome == "fill"
    ]
    assert wrong == []


def test_no_sensitive_fill(results):
    bad = [
        (x["text"], y["text"])
        for p, x, y, d in results
        if p["sensitive"] and d.outcome == "fill"
    ]
    assert bad == []


def test_wrong_cards_at_most_8_percent(results):
    neg = [d for p, _x, _y, d in results if not p["same"]]
    cards = sum(d.outcome == "card" for d in neg)
    assert neg and cards / len(neg) <= WRONG_CARD_MAX, (cards, len(neg))


def test_carry_floors(results):
    pos = [d for p, _x, _y, d in results if p["same"]]
    carried = sum(d.outcome in ("fill", "card") for d in pos)
    filled = sum(d.outcome == "fill" for d in pos)
    assert carried / len(pos) >= CARRIED_FLOOR, (carried, len(pos))
    assert filled >= FILLED_FLOOR, filled
