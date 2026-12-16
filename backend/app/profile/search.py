"""Find any field (spec 083, contracts 1.3).

One search over field names, catalog example wordings, shared wordings, the
user's own wordings and the answers themselves. The query and every
candidate are cleaned the same way (``clean_question``), so "how old" finds
Age and "salary" finds Pay. Pure Python over the user's rows: one SELECT for
answers, one for wordings, one for shared wordings, plus the cached catalog.
"""

import uuid
from dataclasses import dataclass
from functools import lru_cache

from app.profile import catalog, read, store
from app.profile.clean import clean_question

# The catalog's labels and examples are cleaned once.
_clean = lru_cache(maxsize=4096)(clean_question)

# Scores (contracts 1.3)
LABEL, USER_WORDING, EXAMPLE, PREFIX, OVERLAP, VALUE = 1.0, 0.95, 0.9, 0.8, 0.7, 0.6


@dataclass(frozen=True)
class Hit:
    field_key: str
    label: str
    section: str
    match: str  # label, wording, synonym, value, example
    matched_text: str
    answer: read.Answer | None
    score: float


def _score(q: str, cand: str, exact: float) -> float:
    if not cand:
        return 0.0
    if cand == q:
        return exact
    if cand.startswith(q + " ") or (len(q) >= 3 and cand.startswith(q)):
        return PREFIX
    a, b = set(q.split()), set(cand.split())
    return OVERLAP * len(a & b) / len(a | b) if a and b else 0.0


def _kind(match: str, raw_q: str, text: str, score: float, exact: float) -> str:
    """An exact hit the raw words don't show is a synonym hit."""
    if score == exact and raw_q.lower().strip(" ?") not in text.lower():
        return "synonym" if match in {"label", "example"} else match
    return match


async def search(
    db,
    user_id: uuid.UUID,
    q: str,
    *,
    limit: int = 20,
    include_values: bool = True,
) -> list[Hit]:
    """Best hit per field, by score then section order. ``include_values``
    is the user searching their own profile: values (sensitive ones too) are
    matched and shown. Without it only non-sensitive answers are shown."""
    cq = clean_question(q)
    if not cq:
        return []
    loaded = await read._load(db, user_id)
    by_key = loaded.everywhere()
    shared = await store.shared_wordings(db)

    best: dict[str, tuple[float, str, str]] = {}

    def offer(key: str, score: float, match: str, text: str) -> None:
        if score > 0 and score > best.get(key, (0.0, "", ""))[0]:
            best[key] = (score, match, text)

    live_custom = {k: c for k, c in loaded.custom.items() if c.merged_into is None}
    for f in catalog.CATALOG.fields:
        s = _score(cq, _clean(f.label), LABEL)
        offer(f.id, s, _kind("label", q, f.label, s, LABEL), f.label)
        for text in f.examples.get("en", ()):
            s = _score(cq, _clean(text), EXAMPLE)
            offer(f.id, s, _kind("example", q, text, s, EXAMPLE), text)
    for cf in live_custom.values():
        s = _score(cq, clean_question(cf.label), LABEL)
        offer(cf.key, s, "label", cf.label)
    for w in shared:
        if catalog.field(w.field_key) is not None:
            offer(w.field_key, _score(cq, w.cleaned, EXAMPLE), "wording", w.original)
    for w in loaded.wordings:
        if catalog.field(w.field_key) is None and w.field_key not in live_custom:
            continue
        offer(w.field_key, _score(cq, w.cleaned, USER_WORDING), "wording", w.original)

    if include_values:
        needle = q.strip().lower()
        for key, a in by_key.items():
            text = a.value_text or ""
            if text and (needle in text.lower() or cq in clean_question(text)):
                offer(key, VALUE, "value", text)

    hits = []
    for key, (score, match, text) in best.items():
        f = catalog.field(key)
        cf = live_custom.get(key)
        if f is None and cf is None:
            continue
        section = f.section if f else ("essays" if cf.type == "essay" else "other")
        sensitive = f.sensitive if f else bool(cf.sensitive)
        a = by_key.get(key)
        show = (
            a is not None and a.value is not None and (include_values or not sensitive)
        )
        hits.append(
            Hit(
                field_key=key,
                label=f.label if f else cf.label,
                section=section,
                match=match,
                matched_text=text,
                answer=read._view(a, loaded) if show else None,
                score=round(score, 4),
            )
        )
    hits.sort(
        key=lambda h: (
            -h.score,
            catalog.SECTION_ORDER.get(h.section, 99),
            catalog.ORDER.get(h.field_key, 10_000),
        )
    )
    return hits[:limit]
