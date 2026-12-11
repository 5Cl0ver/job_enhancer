"""APPLY actions (specs 045 and 048): Apply for me runs, marking a job
applied, and moving a job to a stage.

Nothing here submits an application. The final check stays the user's own
step in the app (``apply_driver.final_ok``), and the site's Submit is always
pressed by the user; an AI can start, move on, answer and stop a run, never
OK the final check. Marking a job applied needs the user's OK in the app
when an AI asks for it.
"""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException
from pydantic import Field

from app.models.apply import (
    APPLY_FILLING,
    APPLY_FINAL_CHECK,
    APPLY_MODE_PAGE,
    APPLY_NEEDS_YOU,
    APPLY_PREPARE,
    APPLY_REVIEW,
    APPLY_SUBMITTING,
    DRIVER_APP,
)
from app.models.stage_change import SOURCE_ASSISTANT
from app.services import apply_driver as driver
from app.services import apply_runs as runs
from app.services import apply_sheet as sheet_svc
from app.services import apply_tailor
from app.services import saved_jobs as sj_svc
from app.services import tracker as tracker_svc
from app.services.actions import confirmations
from app.services.actions.base import (
    VIA_AI,
    ActionIn,
    Ctx,
    action,
    get,
    guard,
    out,
    parse_id,
)
from app.services.actions.prepare import own_job

FINAL_CHECK_IS_YOURS = (
    "The final check is yours: open the app to look it over and OK it, then "
    "press the site's Submit yourself."
)

FILES_ARE_YOURS = (
    "A résumé was built for this job: OK the files in Job Enhancer, where you "
    "can read them."
)

# What is waiting, and on whom, in plain words.
NEXT = {
    APPLY_PREPARE: "OK the résumé and letter to start filling (a résumé built "
    "for this job, when it had none, is saved as the job's only at the OK).",
    APPLY_FILLING: "Job Catcher is filling the form. Keep the tab open.",
    APPLY_NEEDS_YOU: "Some boxes need your answers.",
    APPLY_REVIEW: "Look over this step, then say Looks good or what to fix.",
    APPLY_FINAL_CHECK: FINAL_CHECK_IS_YOURS,
    APPLY_SUBMITTING: "Press the site's Submit yourself when you're ready.",
}


def _files(files: dict | None) -> dict | None:
    """The run's files, with what was built for the job by its match only
    (049 C): the text is the user's to read in the app."""
    if not files or not files.get("built"):
        return files
    return {**files, "built": apply_tailor.for_view(files["built"])}


def status_of(view: dict) -> dict:
    """A run's view, short: what it is, what's waiting, and what's next."""
    status = view["status"]
    job = view.get("job") or {}
    return out(
        {
            "run_id": view["id"],
            "status": status,
            "driver": view.get("driver"),
            "mode": view.get("mode"),
            "job": {
                "job_id": job.get("job_id"),
                "title": job.get("title"),
                "company": job.get("company"),
            },
            "files": _files(view.get("files")),
            "needs": view.get("needs") or [],
            "step_to_look_over": view.get("paused_title"),
            "checklist": view.get("checklist"),
            "note": view.get("note"),
            "next": NEXT.get(status, "Nothing is waiting on you."),
        }
    )


async def _view(ctx: Ctx, run) -> dict:
    return status_of(await runs.view(ctx.db, run, full=False))


async def _app_run(ctx: Ctx, run_id: str | None):
    """The user's run by id, else their open run."""
    with guard():
        if run_id:
            run = await runs.get_run(ctx.db, ctx.user_id, parse_id(run_id, "run"))
        else:
            run = await runs.open_run(ctx.db, ctx.user_id)
    if run is None:
        raise HTTPException(status_code=404, detail="No application is going.")
    return run


# --------------------------------------------------------------------------- #
# Apply for me
# --------------------------------------------------------------------------- #
def _driven_by_app(run):
    if run.driver != DRIVER_APP:
        raise HTTPException(
            status_code=409, detail="This application is run by Claude, not the app."
        )
    return run


class StartIn(ActionIn):
    job_id: str = Field(min_length=1, max_length=40)
    mode: Literal["page", "keep"] = APPLY_MODE_PAGE


@action("start_apply_for_me", StartIn)
async def start_apply_for_me(ctx: Ctx, data: StartIn) -> dict:
    """Start Apply for me on a saved job: it waits for the files' OK. A job
    with no résumé of its own gets one built for it (and a letter, when the
    user has stories), shown with the match before/after; it becomes the
    job's only when the files are OK'd."""
    with guard():
        run = await driver.start(
            ctx.db, ctx.user, parse_id(data.job_id, "job"), mode=data.mode
        )
    return await _view(ctx, run)


class RunIn(ActionIn):
    run_id: str | None = Field(None, max_length=40)


@action("apply_status", RunIn)
async def apply_status(ctx: Ctx, data: RunIn) -> dict:
    """The run's status (the open run when no id is given)."""
    with guard():
        if data.run_id:
            run = await runs.get_run(ctx.db, ctx.user_id, parse_id(data.run_id, "run"))
        else:
            run = await runs.open_run(ctx.db, ctx.user_id)
    if run is None:
        return {"run_id": None, "status": None, "next": "No application is going."}
    return await _view(ctx, run)


class ContinueIn(RunIn):
    # At "prepare" only: other files than the ones proposed, or no letter.
    resume_id: str | None = Field(None, max_length=40)
    cover_letter_id: str | None = Field(None, max_length=40)
    no_letter: bool = False


@action("continue_apply", ContinueIn)
async def continue_apply(ctx: Ctx, data: ContinueIn) -> dict:
    """Move an Apply for me run on: OK the files at the start, or say Looks
    good on a step. Never the final check: that is the user's own."""
    run = _driven_by_app(await _app_run(ctx, data.run_id))
    if (
        ctx.via == VIA_AI
        and run.status == APPLY_PREPARE
        and ((run.drive or {}).get("files") or {}).get("built")
    ):
        # Files built for the job (049 C) are saved as the job's at this OK:
        # only the user, who can read them, OKs them.
        raise HTTPException(status_code=409, detail=FILES_ARE_YOURS)
    with guard():
        if run.status == APPLY_PREPARE:
            run = await driver.files_ok(
                ctx.db,
                ctx.user_id,
                run.id,
                resume_id=parse_id(data.resume_id, "résumé")
                if data.resume_id
                else None,
                cover_letter_id=parse_id(data.cover_letter_id, "letter")
                if data.cover_letter_id
                else None,
                no_letter=data.no_letter,
            )
        elif run.status == APPLY_REVIEW:
            run = await driver.step_ok(ctx.db, ctx.user_id, run.id)
        elif run.status in (APPLY_FINAL_CHECK, APPLY_SUBMITTING):
            raise HTTPException(status_code=409, detail=FINAL_CHECK_IS_YOURS)
        elif run.status == APPLY_NEEDS_YOU:
            raise HTTPException(
                status_code=409,
                detail="Some boxes need answers first (answer_needs_you).",
            )
        else:
            raise HTTPException(
                status_code=409, detail="Nothing is waiting to go on right now."
            )
    return await _view(ctx, run)


class Answer(ActionIn):
    question: str = Field(min_length=1, max_length=300)
    answer: str = Field(min_length=1, max_length=2000)
    step: str | None = Field(None, max_length=200)


class AnswersIn(RunIn):
    answers: list[Answer] = Field(min_length=1, max_length=40)


def ai_fixes(run, answers: list[Answer]) -> list[dict]:
    """An AI's answers as fixes: only for the boxes the run is waiting on the
    user for (its open Needs you), never a personal question (self-ID, text
    consent: only the user answers those), and never saved for next time."""
    needs = {
        sheet_svc.norm(n.get("q")): n
        for n in (run.help or {}).get("items") or []
        if run.status == APPLY_NEEDS_YOU and isinstance(n, dict)
    }
    fixes = []
    for a in answers:
        if driver.sensitive_kind(a.question):
            raise HTTPException(
                status_code=403,
                detail=f'Only the user answers "{a.question}", in the app.',
            )
        need = needs.get(sheet_svc.norm(a.question))
        if need is None:
            raise HTTPException(
                status_code=409,
                detail=f'"{a.question}" isn\'t waiting for an answer. '
                "Answer only the boxes listed in needs.",
            )
        fixes.append(
            {
                "q": need.get("q"),
                "step": need.get("step"),
                "k": need.get("k") or 1,
                "to": a.answer,
                "keep": False,
                "by": "ai",
            }
        )
    return fixes


@action("answer_needs_you", AnswersIn)
async def answer_needs_you(ctx: Ctx, data: AnswersIn) -> dict:
    """Put the user's answers in the boxes that need them (the user in the app
    may also fix the step being looked over); Job Catcher fills them in."""
    run = _driven_by_app(await _app_run(ctx, data.run_id))
    if ctx.via == VIA_AI:
        fixes = ai_fixes(run, data.answers)
    else:
        fixes = [
            {"q": a.question, "to": a.answer, **({"step": a.step} if a.step else {})}
            for a in data.answers
        ]
    with guard():
        run = await driver.step_fixes(ctx.db, ctx.user_id, run.id, fixes)
    return await _view(ctx, run)


@action("stop_apply", RunIn)
async def stop_apply(ctx: Ctx, data: RunIn) -> dict:
    run = await _app_run(ctx, data.run_id)
    with guard():
        run = await runs.stop_run(ctx.db, ctx.user_id, run.id)
    return await _view(ctx, run)


# --------------------------------------------------------------------------- #
# The job's stage
# --------------------------------------------------------------------------- #
class JobIn(ActionIn):
    job_id: str = Field(min_length=1, max_length=40)


async def _mark_applied_summary(ctx: Ctx, data: JobIn) -> str:
    _, listing = await own_job(ctx.db, ctx.user_id, parse_id(data.job_id, "job"))
    what = " at ".join(x for x in (listing.title, listing.company) if x) or "this job"
    return f"Mark {what} as applied"


@action("mark_applied", JobIn, needs_confirm=True, summary=_mark_applied_summary)
async def mark_applied(ctx: Ctx, data: JobIn) -> dict:
    """The job moves to Applied (the date is kept if it was set already)."""
    job_id = parse_id(data.job_id, "job")
    await own_job(ctx.db, ctx.user_id, job_id)
    await sj_svc.mark_applied(
        ctx.db, ctx.user_id, "", "", job_id, source=SOURCE_ASSISTANT
    )
    sj = await sj_svc.get_saved_job(ctx.db, job_id, ctx.user_id, with_description=False)
    return out({"job_id": sj.id, "applied_at": sj.applied_at})


class StatusIn(JobIn):
    stage: str = Field(min_length=1, max_length=60)


@action("set_status", StatusIn)
async def set_status(ctx: Ctx, data: StatusIn) -> dict:
    """Move a job to one of the user's stages, by name."""
    stages = await tracker_svc.list_stages(ctx.db, ctx.user_id)
    match = next((s for s in stages if s.name.lower() == data.stage.lower()), None)
    if match is None:
        names = ", ".join(s.name for s in stages)
        raise HTTPException(
            status_code=404,
            detail=f"No stage named '{data.stage}'. Your stages: {names}",
        )
    if ctx.via == VIA_AI and match.name.lower() == "applied":
        # Applied is the user's word to give: an AI's ask waits for their OK
        # in the app, exactly as mark_applied does.
        job = JobIn(job_id=data.job_id)
        return await confirmations.ask(ctx, get("mark_applied"), job)
    sj = await tracker_svc.move_job_to_stage(
        ctx.db,
        parse_id(data.job_id, "job"),
        match.id,
        ctx.user_id,
        source=SOURCE_ASSISTANT,
    )
    return out({"job_id": sj.id, "stage": match.name, "applied_at": sj.applied_at})
