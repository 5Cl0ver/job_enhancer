"""Quick-card suggestions, and the never-list for every AI (spec 060 B, 071 C).

Job Catcher's quick cards show the questions a fill left for the user. Until
071 C this asked an AI which of the user's EARLIER questions asked the same
thing — which sent the wording of the user's past questions. The owner's
rule (071 C) is that an AI sees only a sealed packet per fill: the page's
open questions, the résumé chosen for that job and its posting
(``fill_assist``). So the AI call here is retired: ``suggest`` always says
``{available: false, reason: "off"}`` and Job Catcher keeps its own rule
hints from the user's own copy (extension classify/suggestHint.js), which
never leave the browser.

What stays is ``never_sent``: the questions whose words never reach any AI —
personal, legal, self-ID, health, pay, an agreement, a code, a signature, an
ID number (wide on purpose: a question wrongly held back only costs a card).
``fill_assist`` checks every question with it again on the server. Tested in
tests/test_answer_suggest_060b.py and tests/test_fill_assist_071c.py.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.services import boost_rules

MAX_QUESTIONS = 20
MAX_OPTIONS = 40
OPTION_CHARS = 120
QUESTION_CHARS = 500
OFF = "off"

# Words that keep a question out of any prompt. The same words as Job
# Catcher's own guard (extension/src/background/suggest.js ``PERSONAL``, used
# by classify/aiPacket.js too), beyond ``boost_rules.private_kind``. Wide on
# purpose.
_NEVER = re.compile(
    # Self-identification.
    r"veteran|military|armed forces|\bserv(?:e|ed|ing|ice member)\b|uniformed|"
    r"\barmy\b|\bnavy\b|air force|marines?\b|coast guard|national guard|"
    r"disab(?:led|ilit)|handicap|gender|\bsex\b|sexual|orientation|lgbt|"
    r"transgender|pronoun|\bidentify\b|self[- ]?identif|\brace\b|racial|ethnic|"
    r"caucasian|african|\bnative\b|indigenous|colou?r\b|hispanic|latin[oax]|"
    r"\basian\b|\bwhite\b|\bblack\b|"
    # Family, faith, age.
    r"marital|married|\bsingle\b|spouse|children|\bkids?\b|dependents?|pregnan|"
    r"faith|religio|\bunion\b|\bborn\b|birth|\bage\b|\bold\b|\b(?:18|21)\b|"
    r"\bminor\b|"
    # Legal standing.
    r"citizen|nationalit|resident|residency|green card|visa\b|sponsor|"
    r"immigra|authori[sz]|legally|right to work|eligib|work permit|clearance|"
    r"criminal|convict|guilty|felon|misdemeanou?r|arrest|offen[cs]e|"
    r"incarcerat|probation|parole|\bcourt\b|background check|"
    # Health.
    r"medical|health|vaccin|immuni[sz]|smok|tobacco|\bdrugs?\b|alcohol|"
    r"accommodat|injur|illness|impairment|limitations?|restrictions?|"
    r"conditions?\b|medication|surger|doctor|physician|diagnos|therap|"
    r"allerg|respirator|"
    # Pay.
    r"salary|\bpay\b|\bpaid\b|compensation|remuneration|income|\bctc\b|"
    r"looking to make|\bearn|\boffers?\b|\brate\b|\bwages?\b|\bbonus\b|"
    r"\bbase\b|\bpackage\b|total comp|\bote\b|"
    r"\bequity\b|\$|"
    # Secrets, IDs, signatures, agreements.
    r"\bsocial security\b|\bsocial insurance\b|\bssn\b|"
    r"passport|licen[cs]e (?:number|no)|\bnumber\b|"
    r"\b(?:id|identification)\b|\baccount\b|\bbank\b|routing|\btax\b|\bcard\b|"
    r"password|passcode|\bpin\b|\bcode\b|\botp\b|signature|\bsign(?:ed|ing)?\b|"
    r"\binitials?\b|today'?s date|current date|date (?:signed|of sign)|"
    r"^\W*date\W*$|\bi (?:agree|accept|consent|certify|acknowledge|attest|"
    r"understand|have read)\b|\bterms\b|\bconsent\b|"
    # 071 C review: pay asked without the word, legal standing by its letters,
    # contact permissions, age in words, family at work.
    r"\brange\b|expectation|\bhourly\b|\bannual|\bfigure\b|minimum acceptable|"
    r"\bh-?1b\b|\bopt\b|\bcpt\b|\bitar\b|\bu\.?s\.? person|\bnational\b|"
    r"\bcharges\b|essential functions|\btext you\b|\bsms\b|\bpermit us\b|"
    r"\ballow us\b|\bcontact your\b|\beighteen\b|\brelatives?\b|"
    r"\brelated to (?:any|an?|one of)\b|\bscreen(?:ing)?\b|\braces\b",
    re.I,
)
# Choices that say the question is self-identification or pay when its own
# label doesn't ("Please select": Male / Female / I prefer not to say).
_PERSONAL_CHOICES = re.compile(
    r"\b(?:male|female|non-?binary|man|woman)\b|"
    r"\b(?:decline|prefer not|do not wish|don'?t wish|choose not) to\b",
    re.I,
)


def _clean(text: Any, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def personal_choices(options: Sequence[str]) -> bool:
    """Choices that read as self-identification (genders, "prefer not to
    say") whatever the label (090: answer once reads choices only so)."""
    listed = " / ".join(_clean(o, OPTION_CHARS) for o in options)
    return bool(listed) and bool(_PERSONAL_CHOICES.search(listed))


# The SHAPE of a list of choices, whatever its words (071 C review): money or
# pay bands ("$40k", "50k - 70k", "60,000-80,000", a number of 1000 or more
# that isn't a year), a set of genders or pronouns ("M / F / X", "He/him"),
# a set of races, veteran or disability statuses.
_MONEY = re.compile(
    r"[$€£¥]|\b\d+(?:\.\d+)?\s?k\b|\b\d{1,3}(?:,\d{3})+\b|\b\d{1,3}(?:\.\d{3})+\b|"
    r"\b\d{5,}\b|\b(?:eur|gbp|usd|cad|aud|chf|jpy|inr|nzd|sek|nok|dkk)\b",
    re.I,
)
_FOUR_DIGITS = re.compile(r"\b(\d{4})\b")
# Gender words. A single letter (M, F, X) counts only with another one.
_GENDERS = frozenset(
    [
        "male",
        "female",
        "man",
        "woman",
        "men",
        "women",
        "non-binary",
        "nonbinary",
        "transgender",
        "intersex",
        "genderqueer",
        "agender",
    ]
)
_GENDER_LETTERS = frozenset(["m", "f", "x"])
_HONORIFICS = frozenset(["mr", "ms", "mrs", "mx", "miss"])
_PRONOUN = r"(?:he|she|they|ze|xe|ey|it|him|her|them|hir|zir|xem|em|his|hers|theirs)"
# Two pronoun words joined by "/": "she/they", "xe/xem", "he / him".
_PRONOUNS = re.compile(rf"\b{_PRONOUN}\s*/\s*{_PRONOUN}\b", re.I)
_STATUS = re.compile(
    r"\b(?:asian|white|black|hispanic|latin[oax]|caucasian|races?|ethnic\w*|"
    r"pacific islander|alaska native|american indian|two or more|veterans?|"
    r"disabilit\w*|disabled|protected)\b",
    re.I,
)
_YES_NO = frozenset(["yes", "no"])


def pay_like(text: str) -> bool:
    """Money, or a number that looks like pay: "$", "50k", "60,000",
    "90.000", a currency code, or a number of 1000 or more that isn't a
    year (1900-2099)."""
    if _MONEY.search(text or ""):
        return True
    return any(not 1900 <= int(n) <= 2099 for n in _FOUR_DIGITS.findall(text or ""))


def pronoun_like(text: str) -> bool:
    """A pronoun pair ("she/they"), or a pronoun as the whole answer."""
    t = (text or "").strip(" .").lower()
    return bool(_PRONOUNS.search(text or "")) or t in {
        "he",
        "him",
        "his",
        "she",
        "her",
        "hers",
        "they",
        "them",
        "theirs",
    }


def _sensitive_option(label: str) -> bool:
    """One choice that, by itself, says the question is personal."""
    low = label.lower().strip(" .")
    return bool(
        pay_like(label)
        or _PRONOUNS.search(label)
        or _STATUS.search(label)
        or low in _GENDERS
        or low in _HONORIFICS
    )


def private_choices(options: Sequence[str]) -> bool:
    """Do the choices themselves say the question is about pay, gender,
    pronouns, a title, race, a veteran or disability status? By their
    shape: ANY one such choice makes the whole question private (plain Yes
    and No never do); single letters (M / F / X) count as a set of two."""
    labels = [_clean(o, OPTION_CHARS) for o in options]
    labels = [label for label in labels if label]
    if any(
        label.lower().strip(" .") not in _YES_NO and _sensitive_option(label)
        for label in labels
    ):
        return True
    return sum(label.lower().strip(" .") in _GENDER_LETTERS for label in labels) >= 2


def never_sent(question: str, options: Sequence[str] = ()) -> bool:
    """A question whose words never reach the AI: personal, legal, self-ID,
    health, pay, an agreement, a code, a signature, an ID number. Its choices
    are read too (they are never sent either way): a list of genders or pay
    bands says what a short label doesn't. When unsure: never sent."""
    q = _clean(question, QUESTION_CHARS)
    if not q:
        return True
    if boost_rules.private_kind(q) is not None or _NEVER.search(q):
        return True
    listed = " / ".join(_clean(o, OPTION_CHARS) for o in options)
    return bool(
        listed
        and (
            boost_rules.private_kind(listed) is not None
            or _NEVER.search(listed)
            or _PERSONAL_CHOICES.search(listed)
            or private_choices(options)
        )
    )


# --------------------------------------------------------------------------- #
# The retired suggestion call (071 C): the route stays, answering "off"
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class Asked:
    """One question as the page asked it."""

    id: str
    question: str
    options: tuple[str, ...] = ()
    widget: str = ""


@dataclass(frozen=True)
class Suggestion:
    """This page question asks what the user's earlier one did (no longer
    made: kept for the route's shape)."""

    id: str
    from_ref: str
    from_question: str


@dataclass(frozen=True)
class Out:
    available: bool
    reason: str | None = None
    suggestions: list[Suggestion] = field(default_factory=list)


async def suggest(db: AsyncSession, user: User, questions: Sequence[Asked]) -> Out:
    """Always off (071 C): no AI ever sees the user's earlier questions. An
    older Job Catcher that still asks gets the answer it already handles
    (``off``: no suggestions, never asked again on that tab)."""
    return Out(False, OFF)
