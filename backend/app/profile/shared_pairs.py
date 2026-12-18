"""Shared meaning links (spec 087 PR 4, FR-21): two wordings several people
said mean the same, offered to others as a card, never a fill.

- ``vote(db, user_id, question, past_wording, verdict)``: one person's word
  ("Use it" = ``same``, "Not the same question" = ``different``) on a pair
  of wordings. Both are cleaned (``clean_question``) and checked first
  (``shareable``): a wording that holds an email, a web address, a number,
  anything private (``answer_once.private_wording``), one of this person's
  own answers (a planted value: their name in "Is <name> your full name?")
  or one of their saved jobs' companies is never shared. The pair row
  holds the two cleaned wordings and the counts only: no user id, no value.
  A person's word is its own row (``SharedMeaningVote``), so the counts are
  of distinct people, it goes with the account at once (``forget_user``)
  and it is in the data export (``export_rows``).
- ``offered(db, cleaned_questions)``: for each new cleaned wording, the
  past cleaned wordings linked by ``MIN_USERS`` (3) or more people with no
  "not the same" at all. ``learning.raise_misses`` only raises a miss to a
  card with them.

At our scale (owner and friends) this will rarely fire (research D14):
personal learning is the lever.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterable, Sequence
from typing import Literal

from sqlalchemy import delete, func, or_, select

from app.profile.clean import clean_question
from app.profile.models import ProfileAnswer, SharedMeaningPair, SharedMeaningVote

MIN_USERS = 3
_EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[a-z]{2,}", re.I)
_URL = re.compile(
    r"https?://|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|dev|example)\b", re.I
)
_DIGITS = re.compile(r"\d")
_WORD = re.compile(r"[a-z0-9]+")
# Value words shorter than this, or these, are too common to say anything.
_MIN_VALUE_WORD = 4
_COMMON = frozenset(
    {"true", "false", "none", "other", "prefer", "with", "that", "this", "your"}
)


def _value_words(values: Iterable[str]) -> set[str]:
    out: set[str] = set()
    for v in values:
        for w in _WORD.findall(str(v or "").lower()):
            if len(w) >= _MIN_VALUE_WORD and w not in _COMMON:
                out.add(w)
    return out


def shareable(
    wording: str, own_values: Iterable[str] = (), companies: Sequence[str] = ()
) -> str | None:
    """The cleaned wording when it may be shared, else None."""
    from app.profile.answer_once import private_wording

    text = " ".join(str(wording or "").split())
    if not text or len(text) > 300:
        return None
    if _EMAIL.search(text) or _URL.search(text) or _DIGITS.search(text):
        return None
    if private_wording(text):
        return None
    words = set(_WORD.findall(text.lower()))
    if words & _value_words(own_values):
        return None
    low = f" {' '.join(_WORD.findall(text.lower()))} "
    for c in companies:
        name = " ".join(_WORD.findall(str(c or "").lower()))
        if name and f" {name} " in low:
            return None
    cleaned = clean_question(text)
    return cleaned[:255] if cleaned else None


async def _own_values(db, user_id: uuid.UUID) -> list[str]:
    rows = await db.execute(
        select(ProfileAnswer.value_text, ProfileAnswer.value).where(
            ProfileAnswer.user_id == user_id
        )
    )
    out: list[str] = []
    for text, value in rows:
        if text:
            out.append(str(text))
        elif value is not None and not isinstance(value, bool):
            out.append(str(value))
    return out


def _order(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a <= b else (b, a)


async def _recount(db, pair: SharedMeaningPair) -> None:
    rows = (
        await db.execute(
            select(SharedMeaningVote.verdict, func.count())
            .where(SharedMeaningVote.pair_id == pair.id)
            .group_by(SharedMeaningVote.verdict)
        )
    ).all()
    counts = dict(rows)
    pair.users = int(counts.get("same", 0))
    pair.rejects = int(counts.get("different", 0))


async def vote(
    db,
    user_id: uuid.UUID,
    question: str,
    past_wording: str,
    verdict: Literal["same", "different"],
) -> bool:
    """Keep this person's word on the pair. False (nothing kept) when either
    wording may not be shared or the two are the same wording."""
    from app.profile.answer_once import saved_job_names

    values = await _own_values(db, user_id)
    companies, _titles = await saved_job_names(db, user_id)
    a = shareable(question, values, companies)
    b = shareable(past_wording, values, companies)
    if a is None or b is None or a == b:
        return False
    a, b = _order(a, b)
    pair = await db.scalar(
        select(SharedMeaningPair).where(
            SharedMeaningPair.cleaned_a == a, SharedMeaningPair.cleaned_b == b
        )
    )
    if pair is None:
        pair = SharedMeaningPair(id=uuid.uuid4(), cleaned_a=a, cleaned_b=b)
        db.add(pair)
        await db.flush()
    mine = await db.scalar(
        select(SharedMeaningVote).where(
            SharedMeaningVote.pair_id == pair.id, SharedMeaningVote.user_id == user_id
        )
    )
    if mine is None:
        db.add(
            SharedMeaningVote(
                id=uuid.uuid4(), pair_id=pair.id, user_id=user_id, verdict=verdict
            )
        )
    else:
        mine.verdict = verdict
    await db.flush()
    await _recount(db, pair)
    await db.flush()
    return True


async def offered(db, cleaned_questions: Iterable[str]) -> dict[str, set[str]]:
    """For each cleaned wording asked, the cleaned past wordings shared
    with it (3+ people, no reject). Read fresh: no cache to go stale."""
    asked = {q for q in cleaned_questions if q}
    if not asked:
        return {}
    rows = await db.scalars(
        select(SharedMeaningPair).where(
            SharedMeaningPair.users >= MIN_USERS,
            SharedMeaningPair.rejects == 0,
            or_(
                SharedMeaningPair.cleaned_a.in_(asked),
                SharedMeaningPair.cleaned_b.in_(asked),
            ),
        )
    )
    out: dict[str, set[str]] = {}
    for r in rows:
        if r.cleaned_a in asked:
            out.setdefault(r.cleaned_a, set()).add(r.cleaned_b)
        if r.cleaned_b in asked:
            out.setdefault(r.cleaned_b, set()).add(r.cleaned_a)
    return out


async def forget_user(db, user_id: uuid.UUID) -> None:
    """An account deleted: its words go at once and the counts follow."""
    pair_ids = list(
        await db.scalars(
            select(SharedMeaningVote.pair_id).where(
                SharedMeaningVote.user_id == user_id
            )
        )
    )
    if not pair_ids:
        return
    await db.execute(
        delete(SharedMeaningVote).where(SharedMeaningVote.user_id == user_id)
    )
    for pair in list(
        await db.scalars(
            select(SharedMeaningPair).where(SharedMeaningPair.id.in_(pair_ids))
        )
    ):
        await _recount(db, pair)
        if not pair.users and not pair.rejects:
            # Nobody else ever voted on it: its wordings were only this
            # account's, so they go too (FR-22).
            await db.delete(pair)
    await db.flush()


async def export_rows(db, user_id: uuid.UUID) -> list[dict]:
    rows = await db.execute(
        select(SharedMeaningVote, SharedMeaningPair)
        .join(SharedMeaningPair, SharedMeaningPair.id == SharedMeaningVote.pair_id)
        .where(SharedMeaningVote.user_id == user_id)
        .order_by(SharedMeaningVote.created_at)
    )
    return [
        {
            "question_a": p.cleaned_a,
            "question_b": p.cleaned_b,
            "verdict": v.verdict,
            "created_at": v.created_at.isoformat() if v.created_at else None,
        }
        for v, p in rows
    ]
