"""Small text helpers shared by the rules: one way to fold words for matching
in any language, and one way to load the data tables."""

import json
import re
import unicodedata
from functools import cache
from pathlib import Path

_DIR = Path(__file__).parent
_NON_WORD = re.compile(r"[^a-z0-9]+")


def fold(text: str | None) -> str:
    """Lowercase, accents off ("Bérlin" → "berlin", "ß" → "ss"), every run of
    other characters one space. "Sr. Engineer (m/w/d)" → "sr engineer m w d"."""
    raw = unicodedata.normalize("NFKD", (text or "").replace("ß", "ss"))
    raw = "".join(c for c in raw if not unicodedata.combining(c)).lower()
    return _NON_WORD.sub(" ", raw).strip()


def padded(text: str | None) -> str:
    """Folded text with a space at each end, so `` f" {word} " in padded(t)``
    is a whole-word (or whole-phrase) test."""
    return f" {fold(text)} "


def has_phrase(haystack_padded: str, phrase: str) -> bool:
    words = fold(phrase)
    return bool(words) and f" {words} " in haystack_padded


@cache
def table(name: str) -> dict:
    """A data table next to this file (``levels.json``, ``regions.json``)."""
    return json.loads((_DIR / name).read_text(encoding="utf-8"))
