"""The rules matcher's speed (spec 084, T009; SC-004, research D48).

``POST /v1/profile/resolve`` sits between the click and the fill on every
page, so 100 questions with no AI must answer in under 300 ms at the 95th
percentile on the test machine. This times the matcher's whole part of it
(the user's tables, one query each, and steps 0 to 10 for every question)
over 100 mixed questions from Job Catcher's bank, with a user who has
taught some wordings of their own. No AI and no network.

Timing depends on the machine: the test is marked ``speed`` and is skipped
when ``SKIP_SPEED_TESTS`` is set (a slow CI runner). Run it locally:
``pytest -m speed``.
"""

import json
import os
import statistics
import time
import uuid
from pathlib import Path

import pytest

from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher, data
from app.profile.models import ProfileWording

pytestmark = [
    pytest.mark.speed,
    pytest.mark.skipif(
        bool(os.environ.get("SKIP_SPEED_TESTS")),
        reason="SKIP_SPEED_TESTS is set (a slow runner)",
    ),
]

BANK = (
    Path(__file__).resolve().parents[2]
    / "extension"
    / "test"
    / "questions"
    / "public-bank.json"
)
P95_LIMIT = 0.300  # seconds, SC-004
RUNS = 40

# Boxes a page gives with attributes and a hiring system (step 4).
ATTRIBUTED = [
    Question("a1", "First name", kind="text", attrs={"autocomplete": "given-name"}),
    Question("a2", "Email", kind="text", attrs={"type": "email"}),
    Question("a3", "Phone", kind="text", attrs={"type": "tel"}),
    Question(
        "a4",
        "Legal first name",
        kind="text",
        attrs={"automation": "legalNameSection_firstName"},
        system="workday",
    ),
    Question("a5", "Postal code", kind="text", attrs={"autocomplete": "postal-code"}),
]


def _questions() -> list[Question]:
    """100 mixed questions: every kind and meaning in the bank, look-alikes
    too, plus boxes with attributes."""
    items = json.loads(BANK.read_text("utf-8"))["items"]
    picked = items[:: len(items) // (100 - len(ATTRIBUTED))][: 100 - len(ATTRIBUTED)]
    qs = [
        Question(
            id=it["id"],
            text=it["question"],
            options=tuple(it.get("options") or ()),
            kind=it["kind"],
            company="Larkspur",
        )
        for it in picked
    ]
    return qs + ATTRIBUTED


async def _taught(db, user_id) -> None:
    """Thirty wordings the user linked themselves (the exact and near pools)."""
    for i in range(30):
        text = f"What is your favourite tool number {i} for this role"
        db.add(
            ProfileWording(
                id=uuid.uuid4(),
                user_id=user_id,
                cleaned=clean_question(text),
                original=text,
                field_key="contact.first_name" if i % 2 else "app.how_heard",
                linked_by="you",
                from_form=True,
            )
        )
    await db.flush()


def test_the_questions_are_mixed():
    qs = _questions()
    assert len(qs) == 100
    assert len({q.kind for q in qs}) >= 5  # radio, select, combobox, checkbox, text
    assert any(q.options for q in qs) and any(q.attrs for q in qs)


async def test_100_questions_under_300_ms_at_p95(db_session, test_user):
    await _taught(db_session, test_user.id)
    qs = _questions()
    data()  # loaded once per process (D48), not timed
    m = RulesMatcher()
    await m.match(db_session, test_user.id, qs)  # warm the session
    times = []
    for _ in range(RUNS):
        start = time.perf_counter()
        out = await m.match(db_session, test_user.id, qs)
        times.append(time.perf_counter() - start)
        assert len(out) == 100
    p95 = statistics.quantiles(times, n=20)[-1]
    assert p95 < P95_LIMIT, (
        f"p95 {p95 * 1000:.0f} ms (median {statistics.median(times) * 1000:.0f} ms)"
    )
