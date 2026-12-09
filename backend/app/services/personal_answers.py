"""The user's own personal answers (spec 060): never handed to an AI.

Job Catcher keeps what the user chose THEMSELVES on an application for
self-identification (veteran status, disability, gender, race, Hispanic or
Latino) and for the personal questions a profile fact doesn't cover (work
authorization, sponsorship, a conviction, health, an accommodation), so the
next application that asks gets the same answer. Those rows live in the
answer memory (``custom_answers``) under their own keys:

- ``@sensitive_<kind>``: a self-identification answer, by what it asks;
- ``@own:<question>``: the user's answer to that very question;
- ``@authorized_to_work`` / ``@requires_sponsorship``: a legal answer kept
  for that kind of box (pointed at and saved in Job Catcher).

They go to the user's own Job Catcher (the autofill bundle) and their own
"My answers" page, and nowhere else: the master profile Claude reads and the
"about the user" text an AI model is given leave them out. Pure: unit-tested
in tests/test_custom_answers_060.py. The same keys as
extension/src/autofill/classify/answers.js (``isOwnKey``).
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Protocol, TypeVar

_PREFIXES = ("@own:", "@sensitive_")
# Legal answers kept by the kind of box: personal too.
_LEGAL_KEYS = frozenset({"@authorized_to_work", "@requires_sponsorship"})


def is_personal_key(question_key: str | None) -> bool:
    """Is this the key of one of the user's own personal answers?"""
    key = str(question_key or "")
    return key.startswith(_PREFIXES) or key in _LEGAL_KEYS


class _Answer(Protocol):
    question_key: str


A = TypeVar("A", bound=_Answer)


def without_personal(answers: Iterable[A]) -> list[A]:
    """The remembered answers an AI (or Claude) may be shown."""
    return [a for a in answers if not is_personal_key(a.question_key)]
