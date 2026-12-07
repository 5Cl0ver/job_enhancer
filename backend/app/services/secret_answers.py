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
    r"\bsecret (question|answer)\b|social security|\bssn\b|social insurance|"
    r"card number|credit card number|debit card number|\bcvv2?\b|\bcvc\b|"
    r"card (security|verification) (code|value|number)",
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
_PASSWORD_RE = re.compile(r"\bpass[\s-]?word\b|\bpasswd\b|\bpwd\b", re.I)
_WEAK_PRIVATE_RE = re.compile(
    r"\bpin\b(?![\s-]?code)|\bpin[\s-]?number\b|credit card|debit card|\bsin\b", re.I
)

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
    if _STRONG_CODE_RE.search(t):
        return "code"
    if not label_like(t):
        return ""
    if _WEAK_PRIVATE_RE.search(t):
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
