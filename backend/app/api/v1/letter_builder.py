"""Cover letters from the user's own stories (spec 047 C), owner only. No AI.

/letter-blocks: the user's pieces (hooks, stories, closes), edited in
Settings › Cover letters ("My stories"). Skills are found in a piece's text
automatically and can be changed.

POST /saved-jobs/{id}/letter/build: the letter for this job from the pieces
(best hook and story for the posting, a greeting with the company, the
user's close and name), with every piece to swap in and friendly warnings.
POST …/letter/build/approve: builds it the same way on the server (the
client never sends the letter's words) and makes it the job's cover letter
(``model_used="builder"``). Approving again changes that letter in place.
"""

import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.letter_block import (
    LetterApproved,
    LetterBlockIn,
    LetterBlockOut,
    LetterBlockPatch,
    LetterChoices,
    LetterOption,
    LetterPreview,
    LetterWarning,
)
from app.services import cover_letters
from app.services import letter_builder as svc
from app.utils.rate_limit import rate_limit_key

logger = logging.getLogger(__name__)
_limiter = Limiter(key_func=rate_limit_key)

blocks_router = APIRouter()
router = APIRouter()


# --------------------------------------------------------------------------- #
# The pieces
# --------------------------------------------------------------------------- #
async def _list(db: AsyncSession, user: User) -> list[LetterBlockOut]:
    return [
        LetterBlockOut.model_validate(b) for b in await svc.list_blocks(db, user.id)
    ]


@blocks_router.get("", response_model=list[LetterBlockOut])
async def list_pieces(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LetterBlockOut]:
    """Your hooks, stories and closes, in your order."""
    return await _list(db, user)


@blocks_router.post("", response_model=list[LetterBlockOut], status_code=201)
@_limiter.limit("60/minute")
async def add_piece(
    request: Request,
    data: LetterBlockIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LetterBlockOut]:
    try:
        await svc.add(
            db,
            user.id,
            kind=data.kind,
            text=data.text,
            title=data.title,
            tags=data.tags,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    return await _list(db, user)


@blocks_router.patch("/{piece_id}", response_model=list[LetterBlockOut])
@_limiter.limit("60/minute")
async def update_piece(
    request: Request,
    piece_id: uuid.UUID,
    data: LetterBlockPatch,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[LetterBlockOut]:
    blocks = await svc.list_blocks(db, user.id)
    block = next((b for b in blocks if b.id == piece_id), None)
    if block is None:
        raise HTTPException(status_code=404, detail="That piece isn't yours.")
    # Every change is checked before any is made: all or nothing.
    try:
        text = svc.check_text(data.text) if data.text is not None else None
        title = svc.check_title(data.title) if data.title is not None else None
        tags = svc.check_tags(data.tags) if data.tags is not None else None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if text is not None and text != block.text:
        block.text = text
        if tags is None:
            tags = svc.tags_for(text)
    if title is not None:
        block.title = title
    if tags is not None:
        block.tags = tags
    if data.move is not None:
        svc.move(blocks, block, data.move)
    await db.commit()
    return await _list(db, user)


@blocks_router.delete("/{piece_id}", status_code=204)
@_limiter.limit("60/minute")
async def remove_piece(
    request: Request,
    piece_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    block = await svc.own_block(db, user.id, piece_id)
    if block is None:
        raise HTTPException(status_code=404, detail="That piece isn't yours.")
    await db.delete(block)
    await db.commit()
    return Response(status_code=204)


# --------------------------------------------------------------------------- #
# The letter for one job
# --------------------------------------------------------------------------- #
async def _build(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID, data: LetterChoices
) -> tuple[SavedJob, JobListing, svc.Letter]:
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user.id)
    )
    listing = await db.get(JobListing, sj.job_listing_id) if sj else None
    if sj is None or listing is None:
        raise HTTPException(status_code=404, detail="That job isn't yours.")
    try:
        hello = svc.check_hello(data.hello_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    letter = svc.build(
        await svc.list_blocks(db, user.id),
        listing.description or "",
        company=listing.company or "",
        title=listing.title or "",
        signer=await cover_letters.signer_name(db, user.id),
        hello_name=hello,
        chosen={"hook": data.hook, "story": data.story, "close": data.close},
    )
    return sj, listing, letter


@router.post("/{saved_job_id}/letter/build", response_model=LetterPreview)
@_limiter.limit("60/minute")
async def build_preview(
    request: Request,
    saved_job_id: uuid.UUID,
    data: LetterChoices | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LetterPreview:
    """The letter for this job from your own pieces, as it would be saved."""
    _, listing, letter = await _build(db, user, saved_job_id, data or LetterChoices())
    return LetterPreview(
        text=letter.text,
        words=letter.words,
        greeting=letter.greeting,
        signature=letter.signature,
        parts=letter.parts,
        options={
            kind: [
                LetterOption(
                    id=o.id, title=o.title, text=o.text, tags=o.tags, shows=o.shows
                )
                for o in opts
            ]
            for kind, opts in letter.options.items()
        },
        warnings=[LetterWarning(code=c, text=t) for c, t in letter.warnings],
        company=listing.company or "",
        job_title=listing.title or "",
    )


@router.post("/{saved_job_id}/letter/build/approve", response_model=LetterApproved)
@_limiter.limit("10/minute")
async def approve(
    request: Request,
    saved_job_id: uuid.UUID,
    data: LetterChoices | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LetterApproved:
    """Make the built letter (with your choices) this job's cover letter."""
    sj, _, letter = await _build(db, user, saved_job_id, data or LetterChoices())
    if letter.empty:
        raise HTTPException(
            status_code=422,
            detail="Add a hook or a story first (Settings › Cover letters).",
        )
    try:
        doc = await cover_letters.write_for_job(
            db, user.id, sj.id, letter.text, model=cover_letters.BUILDER_MODEL
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    await db.commit()
    logger.info(
        "letter builder: approved for a job (%d words, %d warnings)",
        letter.words,
        len(letter.warnings),
    )
    return LetterApproved(id=doc.id, words=letter.words)
