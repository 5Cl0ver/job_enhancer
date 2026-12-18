"""Similarity of two readings (spec 087 FR-2).

similarity = 0.8 × IDF cosine over concept stems + 0.2 × letter-trigram
cosine, raised toward the choice overlap when both boxes list 3 or more
choices. The IDF table is the static, versioned ``data/idf_087_en.json``
(built by ``scripts/build_idf_087.py`` from catalog examples, seed wordings
and the public question bank only: never users' data, never the eval set).
Scores only rank and open cards; they never open a fill by themselves.
"""

from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache

from app.profile.answer_anywhere.read import IDF_FILE, Reading

W_CHAR = 0.20


@dataclass(frozen=True)
class Idf:
    n: int
    df: dict[str, int]
    avgdl: float
    version: str

    def idf(self, t: str) -> float:
        d = self.df.get(t, 0)
        return math.log(1 + (self.n - d + 0.5) / (d + 0.5))


@lru_cache(maxsize=1)
def table() -> Idf:
    raw = json.loads(IDF_FILE.read_text(encoding="utf-8"))
    return Idf(
        n=int(raw["n"]),
        df={k: int(v) for k, v in raw["df"].items()},
        avgdl=float(raw["avgdl"]),
        version=str(raw["version"]),
    )


@lru_cache(maxsize=20_000)
def _vec(stems: tuple[str, ...]) -> tuple[dict[str, float], float]:
    t = table()
    v = {s: t.idf(s) * c for s, c in Counter(stems).items()}
    return v, math.sqrt(sum(x * x for x in v.values()))


def idf_cos(a: Reading, b: Reading) -> float:
    (va, na), (vb, nb) = _vec(a.stems), _vec(b.stems)
    if not na or not nb:
        return 0.0
    if len(va) > len(vb):
        va, vb = vb, va
    return sum(v * vb.get(s, 0.0) for s, v in va.items()) / (na * nb)


@lru_cache(maxsize=20_000)
def _grams(t: str) -> tuple[dict[str, int], float]:
    t = f"  {t} "
    g = Counter(t[i : i + 3] for i in range(len(t) - 2))
    return g, math.sqrt(sum(v * v for v in g.values()))


def char_cos(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    (ga, na), (gb, nb) = _grams(a), _grams(b)
    if not na or not nb:
        return 0.0
    if len(ga) > len(gb):
        ga, gb = gb, ga
    return sum(v * gb.get(g, 0) for g, v in ga.items()) / (na * nb)


def choice_overlap(a: Reading, b: Reading) -> float | None:
    """Jaccard of the two choice lists; None when either has none."""
    if not a.opts or not b.opts:
        return None
    return len(a.opts & b.opts) / len(a.opts | b.opts)


def similarity(a: Reading, b: Reading) -> float:
    s = (1 - W_CHAR) * idf_cos(a, b) + W_CHAR * char_cos(
        " ".join(a.stems), " ".join(b.stems)
    )
    if len(a.opts) >= 3 and len(b.opts) >= 3:
        oj = choice_overlap(a, b) or 0.0
        s = max(s, 0.5 * s + 0.5 * oj)
    return s


def bm25(query: Reading, doc: Reading, k1: float = 1.2, b: float = 0.75) -> float:
    t = table()
    tf = Counter(doc.stems)
    dl = len(doc.stems)
    s = 0.0
    for term in set(query.stems):
        f = tf.get(term)
        if f:
            s += t.idf(term) * f * (k1 + 1) / (f + k1 * (1 - b + b * dl / t.avgdl))
    return s
