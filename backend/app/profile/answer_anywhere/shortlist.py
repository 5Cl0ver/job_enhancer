"""BM25 shortlist over a user's past questions (spec 087 FR-3).

``Index(readings)`` is built once per user's past list (kept beside it in
answer once's ``_PAST_CACHE``); ``top(query, k)`` gives the indexes of the
``k`` past questions sharing the most weighted stems, best first. Ties keep
the past list's order. Holds stems only, never a value.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from functools import lru_cache

from app.profile.answer_anywhere.read import Reading, phrases
from app.profile.answer_anywhere.score import table

TOP = 20
K1 = 1.2
B = 0.75


@lru_cache(maxsize=1)
def _parents() -> dict[str, tuple[str, ...]]:
    """A concept's family, from the names alone: ``#fullname`` → ``#name``,
    ``#countrycode`` → ``#country``, ``#homephone`` → ``#phone``. Used to find
    candidates only; deciding never reads it."""
    names = {c for _k, c in phrases()}
    out = {}
    for c in names:
        ps = tuple(
            "#" + p
            for p in names
            if p != c and len(p) >= 4 and (c.startswith(p) or c.endswith(p))
        )
        if ps:
            out["#" + c] = ps
    return out


def terms(r: Reading) -> list[str]:
    fam = _parents()
    out = list(r.stems)
    for s in r.stems:
        out += fam.get(s, ())
    return out


class Index:
    def __init__(self, readings: Sequence[Reading]):
        self.n = len(readings)
        self.postings: dict[str, list[tuple[int, int]]] = {}
        self.lengths: list[int] = []
        for i, r in enumerate(readings):
            ts = terms(r)
            self.lengths.append(len(ts))
            for s, c in Counter(ts).items():
                self.postings.setdefault(s, []).append((i, c))

    def scores(self, query: Reading) -> dict[int, float]:
        t = table()
        out: dict[int, float] = {}
        for term in set(terms(query)):
            posts = self.postings.get(term)
            if not posts:
                continue
            w = t.idf(term)
            for i, f in posts:
                dl = self.lengths[i]
                out[i] = out.get(i, 0.0) + w * f * (K1 + 1) / (
                    f + K1 * (1 - B + B * dl / t.avgdl)
                )
        return out

    def top(self, query: Reading, k: int = TOP) -> list[int]:
        """The ``k`` best past questions; with ``k`` or fewer, all of them."""
        if self.n <= k:
            return list(range(self.n))
        sc = self.scores(query)
        ranked = sorted(sc, key=lambda i: (-sc[i], i))
        return ranked[:k]
