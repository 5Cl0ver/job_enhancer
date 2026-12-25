"""Answer anywhere (spec 087 PR 2): the rules engine behind answer once.

``run_rules(boxes, past, page)`` decides, for each open box, ``fill``,
``card`` or ``none`` against the user's own past questions, with no AI and
no value:

- ``read``: each wording → concept tokens and slots (LRU, employer text only).
- ``shortlist``: BM25 top 20 of the past questions.
- ``decide``: vetoes, blocks, the four fill routes, bare labels, FR-9.
- here: skips (hidden and repeatable-section boxes, FR-11), two equal bare
  labels on one form (FR-7), and precedence (FR-10): the user's own link,
  then exact, canonical and catalog fills; fills on more than one field come
  back as ``also`` so the caller cards them when the values differ.

Kept pure: the caller (``answer_once``) reads past questions and values.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime

from app.profile.answer_anywhere import decide as rules
from app.profile.answer_anywhere.decide import Ctx, Verdict
from app.profile.answer_anywhere.read import Reading, lexicon, reading
from app.profile.answer_anywhere.score import table
from app.profile.answer_anywhere.shortlist import TOP, Index
from app.profile.clean import clean_question

__all__ = [
    "Ctx",
    "NewBox",
    "PastQ",
    "Page",
    "Decision",
    "run_rules",
    "read_past",
    "Index",
    "version",
]


def version() -> str:
    """Lexicon + IDF version: part of every cache key that holds readings."""
    return f"{lexicon().version}.{table().version}"


@dataclass(frozen=True)
class NewBox:
    id: str
    question: str
    kind: str = "text"
    options: tuple[str, ...] = ()
    ctx: Ctx = Ctx()


@dataclass(frozen=True)
class PastQ:
    """One past question (its wording, never its value)."""

    handle: str
    wording: str
    kind: str = "text"
    choices: tuple[str, ...] = ()
    field_key: str = ""
    company_key: str | None = None
    answered_at: datetime | None = None
    sensitive: bool = False


@dataclass(frozen=True)
class Page:
    company: str = ""
    company_key: str | None = None
    # (clean_question(box wording), field_key) → (verdict, by)
    links: Mapping[tuple[str, str], tuple[str, str]] = field(default_factory=dict)
    now: datetime | None = None


@dataclass(frozen=True)
class Decision:
    box: str
    outcome: str  # fill / card / none
    why: str
    handle: str | None = None
    field_key: str | None = None
    score: float = 0.0
    route: str | None = None
    sensitive: bool = False
    also: tuple[str, ...] = ()  # other fields that would fill: compare values


def read_past(past: Sequence[PastQ]) -> list[Reading]:
    return [reading(p.wording, p.kind, tuple(p.choices), "") for p in past]


_ROUTE_RANK = {"link": 0, "exact": 1, "canonical": 2, "catalog": 3}


def run_rules(
    boxes: Sequence[NewBox],
    past: Sequence[PastQ],
    page: Page = Page(),
    *,
    readings: Sequence[Reading] | None = None,
    index: Index | None = None,
) -> list[Decision]:
    """One decision per box, in the boxes' order."""
    readings = list(readings) if readings is not None else read_past(past)
    index = index or Index(readings)
    company = page.company or ""
    co_key = (page.company_key or "").strip().lower() or None
    box_reads = {
        b.id: reading(b.question, b.kind, tuple(b.options), company) for b in boxes
    }
    bare = Counter(r.cleaned for r in box_reads.values() if r.bare and r.cleaned)
    out: list[Decision] = []
    for b in boxes:
        if b.ctx.hidden or b.ctx.repeatable or rules.in_entry(b.question, b.ctx):
            out.append(Decision(b.id, "none", "skipped"))
            continue
        br = box_reads[b.id]
        if not br.cleaned:
            out.append(Decision(b.id, "none", "empty"))
            continue
        box_clean = clean_question(b.question)
        fills: list[tuple[Verdict, PastQ]] = []
        cards: list[tuple[Verdict, PastQ]] = []
        for i in index.top(br, TOP):
            p, pr = past[i], readings[i]
            link = page.links.get((box_clean, p.field_key))
            v = rules.decide(
                pr,
                br,
                ctx=b.ctx,
                same_company=bool(co_key and p.company_key and p.company_key == co_key),
                past_field=p.field_key or None,
                linked=link == ("same", "you"),
                blocked=link == ("different", "you"),
                answered_at=p.answered_at,
                now=page.now,
                same_form=br.bare and bare[br.cleaned] > 1,
                past_sensitive=p.sensitive,
            )
            if v.outcome == "fill":
                fills.append((v, p))
            elif v.outcome == "card":
                cards.append((v, p))
        if fills:
            fills.sort(
                key=lambda vp: (
                    _ROUTE_RANK.get(vp[0].route or "", 9),
                    -vp[0].score,
                    vp[1].handle,
                )
            )
            v, p = fills[0]
            others = tuple(
                sorted(
                    {q.field_key for _v, q in fills[1:] if q.field_key != p.field_key}
                )
            )
            out.append(
                Decision(
                    b.id,
                    "fill",
                    v.why,
                    p.handle,
                    p.field_key,
                    round(v.score, 4),
                    v.route,
                    v.sensitive,
                    others,
                )
            )
            continue
        if cards:
            cards.sort(key=lambda vp: (vp[0].route is None, -vp[0].score, vp[1].handle))
            v, p = cards[0]
            out.append(
                Decision(
                    b.id,
                    "card",
                    v.why,
                    p.handle,
                    p.field_key,
                    round(v.score, 4),
                    v.route,
                    v.sensitive,
                )
            )
            continue
        out.append(Decision(b.id, "none", "no_match"))
    return out
