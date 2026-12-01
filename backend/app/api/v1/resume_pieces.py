"""Résumé pieces endpoints (spec 047 A): the master résumé as pieces, owner only.

GET reads the master into pieces the first time; POST /import reads it again
(edits and tags kept); PATCH changes one piece. Locked pieces (facts) never
take new text.
"""

import logging
import uuid
from dataclasses import asdict

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user
from app.models.resume import Resume
from app.models.user import User
from app.schemas.resume_block import (
    ImportCounts,
    MasterRef,
    ResumePieceOut,
    ResumePiecePatch,
    ResumePiecesOut,
)
from app.services import master_profile, resume_choice
from app.services import resume_blocks as svc
from app.services.bots import rescore

logger = logging.getLogger(__name__)

router = APIRouter()


def _out(master: Resume | None, blocks: list) -> ResumePiecesOut:
    stale = master is not None and any(
        b.source_resume_id != master.id for b in blocks if b.in_master
    )
    return ResumePiecesOut(
        master=MasterRef(id=master.id, filename=master.filename) if master else None,
        stale=stale,
        pieces=[ResumePieceOut.model_validate(b) for b in svc.ordered(blocks)],
    )


@router.get("", response_model=ResumePiecesOut)
async def list_pieces(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumePiecesOut:
    """The pieces in résumé order. None yet and a master to read, or a new
    master since they were read (spec 050 B): read it now, edits kept. A new
    master still being read after its upload is left to ``follow_master``;
    a reading that fails shows the old pieces, marked stale."""
    uid = user.id  # a rollback below expires the user
    master = await master_profile.master_resume(db, uid)
    blocks = await svc.list_blocks(db, uid)
    if master is None:
        return _out(master, blocks)
    first = not blocks
    if first or (
        _out(master, blocks).stale and not resume_choice.still_reading(master)
    ):
        try:
            await svc.import_master(db, uid, master)
            await db.commit()
        except svc.NoMaster:
            return _out(master, blocks)
        except Exception as exc:  # noqa: BLE001 — the old pieces, never a 500
            await db.rollback()
            logger.warning(
                "reading the main résumé into pieces failed user=%s (%s)",
                uid,
                type(exc).__name__,
            )
            master = await master_profile.master_resume(db, uid)
            return _out(master, await svc.list_blocks(db, uid))
        blocks = await svc.list_blocks(db, uid)
    return _out(master, blocks)


@router.post("/import", response_model=ResumePiecesOut)
async def import_pieces(
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumePiecesOut:
    """Read the master again: new lines added, your edits and skills kept."""
    master = await master_profile.master_resume(db, user.id)
    try:
        result = await svc.import_master(db, user.id, master)
    except svc.NoMaster as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    out = _out(master, await svc.list_blocks(db, user.id))
    out.result = ImportCounts(**asdict(result))
    background.add_task(rescore.after_change, user.id)  # 050 C
    return out


@router.delete("/{piece_id}", response_model=ResumePiecesOut)
async def remove_piece(
    piece_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumePiecesOut:
    """Remove a piece that's no longer in the master (only those: the rest
    come from the master and are turned off instead)."""
    blocks = await svc.list_blocks(db, user.id)
    block = next((b for b in blocks if b.id == piece_id), None)
    if block is None:
        raise HTTPException(status_code=404, detail="That piece isn't yours.")
    try:
        await svc.remove_set_aside(db, block)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    master = await master_profile.master_resume(db, user.id)
    return _out(master, await svc.list_blocks(db, user.id))


@router.patch("/{piece_id}", response_model=ResumePiecesOut)
async def update_piece(
    piece_id: uuid.UUID,
    data: ResumePiecePatch,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumePiecesOut:
    blocks = await svc.list_blocks(db, user.id)
    block = next((b for b in blocks if b.id == piece_id), None)
    if block is None:
        raise HTTPException(status_code=404, detail="That piece isn't yours.")
    # Every change is checked before any is made: all or nothing.
    try:
        text = svc.check_text(block, data.text) if data.text is not None else None
        tags = None
        if data.tags is not None:
            if block.kind not in svc.TAGGABLE:
                raise ValueError("Only bullets, openers and projects have skills.")
            tags = svc.clean_tags(data.tags)
        if data.default_on is not None and (block.locked or block.kind == "header"):
            raise ValueError("A fact from your résumé is always used.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if text is not None and text != block.text:
        block.text, block.edited = text, True
    if tags is not None and tags != list(block.tags or []):
        block.tags, block.edited = tags, True
    if data.default_on is not None:
        block.default_on = data.default_on
    if data.move is not None:
        svc.move(blocks, block, data.move)
    await db.commit()
    master = await master_profile.master_resume(db, user.id)
    return _out(master, await svc.list_blocks(db, user.id))
