"""The action layer's frame (spec 048): one registered function per user
action, with a typed input, a plain JSON output, and ``needs_confirm``.

- ``Ctx``: the caller's session and user, plus work to do after the caller
  commits (a bot run starts in the background only once its row is saved).
- ``action(...)``: registers an action. ``needs_confirm`` actions asked for by
  an AI wait for the user's OK in the app (``confirmations``); everything
  else runs straight away.
- Errors are ``HTTPException`` everywhere (what most services already
  raise): a route lets them through, the connector turns them into a plain
  tool error. ``guard`` maps the apply services' Python errors to them.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User

# Who called the action. "ai" = a connected AI (the connector's tools); the
# rest are the user in the app, the Job Catcher panel or the phone.
VIA_AI = "ai"
VIA_USER = ("app", "panel", "phone")


@dataclass
class Ctx:
    db: AsyncSession
    user: User
    via: str = "app"
    after_commit: list[Callable[[], None]] = field(default_factory=list)

    @property
    def user_id(self) -> uuid.UUID:
        return self.user.id


class ActionIn(BaseModel):
    """Every action's input: unknown fields are refused, so a typo in a tool
    call is an error, not an ignored setting."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


Run = Callable[[Ctx, Any], Awaitable[dict[str, Any]]]
Summary = Callable[[Ctx, Any], Awaitable[str]]


@dataclass(frozen=True)
class Action:
    name: str
    input: type[ActionIn]
    run: Run
    needs_confirm: bool = False
    # What the user is asked to OK, in plain words (needs_confirm only). It
    # also checks the action can be done (the job is theirs) before asking.
    summary: Summary | None = None


ACTIONS: dict[str, Action] = {}


def action(
    name: str,
    input: type[ActionIn],
    *,
    needs_confirm: bool = False,
    summary: Summary | None = None,
) -> Callable[[Run], Run]:
    def register(fn: Run) -> Run:
        if name in ACTIONS:
            raise RuntimeError(f"Action {name} is registered twice")
        if needs_confirm and summary is None:
            raise RuntimeError(f"Action {name} needs a summary to confirm")
        ACTIONS[name] = Action(
            name=name,
            input=input,
            run=fn,
            needs_confirm=needs_confirm,
            summary=summary,
        )
        return fn

    return register


def get(name: str) -> Action:
    found = ACTIONS.get(name)
    if found is None:
        raise HTTPException(status_code=404, detail="Unknown action")
    return found


def out(value: Any) -> Any:
    """JSON-ready (ids and times as strings)."""
    return jsonable_encoder(value)


def parse_id(value: Any, what: str = "id") -> uuid.UUID:
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value).strip())
    except (ValueError, AttributeError):
        raise HTTPException(
            status_code=422, detail=f"That {what} isn't a valid id"
        ) from None


@contextmanager
def guard() -> Iterator[None]:
    """The apply services' errors in the shape every action uses."""
    from app.services import apply_runs

    try:
        yield
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc) or "Not found") from exc
    except apply_runs.RunBusy as busy:
        job = busy.job or {}
        what = " at ".join(x for x in (job.get("title"), job.get("company")) if x)
        raise HTTPException(
            status_code=409,
            detail=(
                "Another application is already going"
                + (f" ({what})" if what else "")
                + ". Stop it first, or finish it."
            ),
        ) from None
    except apply_runs.NotFilling as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
