"""Job Bots endpoints (spec 046, contracts/bot-api.md): bots, their runs, the
jobs they filtered out, site health, followed companies, and the work orders
Job Catcher polls (pass or session auth)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.bots import BOARDS, SOURCE_ORDER
from app.models.user import User
from app.schemas.bots import (
    BotCreate,
    BotOut,
    BotPlace,
    BotRunOut,
    BotSetupOut,
    BotUpdate,
    CompanyFeedOut,
    CompanyIn,
    DoneIn,
    DropPage,
    OfferOut,
    PostingIn,
    ProblemIn,
    RowsIn,
    RowsOut,
    RuleIn,
    SetupResume,
    SiteHealthOut,
    TitleSuggestionOut,
    WorkOrderOut,
)
from app.services import about_me, scout_tracks
from app.services.bots import engine, health, service, work
from app.services.bots import feeds as feeds_svc
from app.services.bots import titles as bot_titles
from app.services.bots.sources import FEEDS, LABELS
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)
# Sites a user can clear a check on or see: the boards and every server source.
SITES = set(BOARDS) | set(FEEDS) | set(LABELS)


@router.get("", response_model=list[BotOut])
async def list_bots(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[BotOut]:
    return await service.bots_out(db, user.id, await service.list_bots(db, user.id))


@router.get("/title-suggestions", response_model=BotSetupOut)
async def title_suggestions(
    resume_type_id: uuid.UUID | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotSetupOut:
    """Titles you'd be good at, from your résumé's past titles (no AI), and
    the place, currency and résumé bot setup starts from (049 B)."""
    track = (
        await scout_tracks.get_track(db, resume_type_id, user.id)
        if resume_type_id
        else None
    )
    about = await about_me.about_me(db, user.id, track)
    resume = None
    if about.resume_id is not None:
        resume = SetupResume(
            id=about.resume_id,
            filename=about.resume_name or "",
            master=about.resume_is_master,
        )
    ideas = bot_titles.suggest(about)
    return BotSetupOut(
        titles=[
            TitleSuggestionOut(title=s.title, why=s.why, occupation=s.occupation)
            for s in ideas
        ],
        place=BotPlace(
            text=about.place.text[:120] or None,
            city=(about.place.city or "")[:80] or None,
            region=(about.place.region or "")[:80] or None,
            country=about.place.country,
        ),
        currency=about.currency,
        resume=resume,
        years=about.years_total,
        reason=bot_titles.why_none(about, ideas),
    )


@router.post("", response_model=BotOut, status_code=201)
@_limiter.limit("20/minute")
async def create_bot(
    request: Request,
    data: BotCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotOut:
    bot = await service.create_bot(db, user.id, data)
    await db.commit()
    return (await service.bots_out(db, user.id, [bot]))[0]


@router.patch("/{bot_id}", response_model=BotOut)
async def update_bot(
    bot_id: uuid.UUID,
    data: BotUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotOut:
    bot = await service.update_bot(db, user.id, bot_id, data)
    await db.commit()
    return (await service.bots_out(db, user.id, [bot]))[0]


@router.delete("/{bot_id}", status_code=204)
async def delete_bot(
    bot_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await service.delete_bot(db, user.id, bot_id)
    await db.commit()


@router.post("/{bot_id}/rules", response_model=BotOut)
@_limiter.limit("60/minute")
async def change_rule(
    request: Request,
    bot_id: uuid.UUID,
    data: RuleIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotOut:
    """One tap from the Filtered-out bin or a skip offer (046 E)."""
    bot = await service.change_rule(db, user.id, bot_id, data)
    await db.commit()
    return (await service.bots_out(db, user.id, [bot]))[0]


@router.get("/{bot_id}/offers", response_model=list[OfferOut])
async def rule_offers(
    bot_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OfferOut]:
    """Rules worth offering after repeated skips (no AI; made only on yes)."""
    return [
        OfferOut(key=o.key, kind=o.kind, value=o.value, count=o.count, text=o.text)
        for o in await service.offers(db, user.id, bot_id)
    ]


@router.post("/{bot_id}/runs", response_model=BotRunOut, status_code=201)
@_limiter.limit("10/minute")
async def start_run(
    request: Request,
    bot_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotRunOut:
    run = await service.start(db, user.id, bot_id)
    await db.commit()
    engine.launch(run.id)
    return await service.run_view(db, user.id, run.id)


@router.post("/runs/{run_id}/stop", response_model=BotRunOut)
@_limiter.limit("20/minute")
async def stop_run(
    request: Request,
    run_id: uuid.UUID,
    # Job Catcher's Stop on the bot's card (046 C) too.
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> BotRunOut:
    await service.stop(db, user.id, run_id)
    await db.commit()
    return await service.run_view(db, user.id, run_id)


@router.get("/runs/{run_id}", response_model=BotRunOut)
async def get_run(
    run_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> BotRunOut:
    return await service.run_view(db, user.id, run_id)


@router.get("/runs/{run_id}/drops", response_model=DropPage)
async def run_drops(
    run_id: uuid.UUID,
    reason: str | None = Query(None, max_length=20),
    offset: int = Query(0, ge=0),
    limit: int = Query(service.DROPS_PAGE, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return await service.drops(
        db, user.id, run_id, reason=reason, offset=offset, limit=limit
    )


@router.get("/health", response_model=list[SiteHealthOut])
async def site_health(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list:
    return [
        SiteHealthOut(
            site=h.site,
            status=h.status,
            last_ok_at=h.last_ok_at,
            last_problem_at=h.last_problem_at,
            problem=h.problem,
            failures_in_row=h.failures_in_row,
            waiting_since=h.waiting_since,
        )
        for h in await health.shown_sites(db, user.id)
    ]


@router.post("/health/{site}/continue", response_model=SiteHealthOut)
@_limiter.limit("20/minute")
async def continue_site(
    request: Request,
    site: str,
    # Job Catcher's Continue after a site check (046 C) too.
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> SiteHealthOut:
    if site not in SITES:
        raise HTTPException(status_code=404, detail="Unknown site")
    h = await service.continue_site(db, user.id, site)
    await db.commit()
    return SiteHealthOut(
        site=h.site,
        status=h.status,
        last_ok_at=h.last_ok_at,
        last_problem_at=h.last_problem_at,
        problem=h.problem,
        failures_in_row=h.failures_in_row,
        waiting_since=h.waiting_since,
    )


@router.get("/companies", response_model=list[CompanyFeedOut])
async def list_companies(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list:
    return await feeds_svc.list_feeds(db, user.id)


@router.post("/companies", response_model=CompanyFeedOut, status_code=201)
@_limiter.limit("30/minute")
async def add_company(
    request: Request,
    data: CompanyIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if data.url:
        feed = await feeds_svc.add_link(db, user.id, data.url, data.company)
    elif data.ats and data.board:
        feed, _ = await feeds_svc.add(
            db, user.id, company=data.company, ats=data.ats, board=data.board.strip()
        )
    else:
        raise HTTPException(status_code=422, detail="Send a link to the company's jobs")
    await db.commit()
    return feed


@router.delete("/companies/{feed_id}", status_code=204)
async def remove_company(
    feed_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await feeds_svc.remove(db, user.id, feed_id)
    await db.commit()


@router.get("/sources")
async def sources() -> dict:
    """The sources in the order a run uses them, and the credit each asks for."""
    from app.services.bots.sources import ATTRIBUTION

    return {"order": list(SOURCE_ORDER), "labels": LABELS, "attribution": ATTRIBUTION}


# --------------------------------------------------------------------------- #
# Work orders (Job Catcher, 046 C)
# --------------------------------------------------------------------------- #
# A work order's id is a UUID: 36 characters with its dashes. (0.55.0 cut it to
# 32, so every report was refused and the same search was handed out again.)
ORDER_ID_MAX = 36


@router.get("/work", response_model=WorkOrderOut)
@_limiter.limit("120/minute")
async def next_work(
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> WorkOrderOut:
    order = await work.next_order(db, user.id)
    status = await work.catcher_status(db, user.id)
    await db.commit()
    return WorkOrderOut(order=order, **status)


@router.get("/work/{order_id}")
@_limiter.limit("120/minute")
async def work_state(
    request: Request,
    order_id: str,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Is this search (and its run) still going? Job Catcher asks while it
    works, so a Stop pressed in the app closes its tab at once (0.55.1); the
    question keeps a live search from being handed out again."""
    out = await work.still_going(db, user.id, order_id[:ORDER_ID_MAX])
    await db.commit()
    return out


@router.post("/work/{order_id}/rows", response_model=RowsOut)
@_limiter.limit("120/minute")
async def work_rows(
    request: Request,
    order_id: str,
    data: RowsIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    out = await work.rows(db, user.id, order_id[:ORDER_ID_MAX], data)
    await db.commit()
    return out


@router.post("/work/{order_id}/posting")
@_limiter.limit("120/minute")
async def work_posting(
    request: Request,
    order_id: str,
    data: PostingIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    out = await work.posting(db, user.id, order_id[:ORDER_ID_MAX], data)
    await db.commit()
    return out


@router.post("/work/{order_id}/problem")
@_limiter.limit("30/minute")
async def work_problem(
    request: Request,
    order_id: str,
    data: ProblemIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    out = await work.problem(db, user.id, order_id[:ORDER_ID_MAX], data)
    await db.commit()
    return out


@router.post("/work/{order_id}/done")
@_limiter.limit("60/minute")
async def work_done(
    request: Request,
    order_id: str,
    data: DoneIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    out = await work.done(db, user.id, order_id[:ORDER_ID_MAX], data)
    await db.commit()
    return out
