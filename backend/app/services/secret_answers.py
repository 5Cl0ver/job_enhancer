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

Only the question decides (never the answer's shape: a 6-digit number is
also a ZIP+ or an employee id). Pure: unit-tested in
tests/test_secret_answers_055.py.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Protocol, TypeVar

# A code the site sends (email, text, an authenticator app). "Access code" and
# "Confirmation code" only when it was sent by email, text or phone; "Enter
# the code of conduct" is never one.
_SENT = r"\b(sent|e-?mail(ed)?|text(ed)?|phone|sms)\b"
_CODE = (
    r"one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|"
    r"\b(verification|verify|security|authenti(cation|cator)|"
    r"log[\s-]?in|sign[\s-]?in|2fa|mfa|two[\s-]?factor|6[\s-]?digit)[\s-]+code\b|"
    rf"\b(access|confirmation)[\s-]+code\b(?=.*{_SENT})|"
    rf"{_SENT}.*\b(access|confirmation)[\s-]+code\b|"
    r"\bcode (we|that was|was)? ?sent\b|\bsent (you )?a code\b|"
    r"\benter (the |your )?code\b(?! of\b)"
)
# A password.
_PASSWORD = r"\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b"
# A PIN, a security question's answer, a card, an SSN.
_PRIVATE = (
    r"\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|security (question|answer)|"
    r"secret (question|answer)|mother'?\s?s maiden|card number|credit card|debit card|"
    r"\bcvv2?\b|\bcvc\b|card (security|verification) (code|value|number)|"
    r"social security|\bssn\b|social insurance|\bsin\b"
)

_CODE_RE = re.compile(_CODE, re.I)
_PASSWORD_RE = re.compile(_PASSWORD, re.I)
_PRIVATE_RE = re.compile(_PRIVATE, re.I)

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
    """ "code", "password", "private", or "" — only a short label can ask for one."""
    t = str(text or "")
    if not label_like(t):
        return ""
    if _PRIVATE_RE.search(t):  # a card's code is the card's, not one the site sent
        return "private"
    if _CODE_RE.search(t):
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


def is_secret_answer(question_key: str | None, question_text: str | None) -> bool:
    """Is a remembered answer (by its key or its question) a secret?"""
    return is_secret_question(question_text) or is_secret_question(
        _question_of(question_key)
    )


class _Answer(Protocol):
    question_key: str
    question_text: str


A = TypeVar("A", bound=_Answer)


def without_secrets(answers: Iterable[A]) -> list[A]:
    """The remembered answers that may be used, kept, or shown to the AI."""
    return [a for a in answers if not is_secret_answer(a.question_key, a.question_text)]
