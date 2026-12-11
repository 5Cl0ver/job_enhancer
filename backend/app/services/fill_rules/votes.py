"""Shared meaning votes (072 D4): people's word on which profile answer a
question asks for, as hashes only, and the few that enough people agree on.

A meaning is promoted into the rule map when:

- at least ``MIN_PEOPLE`` (3) different people said yes,
- it is not the case that 2 or more people, and 10% or more of those who
  spoke, said no (a fill from it changed),
- no other meaning for the same question (label and choices) has 2 or more
  yes votes (a question people read two ways is nobody's to guess),
- only accounts at least ``MIN_AGE_DAYS`` (7) old, not deleted, count,
- and the owner hasn't blocked it (Admin).

No reply ever pairs a person with a hash: the Admin view shows counts only.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.meaning_vote import MeaningVote
from app.models.user import User

MIN_PEOPLE = 3
MAX_NO_SHARE = 0.10
# ...and at least this many different people: one account can't keep a meaning out.
MIN_NO_PEOPLE = 2
COMPETING_MIN = 2
MIN_AGE_DAYS = 7
MAX_PER_CALL = 50
# Calls a person may send a day (each up to MAX_PER_CALL votes).
DAILY_CALLS = 20
USAGE_KIND = "meaning_votes"


def vote_key(label_sha: str, options_sha: str, meaning: str) -> str:
    """How the owner names one promoted meaning to block it."""
    return f"{label_sha}:{options_sha}:{meaning}"


async def record(db: AsyncSession, user_id: uuid.UUID, votes: list[dict]) -> int:
    """Keep each vote (one per person per question, kind of box and meaning:
    a newer one replaces the older). Returns how many were kept."""
    kept = 0
    for v in votes:
        where = (
            MeaningVote.user_id == user_id,
            MeaningVote.system == v["system"],
            MeaningVote.label_sha == v["label_sha"],
            MeaningVote.options_sha == v["options_sha"],
            MeaningVote.kind == v["kind"],
            MeaningVote.meaning == v["meaning"],
        )
        row = await db.scalar(select(MeaningVote).where(*where))
        if row is None:
            try:
                async with db.begin_nested():
                    db.add(MeaningVote(user_id=user_id, **v))
                    await db.flush()
            except IntegrityError:  # sent twice at once: the other one is kept
                continue
        else:
            row.polarity = v["polarity"]
            row.created_at = datetime.now(UTC)
        kept += 1
    await db.flush()
    return kept


async def tallies(db: AsyncSession, now: datetime | None = None) -> list[dict]:
    """Yes and no counts per (system, question, choices, kind, meaning): a
    kind is counted on its own, so no one voter decides the kind served.
    Counting
    only accounts old enough and not deleted."""
    cutoff = (now or datetime.now(UTC)) - timedelta(days=MIN_AGE_DAYS)
    yes = func.sum(case((MeaningVote.polarity > 0, 1), else_=0))
    no = func.sum(case((MeaningVote.polarity < 0, 1), else_=0))
    rows = (
        await db.execute(
            select(
                MeaningVote.system,
                MeaningVote.label_sha,
                MeaningVote.options_sha,
                MeaningVote.meaning,
                MeaningVote.kind,
                yes,
                no,
            )
            .join(User, User.id == MeaningVote.user_id)
            .where(User.deleted_at.is_(None), User.created_at <= cutoff)
            .group_by(
                MeaningVote.system,
                MeaningVote.label_sha,
                MeaningVote.options_sha,
                MeaningVote.meaning,
                MeaningVote.kind,
            )
        )
    ).all()
    return [
        {
            "system": s,
            "label_sha": label,
            "options_sha": opts,
            "meaning": meaning,
            "kind": kind,
            "yes": int(y or 0),
            "no": int(n or 0),
        }
        for s, label, opts, meaning, kind, y, n in rows
    ]


def judge(rows: list[dict], blocked: set[str]) -> list[dict]:
    """Each tally with its verdict: promoted, or why not yet."""
    readings: dict[tuple[str, str], set[str]] = {}
    for r in rows:
        if r["yes"] >= COMPETING_MIN:
            readings.setdefault((r["label_sha"], r["options_sha"]), set()).add(
                r["meaning"]
            )
    out = []
    for r in rows:
        spoke = r["yes"] + r["no"]
        others = readings.get((r["label_sha"], r["options_sha"]), set()) - {
            r["meaning"]
        }
        key = vote_key(r["label_sha"], r["options_sha"], r["meaning"])
        if key in blocked:
            why = "blocked"
        elif others:
            why = "disputed"
        elif r["yes"] < MIN_PEOPLE:
            why = "too_few"
        elif r["no"] >= MIN_NO_PEOPLE and r["no"] / spoke >= MAX_NO_SHARE:
            why = "changed_too_often"
        else:
            why = ""
        out.append({**r, "key": key, "promoted": not why, "why": why})
    return out


async def promoted(db: AsyncSession, blocked: set[str]) -> list[dict]:
    """The meanings served in the rule map's ``votes``: hashes and ids only."""
    return [
        {
            "system": r["system"],
            "label_sha": r["label_sha"],
            "options_sha": r["options_sha"],
            "kind": r["kind"],
            "meaning": r["meaning"],
        }
        for r in sorted(
            judge(await tallies(db), blocked),
            key=lambda r: (r["system"], r["label_sha"], r["options_sha"], r["meaning"]),
        )
        if r["promoted"]
    ]
