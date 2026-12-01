"""A bot's own rules and a résumé type's level words, changed one tap at a
time (spec 046 E, FR-028/029). Pure: lists in, lists out.

- ``bot.rules``: {"exclude": [words], "skip_companies": [names],
  "dismissed": [offer keys], "allow": [words let through for this bot]}.
- ``track.level_words``: {"too_senior": [words], "fine": [words]}; a word
  is in one list at most (the newest choice wins).
"""

from __future__ import annotations

from collections.abc import Iterable

from app.services.scout_rules.text import fold

MAX_WORD = 40
MAX_WORDS = 30
MAX_COMPANIES = 100
MAX_DISMISSED = 100


def clean(value: str | None, limit: int = MAX_WORD) -> str:
    """One word or name: spaces tidied, cut to ``limit``; raises ValueError
    when nothing is left."""
    text = " ".join(str(value or "").split())[:limit].strip()
    if not fold(text):
        raise ValueError("Give a word")
    return text


def add(items: Iterable[str] | None, value: str, cap: int) -> list[str]:
    """``value`` added once (any case), keeping the order; at most ``cap``."""
    out = [str(i) for i in items or []]
    if any(fold(i) == fold(value) for i in out):
        return out
    if len(out) >= cap:
        raise ValueError(f"Up to {cap} at most")
    return [*out, value]


def remove(items: Iterable[str] | None, value: str) -> list[str]:
    return [str(i) for i in items or [] if fold(i) != fold(value)]


def bot_rules(raw: dict | None) -> dict:
    r = dict(raw or {})
    return {
        "exclude": [str(w) for w in r.get("exclude") or []][:MAX_WORDS],
        "skip_companies": [str(c) for c in r.get("skip_companies") or []][
            :MAX_COMPANIES
        ],
        "dismissed": [str(k) for k in r.get("dismissed") or []][-MAX_DISMISSED:],
        # Words let through for this bot only, even when the profile or the
        # résumé type avoids them (049 D).
        "allow": [str(w) for w in r.get("allow") or []][:MAX_WORDS],
    }


def level_words(raw: dict | None) -> dict:
    r = dict(raw or {})
    return {
        "too_senior": [str(w) for w in r.get("too_senior") or []][:MAX_WORDS],
        "fine": [str(w) for w in r.get("fine") or []][:MAX_WORDS],
    }


def set_level(raw: dict | None, word: str, *, fine: bool) -> dict:
    """A word moved to "fine" (never a level) or "too senior"."""
    words = level_words(raw)
    to, other = ("fine", "too_senior") if fine else ("too_senior", "fine")
    words[other] = remove(words[other], word)
    words[to] = add(words[to], word, MAX_WORDS)
    return words


def clean_level_words(raw: dict | None) -> dict:
    """The editor's whole lists, made safe: tidy, no repeats, a word in one
    list only (a word in both counts as "fine": keep when in doubt)."""
    words = level_words(raw)
    fine: list[str] = []
    for w in words["fine"]:
        fine = add(fine, clean(w), MAX_WORDS)
    senior: list[str] = []
    for w in words["too_senior"]:
        w = clean(w)
        if not any(fold(f) == fold(w) for f in fine):
            senior = add(senior, w, MAX_WORDS)
    return {"too_senior": senior, "fine": fine}
