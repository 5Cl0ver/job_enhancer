"""Learning from skips (spec 046 E, FR-029): rules, no AI. Pure.

When the user skips 3 or more jobs the same way, the bot offers one rule
("You skipped 3 contract jobs — stop showing those?"). The rule is made only
when the user says yes; a "no" is remembered so the same offer never comes
back.

Patterns:
- a skip reason that maps to a word ("Contract" → the word "contract");
- one company skipped 3+ times;
- a word in 3+ skipped titles that isn't in the user's own titles.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from app.services.scout_rules.text import fold

AT_LEAST = 3
MAX_OFFERS = 2
# Skip reason chips the app offers (frontend REASONS); "" = no reason.
SKIP_REASONS = (
    "contract",
    "too_senior",
    "too_far",
    "pay",
    "not_my_field",
    "company",
    "other",
)
# A reason that names a word the bot can leave out.
_REASON_WORD = {"contract": "contract"}
# Words too common to be a pattern.
_STOP = {
    "and",
    "for",
    "the",
    "with",
    "job",
    "jobs",
    "remote",
    "hybrid",
    "onsite",
    "site",
    "full",
    "time",
    "part",
    "new",
    "level",
}


@dataclass(frozen=True)
class Skip:
    reason: str | None
    title: str
    company: str


@dataclass(frozen=True)
class Offer:
    key: str
    kind: str  # "exclude_word" | "skip_company"
    value: str
    count: int
    text: str


def _words(title: str) -> set[str]:
    return {w for w in fold(title).split() if not w.isdigit()}


def offers(
    skips: Sequence[Skip],
    *,
    own_titles: Iterable[str] = (),
    excluded: Iterable[str] = (),
    skipped_companies: Iterable[str] = (),
    dismissed: Iterable[str] = (),
) -> list[Offer]:
    """The rules worth offering now, strongest first (at most two)."""
    no = {str(k) for k in dismissed}
    have_words = {fold(w) for w in excluded}
    have_companies = {fold(c) for c in skipped_companies}
    own = set()
    for t in own_titles:
        own |= _words(t)
    out: list[Offer] = []

    reasons = Counter(s.reason for s in skips if s.reason in _REASON_WORD)
    for reason, n in reasons.items():
        word = _REASON_WORD[reason]
        key = f"word:{word}"
        if n >= AT_LEAST and word not in have_words and key not in no:
            out.append(
                Offer(
                    key,
                    "exclude_word",
                    word,
                    n,
                    f"You skipped {n} {word} jobs — stop showing jobs with "
                    f'"{word}" in the title?',
                )
            )

    companies = Counter(fold(s.company) for s in skips if s.company.strip())
    names = {fold(s.company): s.company.strip() for s in skips}
    for key_name, n in companies.most_common():
        key = f"company:{key_name}"
        if n < AT_LEAST:
            break
        if key_name in have_companies or key in no:
            continue
        name = names[key_name]
        out.append(
            Offer(
                key,
                "skip_company",
                name,
                n,
                f"You skipped {n} jobs at {name} — stop showing {name}?",
            )
        )

    titles: Counter[str] = Counter()
    for s in skips:
        for w in _words(s.title):
            if len(w) >= 3 and w not in _STOP and w not in own:
                titles[w] += 1
    for word, n in titles.most_common():
        key = f"word:{word}"
        if n < AT_LEAST:
            break
        if word in have_words or key in no or any(o.key == key for o in out):
            continue
        shown = word.title() if word.isalpha() else word
        out.append(
            Offer(
                key,
                "exclude_word",
                shown,
                n,
                f'You skipped {n} jobs with "{shown}" in the title — stop '
                "showing those?",
            )
        )
    out.sort(key=lambda o: -o.count)
    return out[:MAX_OFFERS]
