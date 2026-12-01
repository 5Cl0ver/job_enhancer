"""The action layer (spec 048): every user action once, used by the app's
buttons, the Ask bar and AI tools alike.

    find.py     list / run / stop bots, a run's finds, keep, skip
    prepare.py  match a job, build + approve a résumé or letter, résumés
    apply.py    Apply for me (start, status, continue, answers, stop),
                mark applied (needs the user's OK), set a stage
    profile.py  add / change a fact (needs the user's OK)
    needs_you.py  what is waiting on the user, everywhere

``call`` is the one way in: an action with ``needs_confirm`` asked for by an
AI waits for the user's OK (``confirmations``); anything else runs now. The
caller commits, then runs ``ctx.after_commit``.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError

from app.services.actions import (  # noqa: F401
    apply,
    confirmations,
    find,
    needs_you,
    prepare,
    profile,
)
from app.services.actions.base import ACTIONS, VIA_AI, Action, Ctx, get


def _plain(exc: ValidationError) -> str:
    parts = []
    for e in exc.errors()[:3]:
        where = ".".join(str(x) for x in e.get("loc", ()))
        parts.append(f"{where}: {e.get('msg', 'not valid')}" if where else e["msg"])
    return "; ".join(parts) or "That isn't valid."


async def call(ctx: Ctx, name: str, raw: dict[str, Any] | None = None) -> dict:
    """Run the action ``name`` for ``ctx.user`` with ``raw`` input, or keep it
    for the user's OK when an AI asks for one that needs it."""
    a = get(name)
    try:
        data = a.input.model_validate(raw or {})
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=_plain(exc)) from None
    if a.needs_confirm and ctx.via == VIA_AI:
        return await confirmations.ask(ctx, a, data)
    return await a.run(ctx, data)


def needs_confirm() -> list[str]:
    return sorted(n for n, a in ACTIONS.items() if a.needs_confirm)


__all__ = ["ACTIONS", "Action", "Ctx", "VIA_AI", "call", "confirmations"]
