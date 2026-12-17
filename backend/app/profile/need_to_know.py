"""Need-to-know facts (spec 085 A): for each open question the AI is asked,
the few profile answers that question's topic needs, nothing more.

A fact is one of the person's own answers, as ``read.ai_safe_answers`` gives
them (never a sensitive field, a forgotten answer, a secret, or a custom
answer whose words read as private), and then only from the sections an
application question may need the AI to read: availability, experience and
education, how they heard of a job, the city / state / country they live in,
and their own custom fields. Never contact details, the street, links, pay,
work authorization, self-identification, age, legal answers or consent:
those are the user's own, filled by the rules or left to them, never
guessed, and never sent, even shortened ("over 18: yes" included).

Which facts a question gets: the fields the matcher named for it (its field
and its runner-up), then the answers whose label or linked wording shares
its words, at most ``MAX_FACTS``. Only an answer kept for everywhere, or for
this very saved job (never another job's). A custom answer whose label or
value reads as private (``never_sent``, ``read.private_question``,
``read.private_answer``) never goes.

Only one fact can PROVE an answer (``Fact.proof``): the field the matcher
itself settled on (``fill`` or ``check``), read the right way round (no
``negate``: "Are you unwilling to relocate?" is never proven by "Willing to
relocate: Yes"). The runner-up and the facts found by shared words go as
context only: the AI may use them, but its answer stays a guess the user
checks. Nothing is cached, kept or logged here: the facts are read for one
request and go with it.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from app.profile import catalog, read
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.services.answer_suggest import never_sent

MAX_FACTS = 3
LABEL_CHARS = 80
VALUE_CHARS = 120
# The sections a fact may come from, and the few address fields that say
# where the person is without saying where they live.
FACT_SECTIONS = frozenset(("avail", "exp", "app", "other"))
FACT_FIELDS = frozenset(
    (
        "address.city",
        "address.state",
        "address.country",
        "address.location",
        "address.based_in_country",
    )
)
# Inside those sections, never: a person's name (who referred them) or an
# essay (too long to be a fact, and the user's own words to the employer).
NEVER_FIELDS = frozenset(("app.referred_by", "app.why_company"))
NEVER_TYPES = frozenset(("long_text", "file", "self_id", "money"))
CUSTOM_PREFIX = "custom."


@dataclass(frozen=True)
class Fact:
    label: str
    text: str
    # The matcher's own field, read the right way round: may prove an answer.
    proof: bool = False


def may_go(field_key: str) -> bool:
    """May this field's answer go to the AI as a fact at all?"""
    if field_key.startswith(CUSTOM_PREFIX):
        return True  # ai_safe_answers already judged it by its words
    f = catalog.field(field_key)
    if f is None or f.sensitive or field_key in NEVER_FIELDS or f.type in NEVER_TYPES:
        return False
    return field_key in FACT_FIELDS or field_key.split(".", 1)[0] in FACT_SECTIONS


def _words(*texts: str | None) -> set[str]:
    return {w for t in texts if t for w in clean_question(t).split()}


def _fact(a: read.Answer, proof: bool) -> Fact | None:
    text = " ".join(str(a.value_text or "").split())
    label = " ".join(str(a.label or "").split())
    if not text or not label:
        return None
    if a.field_key.startswith(CUSTOM_PREFIX) and (
        never_sent(label, [])
        or read.private_question(label, a.question)
        or read.private_answer(text)
    ):
        return None
    if len(text) > VALUE_CHARS:
        text = text[:VALUE_CHARS].rsplit(" ", 1)[0] + " …"
    return Fact(label[:LABEL_CHARS], text, proof)


def _mine(
    answers: Sequence[read.Answer], saved_job_id: uuid.UUID | None
) -> dict[str, read.Answer]:
    """One answer per field: this saved job's own, else the one kept for
    everywhere. Another job's or a company's answer is never used."""
    out: dict[str, read.Answer] = {}
    for a in answers:
        if a.scope == "everywhere":
            out.setdefault(a.field_key, a)
    for a in answers:
        if (
            a.scope == "job"
            and saved_job_id is not None
            and a.saved_job_id == saved_job_id
        ):
            out[a.field_key] = a
    return out


def _topic(question: str, answers: Sequence[read.Answer]) -> list[str]:
    """Field keys whose label or wording shares the question's words, the
    closest first: at least half the label's words, and one at the least."""
    want = _words(question)
    if not want:
        return []
    scored = []
    for a in answers:
        label = _words(a.label)
        shared = want & (label | _words(a.question))
        if not shared or len(shared) * 2 < len(label):
            continue
        scored.append((-len(shared), a.field_key))
    return [k for _, k in sorted(scored)]


async def facts_for(
    db,
    user_id: uuid.UUID,
    questions: Sequence[tuple[str, str, Sequence[str]]],
    *,
    saved_job_id: uuid.UUID | None = None,
) -> dict[str, list[Fact]]:
    """``questions``: (id, text, choice labels). Returns id → its facts (an
    id with none is left out)."""
    if not questions:
        return {}
    by_key = _mine(
        [a for a in await read.ai_safe_answers(db, user_id) if may_go(a.field_key)],
        saved_job_id,
    )
    if not by_key:
        return {}
    safe = list(by_key.values())
    matches = await RulesMatcher().match(
        db, user_id, [Question(id=i, text=t, options=tuple(o)) for i, t, o in questions]
    )
    out: dict[str, list[Fact]] = {}
    for (qid, text, _), m in zip(questions, matches, strict=True):
        proof = (
            m.field_key if m.decision in ("fill", "check") and not m.transform else None
        )
        keys = [k for k in (m.field_key, m.runner_up) if k in by_key]
        keys += [k for k in _topic(text, safe) if k not in keys]
        facts = [f for k in keys if (f := _fact(by_key[k], k == proof)) is not None]
        if facts:
            out[qid] = facts[:MAX_FACTS]
    return out
