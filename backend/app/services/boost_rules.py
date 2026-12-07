"""Smart boost's safety rules, without AI (spec 049 US9, FR-015, FR-017).

Pure: text in, decisions out. The helpers in ``smart_helpers`` ask these
before and after every AI call.

- ``private_kind``: questions an AI draft is never written for: self-ID,
  consent, legal facts (work authorization, sponsorship, criminal history,
  age) and pay, plus secrets (passwords, ID numbers). The same words Job
  Catcher's guards use (``apply_learn``, ``classify/profileKeys.js``).
- ``profile_answer``: the profile's own answer to one of those, when it
  has one (then it is reused, never asked).
- ``no_new_facts``: a reworded bullet keeps only the facts it had. Every
  number, date, title word and name in the rewording must already be in the
  bullet; a skill or tool must be in the bullet or the résumé. Anything
  else and the rewording is dropped.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from app.services import match
from app.services.apply_learn import _CONSENT, _LEGAL, _PRIVATE, _SELF_ID
from app.services.field_data import lookup
from app.services.secret_answers import is_secret_question

# --------------------------------------------------------------------------- #
# Questions AI never drafts (FR-017)
# --------------------------------------------------------------------------- #

SELF_ID, CONSENT, LEGAL, AGE, SALARY, SECRET = (
    "self_id",
    "consent",
    "legal",
    "age",
    "salary",
    "secret",
)
_AGE = re.compile(
    r"\bhow old\b|\bage\b|years of age|\b(?:18|eighteen|21|twenty[- ]one)\b"
    r".{0,25}\b(?:years|older|old|over)\b|\b(?:over|under) (?:the age of )?(?:18|21)\b|"
    r"\bminor\b|\bbirth\b",
    re.I,
)
_SALARY = re.compile(
    r"salary|compensation|\bpay\b|\bwages?\b|hourly rate|\brate of pay\b|"
    r"pay rate|expected (?:pay|rate)|desired (?:pay|rate)|\bbonus\b|\bequity\b|"
    r"\$\s?\d",
    re.I,
)
_SPONSOR = re.compile(r"sponsor|visa\b|h-?1b|immigration", re.I)
# The profile's answers are reused only for the exact question they answer.
_ASKS_SPONSOR = re.compile(
    r"\b(?:will|do|would)\s+you\s+(?:now\s+or\s+in\s+the\s+future\s+)?"
    r"(?:require|need)\b.*\bsponsor",
    re.I,
)
_WITHOUT = re.compile(r"\bwithout\b", re.I)
# "18 or older", "at least 18", "over the age of 18" (not 21: over_18 doesn't
# say that).
_OVER_18 = re.compile(
    r"\b(?:at least|over)\s+(?:the\s+age\s+of\s+)?(?:18|eighteen)\b|"
    r"\b(?:18|eighteen)\s+(?:years\s+)?(?:of\s+age\s+|old\s+)?or\s+(?:older|over)\b",
    re.I,
)
_NOT_OVER = re.compile(r"\bunder\b|\bminor\b|how old|\b21\b|twenty[- ]one", re.I)
_DESIRED = re.compile(r"desired|expected|expectation", re.I)
_PAST_PAY = re.compile(r"current|previous|last|present|prior", re.I)
# Screening a person: drug tests, references, past firings. Theirs to answer.
SCREENING = "screening"
_SCREENING = re.compile(
    r"\bdrug|\bscreen(?:ing)?\b|\breferences?\b|\breferee|terminat|\bfired\b|"
    r"\bdismissed\b",
    re.I,
)
_AUTHORIZED = re.compile(
    r"authori[sz]ed to work|work authori[sz]ation|legally (?:eligible|authori[sz]ed|"
    r"able|entitled)|right to work|eligib\w* to work|work permit",
    re.I,
)
# Job Catcher's sensitive kinds (profileKeys.js SENSITIVE_KINDS) by their words.
_SENSITIVE_KINDS = (
    ("hispanic", re.compile(r"hispanic|latin[ox]", re.I)),
    ("race", re.compile(r"\brace\b|racial|ethnic", re.I)),
    ("gender", re.compile(r"gender|\bsex\b", re.I)),
    ("veteran", re.compile(r"veteran|military|armed forces|protected vet", re.I)),
    ("disability", re.compile(r"disab(?:led|ilit)|handicap", re.I)),
)


def private_kind(question: str) -> str | None:
    """Why no AI draft is written for this question, or None (any other)."""
    q = " ".join(str(question or "").split())
    if not q:
        return None
    if _PRIVATE.search(q) or is_secret_question(q):  # codes too (spec 055)
        return SECRET
    if _SELF_ID.search(q):
        return SELF_ID
    if _LEGAL.search(q):
        return LEGAL
    if _CONSENT.search(q):
        return CONSENT
    if _SALARY.search(q):
        return SALARY
    if _AGE.search(q):
        return AGE
    if _SCREENING.search(q):
        return SCREENING
    return None


def _pick(choices: Sequence[str], want: str) -> str | None:
    """The site's choice that says ``want`` (a yes/no), or None."""
    want = want.lower()
    for c in choices:
        first = re.split(r"[\s,.:;-]+", c.strip().lower(), maxsplit=1)[0]
        if first == want:
            return c
    return None


def _yes_no(value: bool | None, choices: Sequence[str]) -> str | None:
    if value is None:
        return None
    word = "yes" if value else "no"
    if not choices:
        return word.capitalize()
    return _pick(choices, word)


def profile_answer(
    kind: str, question: str, profile: Any, choices: Sequence[str] = ()
) -> str | None:
    """The profile's own answer to a private question, or None. Self-ID is
    answered only from what the user turned on for that kind (one choice, the
    site's own); consent and secrets never."""
    if profile is None:
        return None
    q = " ".join((question or "").split())
    if kind == LEGAL:
        asks_sponsor = bool(_ASKS_SPONSOR.search(q)) and not _WITHOUT.search(q)
        asks_authorized = bool(_AUTHORIZED.search(q))
        if asks_sponsor and not asks_authorized:
            return _yes_no(getattr(profile, "requires_sponsorship", None), choices)
        if asks_authorized and not _SPONSOR.search(q):
            return _yes_no(getattr(profile, "authorized_to_work", None), choices)
        return None  # both in one question, or anything else: theirs to answer
    if kind == AGE:
        if _OVER_18.search(q) and not _NOT_OVER.search(q):
            return _yes_no(getattr(profile, "over_18", None), choices)
        return None
    if kind == SALARY:
        pay = getattr(profile, "desired_salary", None)
        if not pay or choices or not _DESIRED.search(q) or _PAST_PAY.search(q):
            return None
        return str(int(pay))
    if kind == SELF_ID:
        if not choices:
            return None  # only ever the site's own choice
        saved: Mapping = getattr(profile, "sensitive_answers", None) or {}
        for name, words in _SENSITIVE_KINDS:
            if not words.search(q):
                continue
            entry = saved.get(name) or {}
            if not isinstance(entry, Mapping) or not entry.get("on"):
                return None
            mine = [str(c) for c in entry.get("choices") or [] if str(c).strip()]
            folded = {c.strip().lower(): c for c in choices}
            return next((folded[m.lower()] for m in mine if m.lower() in folded), None)
        return None
    return None


# --------------------------------------------------------------------------- #
# No new facts in a reworded bullet (FR-017, SC-008)
# --------------------------------------------------------------------------- #

MAX_GROWTH = 1.6
MAX_EXTRA = 60
_NUMBER = re.compile(
    r"(?P<pre>[$€£¥])?\s?(?P<num>\d[\d,]*(?:\.\d+)?)\s?"
    r"(?P<unit>%|percent\b|x\b|k\b|m\b|mm\b|bn?\b|million\b|billion\b|thousand\b|\+)?",
    re.I,
)
_NUMBER_WORDS = frozenset(
    [
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
        "twenty",
        "thirty",
        "forty",
        "fifty",
        "sixty",
        "seventy",
        "eighty",
        "ninety",
        "hundred",
        "hundreds",
        "thousand",
        "thousands",
        "million",
        "millions",
        "billion",
        "billions",
        "dozen",
        "dozens",
        "double",
        "doubled",
        "doubling",
        "triple",
        "tripled",
        "tripling",
        "quadruple",
        "quadrupled",
        "twice",
        "threefold",
        "fourfold",
        "tenfold",
        "half",
        "halved",
        "percent",
        "first",
        "second",
        "third",
        "single",
    ]
)
_MONTHS = frozenset(
    [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
        "jan",
        "feb",
        "mar",
        "apr",
        "jun",
        "jul",
        "aug",
        "sep",
        "sept",
        "oct",
        "nov",
        "dec",
        "spring",
        "summer",
        "autumn",
        "fall",
        "winter",
        "quarter",
        "annually",
        "yearly",
        "monthly",
        "weekly",
        "daily",
    ]
)
# Words that state a job title or rank: only from the bullet itself.
# Words that claim leading, scope, rank or the opposite: only from the bullet.
_CLAIM_WORDS = frozenset(
    {
        "led", "lead", "leading", "managed", "managing", "supervised",
        "mentored", "mentoring", "oversaw", "overseeing", "directed",
        "headed", "spearheaded", "owned", "owning", "sole", "solely", "team",
        "teams", "company-wide", "organization-wide", "organisation-wide",
        "enterprise", "enterprise-wide", "cross-functional", "global",
        "globally", "national", "nationally", "top", "best", "award",
        "awarded", "ranked", "ranking", "executive", "executives", "entire",
        "all", "not", "never", "no", "none", "nobody", "nothing", "without",
    }
)  # fmt: skip
_TITLE_WORDS = frozenset(
    [
        "senior",
        "junior",
        "lead",
        "principal",
        "staff",
        "manager",
        "managers",
        "director",
        "directors",
        "head",
        "chief",
        "vp",
        "president",
        "supervisor",
        "supervisors",
        "architect",
        "founder",
        "cofounder",
        "co-founder",
        "owner",
        "executive",
        "officer",
        "intern",
        "apprentice",
        "journeyman",
        "partner",
        "certified",
        "licensed",
        "registered",
        "award",
        "awarded",
        "promoted",
        "promotion",
        "patent",
        "patented",
        "published",
    ]
)
# Past-tense and -ing verbs that start a bullet ("Led", "Built"): not names.
_VERB_START = frozenset(
    [
        "led",
        "built",
        "ran",
        "drove",
        "grew",
        "cut",
        "won",
        "made",
        "wrote",
        "set",
        "kept",
        "took",
        "gave",
        "sold",
        "bought",
        "brought",
        "taught",
        "began",
        "found",
        "shaped",
        "saw",
        "met",
        "rebuilt",
        "redesigned",
        "rewrote",
        "oversaw",
        "undertook",
        "spearheaded",
        "overhauled",
        "own",
        "run",
        "lead",
        "build",
        "drive",
        "grow",
        "cut",
        "write",
        "manage",
        "create",
        "design",
        "deliver",
        "develop",
        "improve",
        "reduce",
        "support",
        "handle",
    ]
)
_WORDS = re.compile(r"[A-Za-z][A-Za-z0-9+#&'.\-/]*[A-Za-z0-9+#]|[A-Za-z]")
_SENTENCE_END = re.compile(r"(?:[.!?:;•*]|\s-|\n)\s*$")


def _numbers(text: str) -> set[str]:
    out: set[str] = set()
    for m in _NUMBER.finditer(text or ""):
        num = m.group("num").replace(",", "").rstrip(".")
        unit = (m.group("unit") or "").lower()
        unit = {
            "percent": "%",
            "million": "m",
            "mm": "m",
            "bn": "b",
            "billion": "b",
        }.get(unit, unit)
        unit = "k" if unit == "thousand" else unit
        out.add(f"{m.group('pre') or ''}{num}{unit}")
    return out


def _tokens(text: str) -> list[tuple[str, bool]]:
    """(word, starts a sentence) in order."""
    out: list[tuple[str, bool]] = []
    start = True
    for m in _WORDS.finditer(text or ""):
        word = m.group(0).rstrip(".'")
        before = text[: m.start()]
        start = not out or bool(_SENTENCE_END.search(before)) or before.strip() == ""
        out.append((word, start))
    return out


def _folded_words(text: str) -> set[str]:
    words: set[str] = set()
    for w, _ in _tokens(text):
        low = w.lower()
        words.add(low)
        words.update(p for p in re.split(r"[-/]", low) if p)
    return words


def _is_name(word: str, starts: bool) -> bool:
    """Looks like a name, a product or an acronym ("Acme", "AWS", "iOS",
    "C++", "Node.js")."""
    letters = re.sub(r"[^A-Za-z]", "", word)
    if len(letters) < 2 and not any(c.isdigit() for c in word):
        return False
    if any(c.isdigit() for c in word) or re.search(r"[+#]|\.\w", word):
        return True
    if len(letters) >= 2 and letters.isupper():
        return True
    if letters[0].islower() and any(c.isupper() for c in letters[1:]):
        return True  # iOS, eBay
    if not word[0].isupper():
        return False
    if any(c.isupper() for c in letters[1:]):
        return True  # McKinsey, GitHub, PowerPoint
    if not starts:
        return True
    low = word.lower()
    # A capital at a sentence's start is a name unless it reads as a verb.
    return not (
        low in _VERB_START or low.endswith(("ed", "ing", "ized", "ised", "ped"))
    )


def no_new_facts(
    original: str,
    rewording: str,
    resume_text: str = "",
    *,
    vocab: Iterable[str] = (),
    posting_names: Iterable[str] = (),
) -> bool:
    """True when ``rewording`` states no fact that ``original`` (the bullet)
    doesn't: no new number, date, title or rank word, name, product or
    acronym; no skill or tool (``match``'s and the field's ``vocab``) that
    neither the bullet nor the résumé names; no name from the posting
    (``posting_names``, any case) the bullet and résumé don't have. Also one
    line, not much longer than the bullet. Strict on purpose: a good
    rewording dropped costs nothing, a new fact let through costs trust."""
    original = " ".join((original or "").split())
    new = rewording or ""
    if not new.strip() or "\n" in new.strip() or not original:
        return False
    new = " ".join(new.split())
    if new.casefold() == original.casefold():
        return False  # nothing reworded
    if len(new) > len(original) * MAX_GROWTH + MAX_EXTRA:
        return False
    if re.search(r"[*_`#<>\[\]{}|]|https?://|www\.|@", new):
        return False  # markup, links, handles

    own_words = _folded_words(original)
    resume_words = _folded_words(resume_text)
    terms = [t.strip() for t in vocab if t and t.strip()]
    if not _numbers(new) <= _numbers(original):
        return False
    for word, starts in _tokens(new):
        low = word.lower()
        parts = [p for p in re.split(r"[-/]", low) if p] or [low]
        if low in own_words:
            continue
        # Leading, scope, rank and negation words state a fact of their own.
        if low in _CLAIM_WORDS or low.endswith("n't"):
            return False
        if all(p in own_words for p in parts):
            continue
        if any(p in _CLAIM_WORDS for p in parts):
            return False
        if any(p in _NUMBER_WORDS or p in _MONTHS or p in _TITLE_WORDS for p in parts):
            return False
        if _is_name(word, starts) and not (
            low in resume_words and _is_skill(word, terms)
        ):
            return False
    # Names the posting writes (its company, its tools), in any case.
    for name in posting_names:
        n = name.strip().lower()
        if (
            n
            and n not in own_words
            and n not in resume_words
            and n in _folded_words(new)
        ):
            return False
    # Skills and tools: from the bullet or the résumé only.
    have = f"{original}\n{resume_text or ''}"
    for skill in match.extract_keywords(new):
        if not any(match.mentions(have, n) for n in match.names_of(skill)):
            return False
    for t in terms:
        if match.mentions(new, t) and not match.mentions(have, t):
            return False
    return True


def _is_skill(word: str, terms: Sequence[str]) -> bool:
    """A skill or tool ``match`` or the field knows ("Python", "Epic")."""
    low = word.lower()
    return bool(match.extract_keywords(word)) or any(t.lower() == low for t in terms)


def reword_ok(
    original: str,
    rewording: str,
    resume_text: str,
    *,
    posting: str = "",
    title: str = "",
    company: str = "",
) -> bool:
    """``no_new_facts`` with the field's words (the job's occupation and
    every field word we know) and the posting's names: the one check both
    the reword helper and the résumé builder run."""
    codes = lookup.occupations(title) if title else ()
    vocab = (*lookup.skills_for(codes), *lookup.all_terms())
    return no_new_facts(
        original,
        rewording,
        resume_text,
        vocab=vocab,
        posting_names=posting_names(posting, company),
    )


_COMPANY_WORDS = frozenset(
    [
        "the",
        "and",
        "inc",
        "llc",
        "ltd",
        "corp",
        "co",
        "company",
        "group",
        "holdings",
        "services",
        "solutions",
    ]
)


def posting_names(posting: str, company: str = "") -> list[str]:
    """The names a posting writes (capitalized mid-sentence or all caps) and
    its company's words: a rewording may not bring any of them in."""
    out: set[str] = set()
    for word, starts in _tokens(posting or ""):
        if _is_name(word, starts) and not starts:
            out.add(word.lower())
    for part in re.split(r"[\s,.&()]+", company or ""):
        if len(part) >= 3 and part.lower() not in _COMPANY_WORDS:
            out.add(part.lower())
    return sorted(out)
