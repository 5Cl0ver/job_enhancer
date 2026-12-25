"""Apply with Claude routes (spec 022), and Apply for me's (spec 045).

- The app: start a run on a saved job, watch it, answer Claude's questions,
  say keep going, decide at the review, stop. Owner only.
- Apply for me (no AI): start a run the app drives, OK the files, OK or fix
  each step, OK the final check (services/apply_driver). Stop and the run
  view are the same routes as above.
- Job Catcher (its pass allowed): what's open and what to do, claim a request,
  send photos and results, and report a Submit press.
- Things told to Claude: list, edit, delete (Settings › Résumés).

Photos are only ever served to their owner, by id, with no caching.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.apply import ProfileFact
from app.models.user import User
from app.profile import legacy, switch
from app.schemas.apply import (
    AnswersIn,
    ApplyStart,
    AppStart,
    DecisionIn,
    ExtensionEvent,
    FactIn,
    FactOut,
    FilesOkIn,
    FillResultsIn,
    FinalOkIn,
    FixAddIn,
    FixEditIn,
    HelpDoneIn,
    LiveIn,
    MessageIn,
    ModeIn,
    RequestResult,
    ResumeDecisionIn,
    StepFixesIn,
    StepReportIn,
)
from app.services import apply_driver as driver
from app.services import apply_runs as svc
from app.services import master_profile
from app.services.secret_answers import never_keep
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
facts_router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


async def _run(db: AsyncSession, user: User, run_id: uuid.UUID, *, lock: bool = False):
    try:
        return await svc.get_run(db, user.id, run_id, lock=lock)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Application not found") from exc


def _bad(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


# --------------------------------------------------------------------------- #
# The app
# --------------------------------------------------------------------------- #


@router.post("/runs", status_code=201)
async def start_run(
    data: ApplyStart,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        run = await svc.create_run(
            db, user, data.saved_job_id, data.resume_id, mode=data.mode
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except svc.RunBusy as busy:
        await db.commit()  # keep any runs just expired
        return JSONResponse(
            status_code=409,
            content={
                "detail": "Another application is already going.",
                "open_run_id": str(busy.run_id),
                # Which job (spec 036), so the app can say it and offer to
                # stop it and start this one.
                "open_title": busy.job.get("title") or "",
                "open_company": busy.job.get("company") or "",
            },
        )
    await db.commit()
    return await svc.view(db, run)


@router.get("/runs/open")
async def open_run(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    run = await svc.open_run(db, user.id)
    await db.commit()
    return await svc.view(db, run, full=False) if run else None


@router.get("/runs")
async def runs_for_job(
    saved_job_id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    runs = await svc.runs_for_job(db, user.id, saved_job_id)
    await db.commit()
    return [await svc.view(db, r, full=False) for r in runs]


@router.get("/runs/{run_id}")
async def get_run(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    run = await _run(db, user, run_id)
    return await svc.view(db, run)


@router.post("/runs/{run_id}/answers")
async def answer(
    run_id: uuid.UUID,
    data: AnswersIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    run = await _run(db, user, run_id, lock=True)
    if run.status != svc.APPLY_QUESTIONS:
        raise HTTPException(
            status_code=400, detail="Claude isn't asking questions now."
        )
    await svc.record_answers(
        db, run, [a.model_dump() for a in data.answers], done=data.done, source="app"
    )
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/help-done")
async def help_done(
    run_id: uuid.UUID,
    data: HelpDoneIn | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Keep going, with the user's answer when Claude asked (spec 023)."""
    await _run(db, user, run_id)
    try:
        run = await svc.help_done(db, user.id, run_id, data.reply if data else None)
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/decision")
async def decision(
    run_id: uuid.UUID,
    data: DecisionIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    run = await _run(db, user, run_id, lock=True)
    try:
        await svc.decide(
            db,
            run,
            data.decision,
            data.note,
            by="app",
            fixes=[f.model_dump() for f in data.fixes or []],
        )
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/resume-decision")
async def resume_decision(
    run_id: uuid.UUID,
    data: ResumeDecisionIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Use the résumé Claude wrote, or ask for a change (spec 025)."""
    run = await _run(db, user, run_id, lock=True)
    try:
        await svc.resume_decide(
            db, run, data.decision, data.note, by="app", letter=data.cover_letter
        )
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/sent")
async def sent(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _run(db, user, run_id)
    try:
        run = await svc.mark_sent(
            db, user.id, run_id, "You said you sent it. It's in Applied."
        )
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/messages")
async def message(
    run_id: uuid.UUID,
    data: MessageIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Write to Claude: it gets it on its next connector call (spec 023)."""
    await _run(db, user, run_id)
    try:
        run = await svc.post_message(db, user.id, run_id, data.text)
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


async def _changed(db: AsyncSession, call):
    """Run one change to a run's fixes or mode; 400 / 404 in plain words."""
    try:
        run = await call()
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/fixes")
async def add_fix(
    run_id: uuid.UUID,
    data: FixAddIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Change a box on any step, or ask Claude about it. It waits on the run
    until a checkpoint (spec 033), never interrupting Claude."""
    await _run(db, user, run_id)
    return await _changed(
        db, lambda: svc.add_fix(db, user.id, run_id, data.model_dump())
    )


@router.patch("/runs/{run_id}/fixes/{fix_id}")
async def edit_fix(
    run_id: uuid.UUID,
    fix_id: str,
    data: FixEditIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _run(db, user, run_id)
    return await _changed(
        db, lambda: svc.edit_fix(db, user.id, run_id, fix_id, data.model_dump())
    )


@router.delete("/runs/{run_id}/fixes/{fix_id}")
async def remove_fix(
    run_id: uuid.UUID,
    fix_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _run(db, user, run_id)
    return await _changed(db, lambda: svc.remove_fix(db, user.id, run_id, fix_id))


@router.post("/runs/{run_id}/fixes/{fix_id}/did-it")
async def did_it_myself(
    run_id: uuid.UUID,
    fix_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """I did it myself (spec 038): a fix Claude couldn't or wouldn't make is
    done, and Claude is told to carry on."""
    await _run(db, user, run_id)
    return await _changed(db, lambda: svc.did_it_myself(db, user.id, run_id, fix_id))


@router.post("/runs/{run_id}/fixes/send")
async def send_fixes(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Send now: every waiting fix goes to Claude at once (at the review, as
    the review's fixes)."""
    await _run(db, user, run_id)
    return await _changed(db, lambda: svc.send_fixes(db, user.id, run_id))


@router.post("/runs/{run_id}/continue")
async def continue_step(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Page by page: the owner looked the step over. Its fixes go to Claude,
    and Claude carries on."""
    await _run(db, user, run_id)
    return await _changed(db, lambda: svc.continue_step(db, user.id, run_id))


@router.patch("/runs/{run_id}/mode")
async def set_mode(
    run_id: uuid.UUID,
    data: ModeIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Page by page or Keep going, any time (spec 033)."""
    await _run(db, user, run_id)
    return await _changed(db, lambda: svc.set_mode(db, user.id, run_id, data.mode))


@router.post("/runs/{run_id}/peek", status_code=202)
async def peek(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """A photo of the application's screen as it is now (spec 023)."""
    await _run(db, user, run_id)
    try:
        req = await svc.peek(db, user.id, run_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    await db.commit()
    return {"request_id": str(req.id)}


@router.post("/runs/{run_id}/not-sent")
async def not_sent(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """ "It wasn't sent": back to the review."""
    await _run(db, user, run_id)
    try:
        run = await svc.not_sent(db, user.id, run_id)
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/stop")
async def stop(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _run(db, user, run_id)
    run = await svc.stop_run(db, user.id, run_id)
    await db.commit()
    return await svc.view(db, run)


# --------------------------------------------------------------------------- #
# Apply for me (spec 045): the app drives the run, no AI
# --------------------------------------------------------------------------- #


def _busy(busy: svc.RunBusy) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={
            "detail": "Another application is already going.",
            "open_run_id": str(busy.run_id),
            "open_title": busy.job.get("title") or "",
            "open_company": busy.job.get("company") or "",
        },
    )


async def _driven(db: AsyncSession, call):
    """Run one step of an app run; 400 / 404 / 409 in plain words."""
    try:
        run = await call()
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except svc.NotFilling as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/app", status_code=201)
@_limiter.limit("10/minute")
async def start_app_run(
    request: Request,
    data: AppStart,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Apply for me: start a run the app drives. It waits at "prepare" for
    the user's OK on the files."""
    try:
        run = await driver.start(db, user, data.saved_job_id, mode=data.mode)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except svc.RunBusy as busy:
        await db.commit()  # keep any runs just expired
        return _busy(busy)
    await db.commit()
    return await svc.view(db, run)


@router.post("/runs/{run_id}/files-ok")
async def files_ok(
    run_id: uuid.UUID,
    data: FilesOkIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """The files are OK (or the user picked others, or No letter): filling
    starts."""
    await _run(db, user, run_id)
    return await _driven(
        db,
        lambda: driver.files_ok(
            db,
            user.id,
            run_id,
            resume_id=data.resume_id,
            cover_letter_id=data.cover_letter_id,
            no_letter=data.no_letter,
        ),
    )


@router.post("/runs/{run_id}/step-ok")
async def step_ok(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Looks good: Job Catcher goes on to the next step."""
    await _run(db, user, run_id)
    return await _driven(db, lambda: driver.step_ok(db, user.id, run_id))


@router.post("/runs/{run_id}/step-fixes")
async def step_fixes(
    run_id: uuid.UUID,
    data: StepFixesIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Fix this, or the answers to Needs you: Job Catcher puts them in."""
    await _run(db, user, run_id)
    fixes = [f.model_dump() for f in data.fixes]
    return await _driven(db, lambda: driver.step_fixes(db, user.id, run_id, fixes))


@router.post("/runs/{run_id}/final-ok")
async def final_ok(
    run_id: uuid.UUID,
    data: FinalOkIn | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """The final check is OK: the Submit lock lifts, and the user presses the
    site's Submit."""
    await _run(db, user, run_id)
    accept = list(data.accept_open) if data else []
    return await _driven(
        db, lambda: driver.final_ok(db, user.id, run_id, accept_open=accept)
    )


@router.get("/photos/{photo_id}")
async def photo(
    photo_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    try:
        data = await svc.photo_bytes(db, user.id, photo_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Photo not found") from exc
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


# --------------------------------------------------------------------------- #
# Job Catcher
# --------------------------------------------------------------------------- #


@router.get("/active")
async def active(
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    out = await svc.extension_state(db, user.id)
    await db.commit()
    return out


@router.post("/requests/{request_id}/claim")
async def claim(
    request_id: uuid.UUID,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    try:
        req = await svc.claim(db, user.id, request_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Request not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    await db.commit()
    return {"id": str(req.id), "kind": req.kind, "url": req.url, "page_n": req.page_n}


@router.post("/requests/{request_id}/photo", status_code=201)
async def add_photo(
    request_id: uuid.UUID,
    request: Request,
    part: int = Query(..., ge=0, lt=svc.MAX_PARTS),
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    if request.headers.get("content-type", "").split(";")[0].strip() != "image/jpeg":
        raise HTTPException(status_code=415, detail="Send the photo as image/jpeg.")
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > svc.MAX_PHOTO_BYTES:
            raise HTTPException(status_code=413, detail="A photo must be under 400 KB.")
    try:
        photo = await svc.add_photo(db, user.id, request_id, part, body)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Request not found") from exc
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return {"id": str(photo.id), "part": photo.part}


@router.post("/requests/{request_id}/result")
async def request_result(
    request_id: uuid.UUID,
    data: RequestResult,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    try:
        req = await svc.finish_request(db, user.id, request_id, data.model_dump())
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Request not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    await db.commit()
    return {"id": str(req.id), "status": req.status}


@router.post("/runs/{run_id}/live", status_code=204)
async def live(
    run_id: uuid.UUID,
    data: LiveIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    """Job Catcher: every box on the page being filled and what's in it, for
    the app's live view (spec 026). 409 once the run isn't filling."""
    await _run(db, user, run_id)
    try:
        await svc.save_live(db, user.id, run_id, data.model_dump())
    except svc.NotFilling as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return Response(status_code=204)


@router.post("/runs/{run_id}/step-report")
async def step_report(
    run_id: uuid.UUID,
    data: StepReportIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    """Job Catcher filled the step on screen of an app run (spec 045): the app
    says what's next (Needs you, the step's review, the final check, or go
    on). 409 once the run isn't being filled."""
    await _run(db, user, run_id)
    try:
        run = await driver.step_report(db, user.id, run_id, data.model_dump())
    except svc.NotFilling as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return {"status": run.status, "drive": driver.for_job_catcher(run)}


@router.post("/runs/{run_id}/fill-results")
async def fill_results(
    run_id: uuid.UUID,
    data: FillResultsIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    """Job Catcher on an app run (0.55.1): which of the user's fixes went in,
    which couldn't (they come back in Needs you, with why), and whether
    filling waits for the application's tab to show."""
    await _run(db, user, run_id)
    try:
        run = await driver.fill_results(db, user.id, run_id, data.model_dump())
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return {"status": run.status, "drive": driver.for_job_catcher(run)}


@router.post("/runs/{run_id}/event")
async def extension_event(
    run_id: uuid.UUID,
    data: ExtensionEvent,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
):
    await _run(db, user, run_id)
    try:
        run = await svc.extension_event(
            db,
            user.id,
            run_id,
            data.kind,
            data.url,
            data.words,
            data.reason,
            data.grouped,
        )
    except ValueError as exc:
        raise _bad(exc) from exc
    await db.commit()
    return {"status": run.status}


# --------------------------------------------------------------------------- #
# Things told to Claude
# --------------------------------------------------------------------------- #


async def _fact(db: AsyncSession, user: User, fact_id: uuid.UUID) -> ProfileFact:
    fact = await db.scalar(
        select(ProfileFact).where(
            ProfileFact.id == fact_id, ProfileFact.user_id == user.id
        )
    )
    if fact is None:
        raise HTTPException(status_code=404, detail="Not found")
    return fact


@facts_router.get("", response_model=list[FactOut])
async def list_facts(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[FactOut]:
    if await switch.uses_store(db, user):  # spec 083, R3
        rows = sorted(
            await legacy.fact_rows(db, user.id), key=lambda f: f["created_at"]
        )
        return [FactOut.model_validate(f) for f in rows]
    return [
        FactOut.model_validate(f)
        for f in await master_profile.facts(db, user.id, limit=None)
    ]


@facts_router.patch("/{fact_id}", response_model=FactOut)
async def edit_fact(
    fact_id: uuid.UUID,
    data: FactIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> FactOut:
    # Specs 092, 093: never kept, by the answer's shape or under a question
    # that asks for a secret (the fact's own question says what was asked).
    if await switch.uses_store(db, user):
        asked = (await legacy.fact_question(db, user.id, fact_id) or {}).get("question")
    else:
        asked = (await _fact(db, user, fact_id)).question
    if never_keep(data.answer, asked):
        raise HTTPException(
            status_code=422,
            detail="That looks like a Social Security number. It is never kept.",
        )
    if await switch.uses_store(db, user):  # spec 083, W12
        if await legacy.edit_fact(db, user.id, fact_id, data.answer.strip()) is None:
            raise HTTPException(status_code=404, detail="Not found")
        await db.commit()
        row = await legacy.fact_question(db, user.id, fact_id)
        return FactOut(
            id=fact_id,
            question=row["question"],
            answer=row["answer"],
            saved_job_id=row["saved_job_id"],
        )
    fact = await _fact(db, user, fact_id)
    fact.answer = data.answer.strip()
    fact.updated_at = svc._now()
    await db.commit()
    return FactOut.model_validate(fact)


@facts_router.delete("/{fact_id}", status_code=204)
async def delete_fact(
    fact_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    if await switch.uses_store(db, user):  # spec 083, W12
        if not await legacy.take_back_fact(db, user.id, fact_id):
            raise HTTPException(status_code=404, detail="Not found")
        await db.commit()
        return
    await db.delete(await _fact(db, user, fact_id))
    await db.commit()
