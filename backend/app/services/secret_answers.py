"""Answers that are never kept or handed out: one-time codes, passwords, PINs,
security questions' answers, card numbers and Social Security numbers.

Spec 055: on a guest application a site sent the applicant a one-time code
("Enter the Verification Code"); Job Catcher remembered the code the user
typed as an answer and typed it into the next site's code box. Job Catcher
now refuses such boxes (extension/src/autofill/classify/secrets.js — the
same words, kept in step with this file). The app refuses them too, on both
sides of the answer memory (``custom_answers``):

- on WRITE: ``PUT /v1/users/me/custom-answers`` and Apply with Claude's
  learning never store one;
- on READ: the autofill bundle, ``GET /v1/users/me/custom-answers``, the AI's
  "about the user" text and the master profile never return one — so a code
  stored by an older version is never used again, with no row deleted and no
  data edited by hand.

For codes and passwords only the question decides (a 6-digit number is
also a ZIP+ or an employee id). A Social Security number is different (spec
092): a site labelled its box "Identification Number" and the number typed
there was kept as an ordinary answer. So an SSN is refused by its SHAPE too,
whatever the box was called (``ssn_guard.is_ssn_value``), and the words for
an ID box are wider ("Identification Number", "ID No.", "National ID", "Tax
ID", "Taxpayer", "ITIN", "last 4 of your social"). Pure: unit-tested in
tests/test_secret_answers_055.py and tests/test_ssn_guard_092.py.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from functools import lru_cache
from typing import Any, Protocol, TypeVar

from app.services.ssn_guard import (
    FP_AROUND,
    FP_HINTS,
    FP_NAMES,
    FP_OWN,
    _label,
    _norm,
    has_ssn_shape,
    id_name_words,
    id_number_words,
    is_ssn_value,
    strong_id_words,
)

# STRONG signals: a secret whatever the length or first word ("Please enter
# the 6-digit code sent to your phone…", "What is your mother's maiden name?").
# ("…security code review", "…2FA code apps": a skill, never a code to type.)
_NOT_A_CODE = r"(?![\s-]+(reviews?|apps?|tools?|generators?|scanning|analysis)\b)"
_STRONG_CODE_RE = re.compile(
    r"\bcode (we|that was|was|you were)? ?(sent|e-?mailed|texted)\b|"
    r"\bcode\b[^.?!]*\b(sent|e-?mailed|texted) to\b|\bsent (you )?a code\b|"
    r"\b\d+[\s-]?digit[\s-]+code\b|"
    r"one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|"
    r"\b(verification|security|authenti(cation|cator)|2fa|mfa|two[\s-]?factor)"
    r"[\s-]+code\b" + _NOT_A_CODE,
    re.I,
)
_STRONG_PRIVATE_RE = re.compile(
    r"mother'?\s?s maiden|\bsecurity (question|answer)\b|"
    r"\bsecret (question|answer)\b|"
    r"(?<!business )(?<!library )(?<!loyalty )(?<!gift )card number|"
    r"credit card number|debit card number|\bcvv2?\b|\bcvc\b|"
    r"card (security|verification) (code|value|number)|"
    + "|".join(
        (
            # Spec 093: the sibling secrets, named in five languages. The same
            # list, word for word, in Job Catcher's secrets.js.
            # a card
            r"\bcard (no\b|#|num\b|code\b)|\bcc ?(#|number\b|num\b|no\b)|\bcvn\b|\bcvc2\b",
            r"n[u\u00fa]mero d[eo] (la )?(tarjeta|cart[a\u00e3]o)|kartennummer|num[e\u00e9]ro de (la )?carte",
            # a bank account
            r"\biban\b|\bswift ?/ ?bic\b|\bsort code\b|\bifsc\b|\bclabe\b",
            r"\brouting ?(number|no\b|#|num\b)|\b(bank )?account ?(number|no\b|#|num\b)",
            r"\bacct\.? ?(#|no\b|number|num\b)|\bbank account\b|kontonummer|bankleitzahl",
            r"n[u\u00fa]mero d[ea] (la )?(cuenta|conta)|num[e\u00e9]ro de compte",
            # a passport, a driving licence
            r"\bpassport ?(number|no\b|#|num\b)|num[e\u00e9]ro de passeport|n[u\u00fa]mero d[eo] pasaporte",
            r"reisepass ?nummer|\btravel document (number|no\b|#)",
            r"\bdriver'?s?['\u2019]? ?licen[cs]e ?(number|no\b|#|num\b)|\bdriving licen[cs]e ?(number|no\b|#)",
            r"\bdl ?(#|number\b|no\b|num\b)|\bdln\b|f[u\u00fc]hrerschein ?nummer",
            r"n[u\u00fa]mero de (la )?(licencia|carnet|permiso) de conducir|num[e\u00e9]ro de permis",
            r"\bd\.?l\.? ?(#|number\b|no\b|num\b)|\boperator'?s licen[cs]e (number|no\b|#)|\bpassnummer\b",
            r"n[u\u00fa]mero d[eoa] (la )?(passaporte|carteira de motorista|carteira de habilita[c\u00e7][a\u00e3]o)",
            r"\b(transit|institution) (number|no\b|#)|cuenta bancaria|bankverbindung|compte bancaire|conta banc[a\u00e1]ria",
            r"tarjeta de (cr[e\u00e9]dito|d[e\u00e9]bito)|carte (bancaire|de cr[e\u00e9]dit)|cart[a\u00e3]o de (cr[e\u00e9]dito|d[e\u00e9]bito)",
            r"c[o\u00f3]digo de seguridad|code de s[e\u00e9]curit[e\u00e9]|pr[u\u00fc]fziffer|kartenpr[u\u00fc]fnummer|\bname on (the |your )?card\b|(?<!green )\bcard ?holder(['’]?s)? name\b",
            r"\bgeheimzahl\b|palavra[ -]passe|\b(security|memorable) (word|information)\b|\bapi token\b|\b(recovery|seed) phrase\b",
            r"\bchallenge (answer|response)\b|\bhint answer\b|mother\u2019\s?s maiden|maiden name of your mother",
            # (A security question's answer is a secret by the words "security
            # question" / "secret answer" above, never by its subject: "the
            # name of your first pet" is also an ordinary question.)
        )
    ),
    re.I,
)
# A password or a PIN asked for in a sentence, however long it is.
_STRONG_PASSWORD_RE = re.compile(
    r"\bwhat(('| i)s| was) your (password|pin|pass ?code|pass ?phrase)\b|"
    r"\b(choose|create|enter|confirm|retype|re-?enter|set|type|provide) (an? |your |the |new )*(password|pass ?phrase|pin\b)",
    re.I,
)
# WEAK words: a secret only in a short label ("Password", "PIN", "Enter code",
# "Access code from your email"); never in a screening question.
_SENT = r"\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b"
_WEAK_CODE_RE = re.compile(
    r"\b(verify|log[\s-]?in|sign[\s-]?in)[\s-]+code\b|"
    rf"\b(access|confirmation)[\s-]+code\b(?=.*{_SENT})|"
    rf"{_SENT}.*\b(access|confirmation)[\s-]+code\b|"
    r"\benter (the |your )?code\b(?! of\b)",
    re.I,
)
_PASSWORD_RE = re.compile(
    r"\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b|\bpass[\s-]?phrase\b|"
    r"contrase[n\u00f1]a|\bmot de passe\b|\bsenha\b|\bpasswort\b|\bkennwort\b|"
    r"\bwachtwoord\b|\bclave\b",
    re.I,
)
_WEAK_PRIVATE_RE = re.compile(
    r"(?<!postal )\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|credit card|debit card|"
    r"\b(secret|memorable) word\b|\b(security|api|private|secret) key\b|"
    r"\baccess token\b|\bpassport\b|\bpasaporte\b|\bpasseport\b|\breisepass\b|"
    r"\baba\b|\brtn\b|\bbsb\b|^\W*(swift|bic)\W*$|\bcard expir|^\W*expiry( date)?\W*$|"
    r"\brib\b|\bblz\b|\bnip\b|\bcid\b|^\W*routing\W*$|\bdirect deposit (account|information|details)\b|\bbank details\b|"
    r"\bcurp\b|\bpesel\b|\b(emirates|civil|voter) id\b|\b(backup|recovery) codes?\b|"
    # (093, second round) Only as a short label: in a question these are a
    # skill, an employer or a visa ("experience writing Swift code", "worked
    # for CNH Industrial", "worked at CSC", "green card holder").
    r"\bcsc\b|\bcnh\b|\bswift code\b|(?<!green )\bcard ?holder\b",
    re.I,
)
# "SIN" (Canada's number) in capitals, or with a number word: never the
# Spanish "sin" ("Sin experiencia").
_SIN_RE = re.compile(r"\bSIN\b|\b[Ss]in (?:[Nn]umber|[Nn]o\b|#)")

# A screening question ("Do you have experience with password resets?", "How
# many years in security code review?") is about the person, never a secret
# to type: only a short, label-like line asks for one.
_ASKING = re.compile(
    r"^\W*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|"
    r"how long|describe|what|which|experience)\b",
    re.I,
)
_LABEL_WORDS = 7


def label_like(text: str | None) -> bool:
    """A short label ("Enter the Verification Code"), not a question about you."""
    t = str(text or "").strip()
    return bool(t) and not _ASKING.search(t) and len(t.split()) <= _LABEL_WORDS


def secret_kind(text: str | None) -> str:
    """ "code", "password", "private" or "": strong signals anywhere, weak words
    only in a short label."""
    t = str(text or "")
    if not t:
        return ""
    if _STRONG_PRIVATE_RE.search(t):  # a card's code is the card's
        return "private"
    # An SSN, a tax number or an ID number by name (spec 092).
    if strong_id_words(t) or id_number_words(t):
        return "private"
    if _STRONG_CODE_RE.search(t):
        return "code"
    if _STRONG_PASSWORD_RE.search(t):
        return "private" if re.search(r"\bpin\b", t, re.I) else "password"
    if not label_like(t):
        return ""
    if _WEAK_PRIVATE_RE.search(t) or _SIN_RE.search(t):
        return "private"
    if _WEAK_CODE_RE.search(t):
        return "code"
    if _PASSWORD_RE.search(t):
        return "password"
    return ""


def is_secret_question(text: str | None) -> bool:
    """Do these words ask for a code, a password, a PIN, a card or an SSN?"""
    return secret_kind(text) != ""


def _question_of(key: str | None) -> str:
    """A stored key's question: "site|question" and "essay|question" → question."""
    k = str(key or "")
    return k.split("|", 1)[1] if "|" in k else k


def is_secret_answer(
    question_key: str | None,
    question_text: str | None,
    answer: Any = None,
    *more: Any,
) -> bool:
    """Is a remembered answer a secret: by its key or its question, or
    (spec 092) because the answer itself is a Social Security number?
    ``more``: anything else the box said (its name, its id, its group)."""
    question = _question_of(question_key)
    return never_keep(answer, question_text, question, *more)


def never_keep(
    answer: Any,
    *words: Any,
    kind: Any = None,
    names: Any = None,
    around: Any = None,
    hints: Any = None,
) -> bool:
    """THE one check every write and every read asks (spec 093): may this
    answer, given under these words, ever be kept or handed out? No when any
    of the words asks for a secret (a code, a password, a PIN, a card, a
    bank or passport or licence number, a Social Security or tax or ID
    number, in any of five languages), when the words themselves hold a
    Social Security number, or when the answer is one (nine plain digits
    count unless the box's OWN words clearly ask for a phone, a ZIP, pay or
    an order style number).

    ``words``: what the box itself said (its label, its question, its
    aria-label, its placeholder). ``names``: its HTML name, id, test id and
    autocomplete hint ("ssn4", "tax_id"): read by the narrower rule for
    names; they can refuse, and can say "phone" or "zip" as a whole word.
    ``around``: its section, legend or group: those can only refuse.
    ``hints``: an autocomplete hint sent with a taught box ("cc-number"):
    it can only refuse. ``kind``: the app's own name for the box (a profile
    field's key, "contact.phone")."""
    said = tuple(w for w in _each(words) if isinstance(w, str) and w.strip())
    named = tuple(w for w in _each([names]) if isinstance(w, str) and w.strip())
    kinds = tuple(w for w in _each([kind]) if isinstance(w, str) and w.strip())
    near = tuple(w for w in _each([around]) if isinstance(w, str) and w.strip())
    hinted = tuple(w for w in _each([hints]) if isinstance(w, str) and w.strip())
    if hinted and names_a_secret(hinted):
        return True
    if isinstance(answer, str) and len(answer) <= 200:
        return _never_keep(answer, said, named, kinds, near)
    return _never_keep_any(answer, said, named, kinds, near)


def _never_keep_any(
    answer: Any, said: tuple, named: tuple, kinds: tuple, near: tuple = ()
) -> bool:
    if _words_refuse(said, named):
        return True
    if near and around_refuses(answer, said, near):
        return True
    return is_ssn_value(
        answer,
        *said,
        kind=kinds or None,
        names=named or None,
        around=near or None,
    )


@lru_cache(maxsize=4096)
def _words_refuse(said: tuple, named: tuple) -> bool:
    if any(asks_for_secret(w) or has_ssn_shape(w) for w in said):
        return True
    return bool(named) and names_a_secret(named)


@lru_cache(maxsize=8192)
def _never_keep(
    answer: str, said: tuple, named: tuple, kinds: tuple, near: tuple = ()
) -> bool:
    return _never_keep_any(answer, said, named, kinds, near)


# A section whose every typed box is a secret, whatever the box is called.
_SECTION_ALL = re.compile(
    r"\b(security|secret) (questions?|answers?)\b|"
    r"\b(payment|credit|debit|bank) cards?\b|\bcard (details|information|info|payment)\b",
    re.I,
)
# A short answer of digits (a piece of a number typed in boxes): 2 to 11
# digits with at most two marks between them. The same in secrets.js.
_DIGITS_ONLY = re.compile(r"^[^0-9]{0,2}(?:[0-9][^0-9]{0,2}){2,11}$")
_SECTION_LABEL_WORDS = 4


def _short_digits(answer: Any) -> bool:
    if isinstance(answer, bool) or not isinstance(answer, str | int | float):
        return False
    return bool(_DIGITS_ONLY.match(_norm(str(answer)).strip()))


def around_refuses(answer: Any, said: Iterable[str], near: Iterable[str]) -> bool:
    """What a box's SECTION (its heading, its legend, its group) adds: only
    ever a reason to refuse.

    - a section for a password, a card or a security question: any answer;
    - a section that names a Social Security number, an ID, a bank account
      or a code: a short answer of digits (the pieces of a number typed in
      several boxes: "123", "45", "6789", the last four);
    - the section read together with a short label ("Payment card" over
      "Number" is a card number; "Identification" over "Number")."""
    own = [w for w in said if len(w.split()) <= _SECTION_LABEL_WORDS]
    digits = _short_digits(answer)
    for a in near:
        kind = secret_kind(a) or ("private" if asks_for_secret(a) else "")
        if kind == "password" or _SECTION_ALL.search(a):
            return True
        if kind and digits:
            return True
        # Read together, only when the section by itself names no secret
        # ("First name" under "Tax information (SSN)" is still a name).
        if not kind and any(asks_for_secret(f"{a} {w}") for w in own):
            return True
    return False


SSN_SAY = "That looks like a Social Security number. It is never kept."
PRIVATE_SAY = "That question asks for something private. It is never kept."


def refusal_say(answer: Any) -> str:
    """Why an answer was refused, in plain words: the answer itself looks
    like the number, or only its question is private (a password, a card, a
    licence number) and the answer is an ordinary one."""
    return SSN_SAY if is_ssn_value(answer) else PRIVATE_SAY


def asks_for_secret(words: str | None) -> bool:
    """``is_secret_question``, also read the way a name or a key is written
    ("cardNumber", "confirm_password", "S.S.N.")."""
    if is_secret_question(words):
        return True
    plain = _label(words)
    return plain != str(words or "").strip() and is_secret_question(plain)


def names_a_secret(*names: Any) -> bool:
    """Does a box's HTML name or id ask for a secret ("ssn4", "tax_id",
    "password2", "cardNumber", "routingNumber")? Only for names and ids."""
    said = [w for w in _each(names) if isinstance(w, str) and w.strip()]
    return any(id_name_words(w) or asks_for_secret(w) for w in said)


def _each(words: Iterable[Any]) -> Iterable[Any]:
    for w in words:
        if isinstance(w, list | tuple | set | frozenset):
            yield from _each(w)
        elif isinstance(w, dict):
            yield from _each(w.values())
        else:
            yield w


def taught_never_keep(fingerprint: Any, answer: Any = None) -> bool:
    """A taught box that must never be kept or filled. EVERY word Job
    Catcher sends about the box is read (its fingerprint.js): its label,
    placeholder and aria-label are its own words; its HTML name, id and
    test id are read by the rule for names; its section and its
    autocomplete hint can only refuse. Or its answer is a Social Security
    number."""
    fp = fingerprint if isinstance(fingerprint, dict) else {}
    return never_keep(
        answer,
        *[fp.get(k) for k in FP_OWN],
        names=[fp.get(k) for k in FP_NAMES],
        around=[fp.get(k) for k in FP_AROUND],
        hints=[fp.get(k) for k in FP_HINTS],
    )


class _Answer(Protocol):
    question_key: str
    question_text: str


A = TypeVar("A", bound=_Answer)


def without_secrets(answers: Iterable[A]) -> list[A]:
    """The remembered answers that may be used, kept, or shown to the AI."""
    return [
        a
        for a in answers
        if not getattr(a, "__dict__", {}).get("_ssn_removed")
        and not is_secret_answer(
            a.question_key, a.question_text, getattr(a, "answer", None)
        )
    ]
