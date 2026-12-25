"""REMEMBER actions (spec 048): facts the user told the app ("things told to
Claude", Settings › Résumés). Applications are filled from these, so adding
or changing one when an AI asks needs the user's OK in the app."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import func, select

from app.models.apply import ProfileFact
from app.profile import legacy as profile_legacy
from app.profile import switch as profile_switch
from app.services.actions.base import ActionIn, Ctx, action, out, parse_id
from app.services.secret_answers import never_keep

MAX_FACTS = 300


def _plain(text: str) -> str:
    """One line, every word kept: the user OKs exactly what will be saved."""
    return " ".join(text.split())


def _change(question: str, old: str, new: str) -> str:
    return f'Change "{_plain(question)}" from "{_plain(old)}" to "{_plain(new)}"'


def _never_an_ssn(answer: str, question: str | None = None) -> None:
    """Spec 092: a Social Security number is never kept as a fact, and never
    waits for an OK either (refused before anything is stored)."""
    if never_keep(answer, question):
        raise HTTPException(
            status_code=422,
            detail="That looks like a Social Security number. It is never kept.",
        )


class AddFactIn(ActionIn):
    question: str = Field(min_length=1, max_length=300)
    answer: str = Field(min_length=1, max_length=2000)


async def _same_question(ctx: Ctx, question: str) -> ProfileFact | None:
    rows = await ctx.db.scalars(
        select(ProfileFact).where(ProfileFact.user_id == ctx.user_id)
    )
    wanted = question.strip().lower()
    return next((f for f in rows if f.question.strip().lower() == wanted), None)


async def _same_in_store(ctx: Ctx, question: str) -> dict | None:
    """The store's fact with this very question (spec 083), if any."""
    wanted = question.strip().lower()
    for row in await profile_legacy.fact_rows(ctx.db, ctx.user_id):
        if row["question"].strip().lower() == wanted:
            return row
    return None


async def _add_summary(ctx: Ctx, data: AddFactIn) -> str:
    _never_an_ssn(data.answer, data.question)
    if await profile_switch.uses_store(ctx.db, ctx.user):
        row = await _same_in_store(ctx, data.question)
        if row is not None:
            return _change(row["question"], row["answer"], data.answer)
        return f'Remember "{_plain(data.question)}": "{_plain(data.answer)}"'
    same = await _same_question(ctx, data.question)
    if same is not None:
        return _change(same.question, same.answer, data.answer)
    return f'Remember "{_plain(data.question)}": "{_plain(data.answer)}"'


@action("add_fact", AddFactIn, needs_confirm=True, summary=_add_summary)
async def add_fact(ctx: Ctx, data: AddFactIn) -> dict:
    """A new fact; the same question again changes its answer instead."""
    _never_an_ssn(data.answer, data.question)
    if await profile_switch.uses_store(ctx.db, ctx.user):
        # Spec 083, W10: an answer in the store, confirmed (the user OKed
        # it in the app). No fact cap: the store holds them.
        row = await _same_in_store(ctx, data.question)
        if row is not None:
            await profile_legacy.edit_fact(ctx.db, ctx.user_id, row["id"], data.answer)
            fact_id = row["id"]
        else:
            kept = await profile_legacy.remember_fact(
                ctx.db, ctx.user_id, data.question, data.answer
            )
            if kept is None:
                raise HTTPException(status_code=422, detail="That can't be kept.")
            fact_id = kept.id
        await ctx.db.flush()
        return out(
            {"fact_id": fact_id, "question": data.question, "answer": data.answer}
        )
    same = await _same_question(ctx, data.question)
    now = datetime.now(UTC)
    if same is not None:
        same.answer, same.updated_at = data.answer, now
        fact = same
    else:
        count = await ctx.db.scalar(
            select(func.count()).where(ProfileFact.user_id == ctx.user_id)
        )
        if (count or 0) >= MAX_FACTS:
            raise HTTPException(
                status_code=422, detail=f"You can keep up to {MAX_FACTS} facts."
            )
        fact = ProfileFact(
            id=uuid.uuid4(),
            user_id=ctx.user_id,
            question=data.question,
            answer=data.answer,
            created_at=now,
            updated_at=now,
        )
        ctx.db.add(fact)
    await ctx.db.flush()
    return out({"fact_id": fact.id, "question": fact.question, "answer": fact.answer})


class EditFactIn(ActionIn):
    fact_id: str = Field(min_length=1, max_length=40)
    answer: str = Field(min_length=1, max_length=2000)


async def _own_fact(ctx: Ctx, fact_id: str) -> ProfileFact:
    fact = await ctx.db.scalar(
        select(ProfileFact).where(
            ProfileFact.id == parse_id(fact_id, "fact"),
            ProfileFact.user_id == ctx.user_id,
        )
    )
    if fact is None:
        raise HTTPException(status_code=404, detail="That fact isn't yours.")
    return fact


async def _store_fact(ctx: Ctx, fact_id: str) -> dict:
    """A fact in the store by its answer id or an old fact id (spec 083)."""
    row = await profile_legacy.fact_question(
        ctx.db, ctx.user_id, parse_id(fact_id, "fact")
    )
    if row is None:
        raise HTTPException(status_code=404, detail="That fact isn't yours.")
    return row


async def _edit_summary(ctx: Ctx, data: EditFactIn) -> str:
    _never_an_ssn(data.answer)
    if await profile_switch.uses_store(ctx.db, ctx.user):
        row = await _store_fact(ctx, data.fact_id)
        _never_an_ssn(data.answer, row["question"])
        return _change(row["question"], row["answer"], data.answer)
    fact = await _own_fact(ctx, data.fact_id)
    _never_an_ssn(data.answer, fact.question)
    return _change(fact.question, fact.answer, data.answer)


@action("edit_fact", EditFactIn, needs_confirm=True, summary=_edit_summary)
async def edit_fact(ctx: Ctx, data: EditFactIn) -> dict:
    _never_an_ssn(data.answer)
    if await profile_switch.uses_store(ctx.db, ctx.user):  # spec 083, W11
        row = await _store_fact(ctx, data.fact_id)
        _never_an_ssn(data.answer, row["question"])
        await profile_legacy.edit_fact(ctx.db, ctx.user_id, row["id"], data.answer)
        await ctx.db.flush()
        return out(
            {"fact_id": row["id"], "question": row["question"], "answer": data.answer}
        )
    fact = await _own_fact(ctx, data.fact_id)
    fact.answer, fact.updated_at = data.answer, datetime.now(UTC)
    await ctx.db.flush()
    return out({"fact_id": fact.id, "question": fact.question, "answer": fact.answer})
