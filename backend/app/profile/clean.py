"""The question cleaner (spec 083, contracts section 1.4).

Two functions:

- ``clean_question(text)``: the store's key for a wording. Unicode-safe
  (research D6): accents are folded, non-Latin letters are kept, filler words
  go, synonyms meet ("How old are you?" and "What is your age?" both clean to
  "age"), and pivot words that change the meaning (not, never, now, numbers…)
  always stay.
- ``legacy_key(text)``: exactly the extension's ``normalizeQuestion``
  (``classify/answers.js``, with ``cleanQuestion`` from ``classify/question.js``),
  so the legacy adapters compute the keys Job Catcher sends. It differs from
  ``apply_learn.normalize``, which skips the numbering step (research, Facts).

Shared test vectors: backend/tests/data/clean_vectors.json.
"""

import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

_DIR = Path(__file__).parent

# ── legacy_key: the extension's cleanQuestion + normalizeQuestion ──────────
# "1)", "(2)", "3.", "4:", "Q5", "Q5.", "Question 6:", "7 -" at the very start
# (never "3.5 GPA?" or "18 or older?").
_JS_NUMBERING = re.compile(
    r"^\s*(?:(?:question|q)\s*\d{1,3}(?:\s*[).:-]|\s)|\(?\d{1,3}\s*(?:\)|[.:](?=\s))"
    r"|\d{1,3}\s+[-–—]\s)\s*",
    re.I,
)
# A help block: "Note:", "NOTE -", "Please note:", "Important:", "Disclaimer:".
_JS_NOTE = re.compile(
    r"\s*(?:\*+\s*)?\b(?:please\s+note|note|important|disclaimer)\s*[:–—-]\s*", re.I
)
_JS_SENTENCE = re.compile(r"(?<=[.!])\s+(?=[A-Z])")


def question_text(text: str | None) -> str:
    """The question as asked: no number in front, no "Note:" block after it
    (the extension's ``cleanQuestion``)."""
    q = re.sub(r"\s+", " ", str(text or "")).strip()
    if not q:
        return ""
    q = _JS_NUMBERING.sub("", q, count=1)
    m = _JS_NOTE.search(q)
    if m:
        before = q[: m.start()].strip()
        after = q[m.end() :].strip()
        if re.search(r"\w{3}", before, re.A):
            q = before
        else:
            end = after.find("?")
            q = after if end < 0 else _JS_SENTENCE.split(after[: end + 1])[-1]
    return re.sub(r"\s*\*+\s*$", "", q).strip()


def legacy_key(text: str | None) -> str:
    """Today's key for a question, exactly as Job Catcher computes it."""
    t = question_text(text).lower()
    t = re.sub(r"\(required\)|\(optional\)|required|optional", " ", t)
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()[:255]


# ── clean_question: the store's Unicode-safe key ───────────────────────────
_NUMBERING = re.compile(r"^\s*(\d+|[a-z])[\).:-]\s+")
_REQUIRED = re.compile(r"\(required\)|\(optional\)|\brequired\b|\boptional\b|\*")
_NOT_WORD = re.compile(r"[^\w\s]|_")
_ENDINGS = ("ions", "ing", "ion", "ed", "es", "s")


@lru_cache(maxsize=8)
def _words(lang: str) -> dict:
    path = _DIR / f"synonyms_{lang}.json"
    if not path.exists():
        path = _DIR / "synonyms_en.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    synonyms = sorted(
        ((tuple(k.split()), v.split()) for k, v in data["synonyms"].items()),
        key=lambda kv: -len(kv[0]),  # multi-word first
    )
    pivots = set(data.get("pivots", ()))
    return {
        "filler": set(data["filler"]) - pivots,
        "synonyms": synonyms,
    }


def _fold(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).casefold()
    t = unicodedata.normalize("NFKD", t)
    return "".join(c for c in t if not unicodedata.combining(c))


def _stem(word: str) -> str:
    if len(word) <= 4 or word.isdigit():
        return word
    for end in _ENDINGS:
        if word.endswith(end) and word.isascii():
            return word[: -len(end)]
    return word


def _synonyms(tokens: list[str], synonyms: list) -> list[str]:
    out: list[str] = []
    i = 0
    while i < len(tokens):
        for key, repl in synonyms:
            if tuple(tokens[i : i + len(key)]) == key:
                out.extend(repl)
                i += len(key)
                break
        else:
            out.append(tokens[i])
            i += 1
    return out


def clean_question(text: str | None, lang: str = "en") -> str:
    """A wording's key in the store: two wordings of one question meet."""
    words = _words(lang)
    t = _fold(question_text(text))
    t = _NUMBERING.sub("", t, count=1)
    t = _REQUIRED.sub(" ", t)
    t = _NOT_WORD.sub(" ", t)
    tokens = [w for w in t.split() if w not in words["filler"]]
    tokens = _synonyms(tokens, words["synonyms"])
    tokens = [_stem(w) for w in tokens]
    return " ".join(tokens)[:255].strip()
