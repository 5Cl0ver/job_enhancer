"""FIND actions (spec 046 through 048): the user's job bots, their runs and
the jobs they found. Thin wrappers over ``services.bots.service`` and the
Results services (a bot's finds are Scout findings)."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.models.bots import Bot
from app.models.scout import DRIVER_BOT, ScoutRun
from app.schemas.scout import SaveFindingIn
from app.services import scout_results as results
from app.services import scout_review as review
from app.services.actions.base import ActionIn, Ctx, action, out, parse_id
from app.services.bots import engine
from app.services.bots import service as bots

MAX_RESULTS = 50


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
async def find_bot(ctx: Ctx, bot: str) -> Bot:
    """One of the user's bots by id or by name (any case)."""
    text = (bot or "").strip()
    try:
        return await bots.get_bot(ctx.db, ctx.user_id, uuid.UUID(text))
    except ValueError:
        pass
    mine = await bots.list_bots(ctx.db, ctx.user_id)
    hits = [b for b in mine if b.name.lower() == text.lower()]
    if len(hits) == 1:
        return hits[0]
    names = ", ".join(b.name for b in mine) or "none yet"
    if hits:
        raise HTTPException(
            status_code=409,
            detail=f"More than one bot is named '{text}'. Use its id.",
        )
    raise HTTPException(
        status_code=404, detail=f"No bot named '{text}'. Your bots: {names}"
    )


async def last_run(ctx: Ctx, bot: Bot) -> ScoutRun | None:
    return await ctx.db.scalar(
        select(ScoutRun)
        .where(
            ScoutRun.bot_id == bot.id,
            ScoutRun.user_id == ctx.user_id,
            ScoutRun.driver == DRIVER_BOT,
        )
        .order_by(ScoutRun.created_at.desc())
        .limit(1)
    )


def _run(view) -> dict:
    return out(
        {
            "run_id": view.id,
            "bot_id": view.bot_id,
            "name": view.name,
            "status": view.status,
            "note": view.note,
            "started_at": view.started_at,
            "finished_at": view.finished_at,
            "found": view.found,
            "kept": view.kept,
            "great": view.great,
            "dropped": [{"why": d.label, "count": d.count} for d in view.dropped],
            "needs_you": [
                {"site": n.site, "problem": n.problem} for n in view.needs_you
            ],
        }
    )


def _result(item: dict) -> dict:
    return out(
        {
            "result_id": item["id"],
            "title": item["title"],
            "company": item["company"],
            "location": item["location"],
            "url": item["url"],
            "fit": item["fit"],
            "band": item["band"],
            "why_fit": item["why_fit"],
            "gaps": item["gaps"],
            "status": item["status"],
            "saved_job_id": item["saved_job_id"],
            "can_keep": bool(item["can_save"] or item["can_save_anyway"]),
            "run_id": item["run_id"],
        }
    )


# --------------------------------------------------------------------------- #
# Bots and runs
# --------------------------------------------------------------------------- #
class NoInput(ActionIn):
    pass


@action("list_bots", NoInput)
async def list_bots(ctx: Ctx, data: NoInput) -> dict:
    views = await bots.bots_out(
        ctx.db, ctx.user_id, await bots.list_bots(ctx.db, ctx.user_id)
    )
    return {
        "bots": [
            out(
                {
                    "bot_id": b.id,
                    "name": b.name,
                    "status": b.status,
                    "titles": b.titles,
                    # What the bot really uses (its own, else the profile's).
                    "place": b.effective.get("place"),
                    "remote": b.effective.get("remote", "any"),
                    "paused": b.paused,
                    "next_run_at": b.next_run_at,
                    "last_run": b.last_run.model_dump() if b.last_run else None,
                }
            )
            for b in views
        ]
    }


class BotIn(ActionIn):
    bot: str = Field(min_length=1, max_length=80, description="Bot id or name")


@action("run_bot", BotIn)
async def run_bot(ctx: Ctx, data: BotIn) -> dict:
    bot = await find_bot(ctx, data.bot)
    run = await bots.start(ctx.db, ctx.user_id, bot.id)
    run_id = run.id
    # The server part starts once the caller has saved the run.
    ctx.after_commit.append(lambda: engine.launch(run_id))
    return _run(await bots.run_view(ctx.db, ctx.user_id, run_id))


class StopBotIn(ActionIn):
    bot: str | None = Field(None, max_length=80)
    run_id: str | None = Field(None, max_length=40)


@action("stop_bot", StopBotIn)
async def stop_bot(ctx: Ctx, data: StopBotIn) -> dict:
    if data.run_id:
        run_id = parse_id(data.run_id, "run")
    elif data.bot:
        bot = await find_bot(ctx, data.bot)
        running = await engine.open_run(ctx.db, bot.id)
        if running is None:
            raise HTTPException(status_code=409, detail="That bot isn't running.")
        run_id = running.id
    else:
        raise HTTPException(status_code=422, detail="Say which bot or run to stop.")
    await bots.stop(ctx.db, ctx.user_id, run_id)
    return _run(await bots.run_view(ctx.db, ctx.user_id, run_id))


class BotResultsIn(ActionIn):
    bot: str | None = Field(None, max_length=80)
    run_id: str | None = Field(None, max_length=40)
    status: Literal["new", "saved", "passed"] = "new"
    limit: int = Field(20, ge=1, le=MAX_RESULTS)


@action("bot_results", BotResultsIn)
async def bot_results(ctx: Ctx, data: BotResultsIn) -> dict:
    """A run's finds, best first: the bot's last run, a given run, or the
    latest run of any kind."""
    run = "last"
    if data.run_id:
        run_id = parse_id(data.run_id, "run")
        await bots.get_run(ctx.db, ctx.user_id, run_id)  # theirs, a bot's
        run = str(run_id)
    elif data.bot:
        found = await last_run(ctx, await find_bot(ctx, data.bot))
        if found is None:
            return {"run_id": None, "results": [], "counts": {}}
        run = str(found.id)
    page = await results.list_findings(
        ctx.db, ctx.user_id, run=run, status=data.status, limit=data.limit
    )
    items = page["items"]
    if items:
        run = str(items[0]["run_id"])
    return {
        "run_id": None if run == "last" else run,
        "results": [_result(i) for i in items],
        "counts": page["counts"],
    }


class ResultIn(ActionIn):
    result_id: str = Field(min_length=1, max_length=40)


@action("keep_result", ResultIn)
async def keep_result(ctx: Ctx, data: ResultIn) -> dict:
    """Save a found job into My Jobs (the run's folder), as Keep does. The
    posting's copy is used when there is one; else it is saved from its title,
    company and link (Save anyway), when that is allowed."""
    saved = await review.save_one(
        ctx.db,
        ctx.user_id,
        parse_id(data.result_id, "result"),
        SaveFindingIn(anyway=True),
    )
    return out(
        {
            "result_id": saved.finding_id,
            "saved_job_id": saved.saved_job_id,
            "already": saved.already,
            "folder": saved.folder.name,
        }
    )


@action("skip_result", ResultIn)
async def skip_result(ctx: Ctx, data: ResultIn) -> dict:
    """Not for me: the job leaves New and later runs skip it."""
    item = await results.pass_finding(
        ctx.db, ctx.user_id, parse_id(data.result_id, "result")
    )
    return _result(item)
