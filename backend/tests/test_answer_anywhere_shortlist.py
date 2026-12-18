"""Spec 087 FR-3 (T204): the BM25 shortlist puts a right past question (one
of the same meaning: joined by the committed "same" pairs) in its top 5 for
at least 95% of the committed positive pairs, among every other wording in
the set (research.md section 3 measured it the same way)."""

import json
from pathlib import Path

from app.profile.answer_anywhere.read import reading
from app.profile.answer_anywhere.shortlist import Index

PAIRS = json.loads(
    (Path(__file__).parent / "data" / "answer_anywhere_pairs.json").read_text(
        encoding="utf-8"
    )
)["pairs"]


def _key(side: dict) -> tuple:
    return (side["text"], side["type"], tuple(side["choices"]))


def test_right_past_in_top_5():
    pool = sorted({_key(s) for p in PAIRS for s in (p["a"], p["b"])})
    reads = [reading(t, k, c) for t, k, c in pool]
    pos = {k: i for i, k in enumerate(pool)}
    parent = list(range(len(pool)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for p in PAIRS:
        if p["same"]:
            parent[find(pos[_key(p["a"])])] = find(pos[_key(p["b"])])
    index = Index(reads)
    hits = total = 0
    for p in PAIRS:
        if not p["same"]:
            continue
        for x, y in ((p["a"], p["b"]), (p["b"], p["a"])):
            total += 1
            if _key(x) == _key(y):
                hits += 1  # the same wording: route (a), found by its key
                continue
            want = find(pos[_key(x)])
            q = reads[pos[_key(y)]]
            top = [i for i in index.top(q, 6) if pool[i] != _key(y)][:5]
            hits += any(find(i) == want for i in top)
    assert total > 300
    assert hits / total >= 0.95, (hits, total)


def test_small_lists_are_read_whole():
    reads = [reading(t) for t in ("Phone", "Email", "City")]
    assert Index(reads).top(reading("Mobile"), 20) == [0, 1, 2]
