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

# A code the site sends (email, text, an authenticator app).
_CODE = (
    r"one[\s-]?time[\s-]?(pass(word|code)?|code|pin|token)|\botp\b|\bpasscode\b|"
    r"\b(verification|verify|confirmation|security|authenti(cation|cator)|access|"
    r"log[\s-]?in|sign[\s-]?in|2fa|mfa|two[\s-]?factor|6[\s-]?digit)[\s-]+code\b|"
    r"\bcode (we|that was|was)? ?sent\b|\bsent (you )?a code\b|"
    r"\benter (the |your )?code\b"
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

SECRET = re.compile(f"{_CODE}|{_PASSWORD}|{_PRIVATE}", re.I)


def is_secret_question(text: str | None) -> bool:
    """Do these words ask for a code, a password, a PIN, a card or an SSN?"""
    return bool(text) and SECRET.search(str(text)) is not None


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
