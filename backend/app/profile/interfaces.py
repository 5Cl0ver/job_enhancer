"""The seams later steps plug into (spec 083, contracts section 5).

Step one ships the simplest working version of each, so a later step swaps
the implementation without touching callers:

- ``Matcher``: a form question → a field. Step one: ``ExactMatcher`` (exact
  cleaned wording or legacy key only; nothing is guessed). Step two's
  ``matcher.RulesMatcher`` keeps the same shape; spec 084 widened
  ``Question`` and ``Match`` (contracts/api.md 1.1), every new part defaulted
  so step one's callers are unchanged.
- ``FieldSuggester``: the AI fallback (research D4). Step one:
  ``NullSuggester``. It receives only the wording and the choice labels, and
  is never called for a sensitive field or a question ``never_sent`` flags
  (``may_suggest``).
- ``emit``: learning events. Step one only logs (keys, never values); step 4
  subscribes here.
"""

import logging
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal, Protocol

from app.profile import catalog, store
from app.profile.clean import clean_question, legacy_key

log = logging.getLogger(__name__)

Layer = Literal[
    "user_wording",
    "shared_wording",
    "catalog_example",
    "seed_wording",
    "legacy_key",
    "attribute",
    "pattern",
    "near",
    "options",
    "ai",
]
# What Job Catcher does with a box (084 research D26): fill it, fill it and
# ask the user to look, let the user pick, never fill it, hand it to the next
# layer, or nothing to match (no words, or a file box).
Decision = Literal["fill", "check", "ask", "never", "fallback", "unknown"]
AiStatus = Literal[
    "off", "used", "cache", "busy", "cap", "timeout", "failed", "refused"
]
LearningEvent = Literal[
    "answer_saved", "answer_changed", "wording_linked", "job_outcome", "resume_kept"
]


@dataclass(frozen=True)
class Question:
    id: str
    text: str
    options: tuple[str, ...] = ()
    site: str | None = None
    page_attrs: dict = field(default_factory=dict)  # 083's name, kept
    # scan.js kind. None (a 083-shaped caller sent none): a select when
    # choices came with it, else a text box (084 contracts/api.md section 2).
    kind: str | None = None
    # autocomplete, type, name, id, automation
    attrs: dict = field(default_factory=dict)
    system: str | None = None  # fillRecord.systemOf(url)
    company: str | None = None  # the page's company (never stored or logged)

    def __post_init__(self) -> None:
        if self.kind is None:
            object.__setattr__(self, "kind", "select" if self.options else "text")
        if not self.attrs and self.page_attrs:
            object.__setattr__(self, "attrs", dict(self.page_attrs))


@dataclass(frozen=True)
class Match:
    id: str
    field_key: str | None
    layer: Layer | None
    score: float
    decision: Decision = "fallback"
    transform: str | None = None  # "negate", only on a yes_no field
    runner_up: str | None = None  # the other field when decision is "ask"
    ai: AiStatus | None = None
    # A sensitive field was a candidate, even if cut (never sent to the AI).
    hint_sensitive: bool = False


@dataclass(frozen=True)
class Suggestion:
    n: int  # the question's place in the batch, from 1
    field_key: str | None
    sure: bool = False
    status: AiStatus = "used"  # "cache" when it came from the cache


class Matcher(Protocol):
    async def match(
        self, db, user_id: uuid.UUID, questions: list[Question]
    ) -> list[Match]: ...


class FieldSuggester(Protocol):
    async def suggest(
        self, wording: str, options: list[str], allowed: list[str]
    ) -> str | None: ...

    async def suggest_many(
        self, db, user, items: list[tuple[str, list[str]]], allowed: list[str]
    ) -> list[Suggestion]: ...


class ExactMatcher:
    """Exact matches only: the user's own wording, a shared wording, a catalog
    example, then a legacy key the user's answers already carry."""

    async def match(
        self, db, user_id: uuid.UUID, questions: list[Question]
    ) -> list[Match]:
        mine = {w.cleaned: w.field_key for w in await store.user_wordings(db, user_id)}
        shared = {w.cleaned: w.field_key for w in await store.shared_wordings(db)}
        by_legacy: dict[str, str] = {}
        for a in await store.user_answers(db, user_id):
            for k in a.legacy_keys or []:
                by_legacy.setdefault(k, a.field_key)
        out = []
        for q in questions:
            cleaned = clean_question(q.text)
            key: str | None = None
            layer: Layer | None = None
            if cleaned and cleaned in mine:
                key, layer = mine[cleaned], "user_wording"
            elif cleaned and cleaned in shared:
                key, layer = shared[cleaned], "shared_wording"
            elif cleaned and catalog.example_field(cleaned):
                key, layer = catalog.example_field(cleaned), "catalog_example"
            else:
                lk = legacy_key(q.text)
                hit = by_legacy.get(lk) or by_legacy.get(q.text) or _catalog_key(q.text)
                if lk and hit:
                    key, layer = hit, "legacy_key"
            out.append(
                Match(
                    q.id,
                    key,
                    layer,
                    1.0 if key else 0.0,
                    decision="fill" if key else "fallback",
                )
            )
        return out


def _catalog_key(text: str) -> str | None:
    """``@how_heard`` / ``@first_name`` sent as the question itself."""
    t = (text or "").strip()
    if not t.startswith("@"):
        return None
    f = catalog.by_legacy_key(t) or catalog.by_profile_key(t[1:])
    return f.id if f else None


class NullSuggester:
    """Step one sends nothing to any AI."""

    async def suggest(self, wording: str, options: list[str], allowed: list[str]):
        return None

    async def suggest_many(self, db, user, items, allowed) -> list[Suggestion]:
        return [Suggestion(n, None, False, "off") for n in range(1, len(items) + 1)]


# The owner's rule: a sensitive question's wording never goes to any AI, even
# one no rule recognises ("Will you require employer support to obtain or
# keep permission to work in this country?", "Send me text messages about my
# application"). Each entry is a concept: a question whose cleaned words hold
# all of an entry's cleaned words (in any order), or a choice label that
# does, is about a sensitive field and is never sent. Reviewed by hand; a
# test checks every sensitive wording of the catalog, the seed, the vectors
# and Job Catcher's bank against it, and that everyday questions still go.
SENSITIVE_CONCEPTS: tuple[str, ...] = (
    # Work authorization, sponsorship, visas, citizenship, clearance.
    "sponsor",
    "visa",
    "h1b",
    "h-1b",
    "immigration",
    "citizen",
    "citizenship",
    "nationality",
    "green card",
    "permanent resident",
    "work permit",
    "permission work",
    "permitted work",
    "authorized",
    "authorised",
    "authorization",
    "authorisation",
    "eligible work",
    "eligible employment",
    "eligibility",
    "right work",
    "legally work",
    "lawfully work",
    "work without restriction",
    "clearance",
    "government employee",
    "unauthorized",
    "legal status",
    "work pass",
    "employment pass",
    "foreign person",
    "foreign national",
    "export control",
    "itar",
    # Self-identification.
    "protected class",
    "maiden",
    "gender",
    "sex",
    "sexual",
    "race",
    "racial",
    "ethnic",
    "ethnicity",
    "hispanic",
    "latino",
    "pronouns",
    "transgender",
    "religion",
    "marital",
    "veteran",
    "military",
    "armed forces",
    "disability",
    "disabled",
    # Age.
    "age",
    "birth",
    "birthday",
    "dob",
    "older",
    "younger",
    "years old",
    "over 18",
    "under 18",
    "least 18",
    "over 21",
    "under 21",
    "least 21",
    "not 18",
    "old enough",
    # Criminal record.
    "criminal",
    "convicted",
    "felony",
    "misdemeanor",
    "arrested",
    "offense",
    "offence",
    "probation",
    "parole",
    "charged crime",
    "employed government",
    # Consent, text messages.
    "consent",
    "sms",
    "text message",
    "text alerts",
    "text me",
    "opt in",
    "opt out",
    "whatsapp",
    # Signature, certifying, declaring.
    "signature",
    "sign",
    "certify",
    "attest",
    "declare",
    "declaration",
)
# Read on the words as written, before cleaning: "EAR" (the Export
# Administration Regulations) only as a whole word in capitals, "texts"
# (the cleaner makes it "text", which a "Text field" label is too), and the
# roots of Spanish work-authorization words.
_RAW_SENSITIVE = re.compile(
    r"(?<![A-Za-z])EAR(?![A-Za-z])|(?i:(?<![a-z])texts(?![a-z]))|(?i:(?<![a-z])(?:autoriz|trabaj|ciudadan|patrocin))"
)
# Common words of other languages that English questions don't use. With a
# letter outside ASCII, they mark a wording as not clearly English: no list
# of English words can read it, so it is held back (review 3).
_FOREIGN_WORDS = frozenset(
    (
        "para", "tiene", "usted", "ustedes", "necesita", "puede", "trabajar",
        "experiencia", "estados", "unidos", "por", "que", "cual", "cuando",
        "donde", "como", "vous", "avez", "etes", "votre", "nous", "pour",
        "avec", "travailler", "sie", "haben", "sind", "ihre", "arbeiten",
        "erfahren", "wie", "uns", "voce", "trabalhar", "possui", "anni",
        "lavorare",
    )
)  # fmt: skip
FUZZY_MIN_LETTERS = 6  # a cleaned word this long may be a typo of a concept's
FUZZY_SCORE = 88  # rapidfuzz ratio: one letter left out or added, not swapped


@lru_cache(maxsize=1)
def _concepts() -> tuple[frozenset[str], ...]:
    out = (frozenset(clean_question(p).split()) for p in SENSITIVE_CONCEPTS)
    return tuple(c for c in out if c)


@lru_cache(maxsize=1)
def _long_concept_words() -> frozenset[str]:
    return frozenset(w for c in _concepts() for w in c if len(w) >= FUZZY_MIN_LETTERS)


@lru_cache(maxsize=4096)
def _near_concept_word(word: str) -> str | None:
    """A concept word this cleaned word is a likely typo of ("citzen" for
    "citizen"): both at least ``FUZZY_MIN_LETTERS`` long, rapidfuzz ratio at
    least ``FUZZY_SCORE`` (a letter left out or added; a letter swapped for
    another, "content" for "consent", is not enough)."""
    from rapidfuzz import fuzz

    if len(word) < FUZZY_MIN_LETTERS:
        return None
    for w in _long_concept_words():
        if fuzz.ratio(word, w) >= FUZZY_SCORE:
            return w
    return None


def clearly_english(text: str) -> bool:
    """No letter outside ASCII and none of ``_FOREIGN_WORDS``. A wording in
    another language can't be read by the English concept list, so it is
    held back rather than guessed at."""
    if any(ch.isalpha() and ord(ch) > 127 for ch in text):
        return False
    words = re.findall(r"[a-z]+", text.lower())
    return not any(w in _FOREIGN_WORDS for w in words)


def _held_back(text: str) -> bool:
    if not text.strip():
        return False
    if not clearly_english(text) or _RAW_SENSITIVE.search(text):
        return True
    words = set(clean_question(text).split())
    if not words:
        return False
    words |= {n for n in map(_near_concept_word, words - _long_concept_words()) if n}
    return any(c <= words for c in _concepts())


def sensitive_words(wording: str, options: Sequence[str] = ()) -> bool:
    """Is the wording (or a choice label) held back from the AI? When its
    cleaned words hold one of ``SENSITIVE_CONCEPTS`` (a cleaned word within
    a letter of a long concept word counts as it), its words as written
    match ``_RAW_SENSITIVE``, or it isn't ``clearly_english``. Then the
    question may be about a sensitive field, whatever the rules made of it
    (the owner's rule)."""
    return any(_held_back(str(t or "")) for t in (wording, *options))


def may_suggest(wording: str, options: Sequence[str], field_key: str | None) -> bool:
    """May a question go to a ``FieldSuggester`` at all? Never for a
    sensitive field, never for a question ``never_sent`` flags, and never
    for one whose words touch a sensitive field (``sensitive_words``)."""
    from app.services.answer_suggest import never_sent

    f = catalog.field(field_key) if field_key else None
    if f is not None and f.sensitive:
        return False
    if sensitive_words(wording, options):
        return False
    return not never_sent(wording, list(options))


async def emit(db, user_id: uuid.UUID, event: LearningEvent, payload: dict) -> None:
    """Step one: a debug log of the event and its keys (never values)."""
    log.debug("profile event %s for %s: %s", event, user_id, sorted(payload))
