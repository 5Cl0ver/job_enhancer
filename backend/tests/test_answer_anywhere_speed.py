"""Spec 087 SC-6 (eval.md section 4): the rules phase for 50 boxes against
300 past questions, with the user's readings and index cached (as answer
once keeps them), stays under 1 s a page. The full measurement, cold pages
included, is ``scripts/bench_answer_anywhere.py`` in
``docker run --cpus=0.1 --memory=512m``. Set ``SKIP_SPEED_TESTS=1`` on a
slow runner."""

import os
import random
import time

import pytest

from app.profile import answer_anywhere as aa

pytestmark = pytest.mark.skipif(
    os.environ.get("SKIP_SPEED_TESTS") == "1", reason="slow runner"
)

SKILLS = ["Python", "Java", "SQL", "Excel", "React", "AWS", "Kotlin", "Go"]
PLACES = ["Texas", "Ohio", "Canada", "Seattle", "Boston", "Denver"]
TEMPLATES = [
    "How many years of {s} experience do you have?",
    "Do you have at least {n} years of experience with {s}?",
    "Are you willing to relocate to {p}?",
    "Can you commute to our {p} office {n} days a week?",
    "Have you used {s} in a production setting?",
    "Do you hold a certification in {s}?",
]


def _wordings(rng, n):
    return [
        rng.choice(TEMPLATES).format(
            s=rng.choice(SKILLS), p=rng.choice(PLACES), n=rng.randint(1, 9)
        )
        for _ in range(n)
    ]


def test_fifty_boxes_against_300_past_under_a_second():
    rng = random.Random(87)
    past = [
        aa.PastQ(f"w{i:04d}", w, "radio", ("Yes", "No"), field_key=f"custom.q{i}")
        for i, w in enumerate(_wordings(rng, 300))
    ]
    readings = aa.read_past(past)
    index = aa.Index(readings)
    times = []
    for _page in range(5):
        boxes = [
            aa.NewBox(f"b{i}", w, "radio", ("Yes", "No"))
            for i, w in enumerate(_wordings(rng, 50))
        ]
        aa.run_rules(
            boxes, past, aa.Page(), readings=readings, index=index
        )  # box readings warm
        t0 = time.perf_counter()
        out = aa.run_rules(boxes, past, aa.Page(), readings=readings, index=index)
        times.append(time.perf_counter() - t0)
        assert len(out) == 50
    assert max(times) <= 1.0, times
