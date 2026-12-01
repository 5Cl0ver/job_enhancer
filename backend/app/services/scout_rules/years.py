"""Years of experience a posting asks for (spec 046, research R6).

Used as a flag only ("Asks 8+ years; you have 5"), never to drop a job.

Reads "5+ years of experience", "minimum of 3 years", "3–5 years' relevant
experience", "at least two years", "mindestens 3 Jahre Berufserfahrung",
"5 ans d'expérience", "3 años de experiencia". Prefers what a requirements
section says over the rest of the text. Ignores years tied to one tool
("5 years of Python"), ages ("18 years or older"), company age ("for over
50 years"), contract lengths ("2-year contract") and preferred extras
("7+ years preferred") unless nothing else is asked.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

HIGH, LOW = "high", "low"
# More than this is not a real ask (company age, a typo).
MAX_YEARS = 25

_NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "twelve": 12, "fifteen": 15,
    "ein": 1, "einem": 1, "zwei": 2, "drei": 3, "vier": 4, "funf": 5, "fünf": 5,
    "sechs": 6, "zehn": 10,
    "un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "dix": 10,
    "uno": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "diez": 10,
}  # fmt: skip
_N = r"(\d{1,2}|" + "|".join(sorted(_NUMBER_WORDS, key=len, reverse=True)) + r")"
_RANGE = rf"{_N}\s*(?:\+|\s*(?:-|–|—|to|bis|à|a)\s*{_N})?"
_YEARS = r"(?:years?|yrs?|jahre?n?|ans?|années|annees|años?|anos?)\b"
# Words that may sit between "years (of)" and "experience".
_MODIFIERS = (
    r"(?:relevant|professional|related|direct|work|working|progressive|hands[- ]on"
    r"|industry|proven|practical|full[- ]time|paid|prior|previous|demonstrated"
    r"|recent|post[- ]qualification|post[- ]graduate|clinical|nursing|teaching"
    r"|classroom|sales|retail|customer service|accounting|management|leadership"
    r"|supervisory|technical|it|office|administrative|trade|field|combined"
    r"|help ?desk|desktop|support|customer|service|hospitality|warehouse|construction"
    r"|equivalent|total|overall|successful|solid|minimum|of|the|in|an?|\s)*"
)
_EXPERIENCE = (
    r"(?:experience|exp\b|berufserfahrung|erfahrung|praxiserfahrung"
    r"|exp[ée]rience|experiencia)"
)
_PATTERNS = [
    # "5+ years of (relevant) experience", "3-5 years' experience"
    re.compile(
        rf"{_RANGE}\s*{_YEARS}['’]?\s*(?:of\s+)?{_MODIFIERS}{_EXPERIENCE}", re.I
    ),
    # "minimum of 3 years", "at least two years", "mindestens 3 Jahre"
    re.compile(
        rf"(?:minimum(?:\s+of)?|min\.?|at\s+least|mindestens|au\s+moins"
        rf"|al\s+menos|como\s+m[ií]nimo)\s+{_RANGE}\s*{_YEARS}['’]?"
        # ...then the end of the phrase, or experience, or "in a similar role":
        # never "of Python", "old" or "contract".
        rf"(?=\s*(?:[.,;:)\n]|$)|\s+(?:of\s+)?{_MODIFIERS}{_EXPERIENCE}"
        rf"|\s+(?:in\s+(?:a|an|the|this|similar|retail|healthcare)|working|as\s+an?)\b)",
        re.I,
    ),
    # "experience of 5 years", "expérience de 3 ans", "experiencia de 2 años"
    re.compile(
        rf"{_EXPERIENCE}\s+(?:m[ií]nima\s+)?(?:of|de|von)\s+{_RANGE}\s*{_YEARS}", re.I
    ),
    # "5 Jahre Berufserfahrung", "3 años de experiencia", "5 ans d'expérience"
    re.compile(rf"{_RANGE}\s*{_YEARS}\s+(?:d['’]\s*|de\s+)?{_EXPERIENCE}", re.I),
]
_PREFERRED = re.compile(
    r"\b(?:preferred|nice to have|ideally|a plus|is a bonus|desirable|wünschenswert"
    r"|von vorteil|souhait[ée]e?|un plus|deseable|valorable)\b",
    re.I,
)
_COMPANY_AGE = re.compile(
    r"\b(?:we|our|company|firm|business|founded|established|over|for)\b[^.;\n]{0,25}$",
    re.I,
)
_REQUIREMENTS = re.compile(
    r"^\s*(?:#+\s*)?(?:requirements?|qualifications?|minimum qualifications"
    r"|basic qualifications|required|must[- ]haves?|what you(?:'|’)?ll need"
    r"|what you need|what we(?:'|’)?re looking for|who you are|about you"
    r"|your profile|skills and experience|anforderungen|ihr profil|dein profil"
    r"|das bringst du mit|was du mitbringst|profil recherch[ée]|votre profil"
    r"|requisitos|perfil|lo que buscamos)\b.*$",
    re.I | re.M,
)
_OTHER_HEADING = re.compile(
    r"^\s*(?:#+\s*)?(?:benefits|what we offer|perks|about us|about the company"
    r"|nice to have|preferred qualifications|bonus points|wir bieten"
    r"|unser angebot|avantages|nous offrons|ofrecemos|beneficios)\b.*$",
    re.I | re.M,
)


@dataclass(frozen=True)
class YearsAsked:
    """The fewest years the posting requires and how sure the read is:
    ``high`` from a requirements section, ``low`` from elsewhere."""

    years: int | None = None
    confidence: str | None = None
    quote: str = ""


def _value(token: str | None) -> int | None:
    if not token:
        return None
    t = token.lower()
    if t.isdigit():
        return int(t)
    return _NUMBER_WORDS.get(t)


def _requirement_spans(text: str) -> list[tuple[int, int]]:
    spans = []
    for m in _REQUIREMENTS.finditer(text):
        end = len(text)
        later = _OTHER_HEADING.search(text, m.end())
        if later:
            end = later.start()
        spans.append((m.start(), end))
    return spans


def _sentence(text: str, start: int, end: int) -> str:
    left = max(text.rfind(c, 0, start) for c in ".;\n•")
    rights = [i for c in ".;\n•" if (i := text.find(c, end)) >= 0]
    return text[left + 1 : min(rights) if rights else len(text)]


def read_years(text: str | None) -> YearsAsked:
    """The years a posting asks for, or an empty read."""
    if not text:
        return YearsAsked()
    spans = _requirement_spans(text)
    found: list[tuple[bool, bool, int, str]] = []
    seen: set[int] = set()
    for pattern in _PATTERNS:
        for m in pattern.finditer(text):
            if m.start() in seen:
                continue
            seen.add(m.start())
            years = _value(m.group(1))
            if years is None or years == 0 or years > MAX_YEARS:
                continue
            if _COMPANY_AGE.search(text[max(0, m.start() - 30) : m.start()]) and (
                years >= 10
            ):
                continue
            sentence = _sentence(text, m.start(), m.end())
            preferred = bool(_PREFERRED.search(sentence))
            in_req = any(a <= m.start() < b for a, b in spans)
            found.append((preferred, not in_req, years, m.group().strip()))
    if not found:
        return YearsAsked()
    required = [f for f in found if not f[0]] or found
    in_section = [f for f in required if not f[1]]
    pick = min(in_section or required, key=lambda f: f[2])
    return YearsAsked(pick[2], HIGH if in_section else LOW, pick[3])
