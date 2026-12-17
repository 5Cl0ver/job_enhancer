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
its words, at most ``MAX_FACTS``. Nothing is cached, kept or logged here: the
facts are read for one request and go with it.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from app.profile import catalog, read
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher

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


def _fact(a: read.Answer) -> Fact | None:
    text = " ".join(str(a.value_text or "").split())
    label = " ".join(str(a.label or "").split())
    if not text or not label:
        return None
    if len(text) > VALUE_CHARS:
        text = text[:VALUE_CHARS].rsplit(" ", 1)[0] + " …"
    return Fact(label[:LABEL_CHARS], text)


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
    db, user_id: uuid.UUID, questions: Sequence[tuple[str, str, Sequence[str]]]
) -> dict[str, list[Fact]]:
    """``questions``: (id, text, choice labels). Returns id → its facts (an
    id with none is left out)."""
    if not questions:
        return {}
    safe = [a for a in await read.ai_safe_answers(db, user_id) if may_go(a.field_key)]
    if not safe:
        return {}
    by_key = {a.field_key: a for a in safe}
    matches = await RulesMatcher().match(
        db, user_id, [Question(id=i, text=t, options=tuple(o)) for i, t, o in questions]
    )
    out: dict[str, list[Fact]] = {}
    for (qid, text, _), m in zip(questions, matches, strict=True):
        keys = [k for k in (m.field_key, m.runner_up) if k in by_key]
        keys += [k for k in _topic(text, safe) if k not in keys]
        facts = [f for k in keys if (f := _fact(by_key[k])) is not None]
        if facts:
            out[qid] = facts[:MAX_FACTS]
    return out
