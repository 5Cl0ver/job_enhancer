"""Apply for me builds the job's files (spec 049 C, FR-007). No AI.

When an Apply for me run starts and the job has no résumé of its own, the
résumé builder (spec 047) puts one together from the user's pieces for this
posting (its no-invention check included), and, when the user has letter
stories, the letter builder writes a letter too. Both are only *proposed* on
the Files step, with the before/after match; nothing is saved as the job's
résumé or letter until the user's files OK, and then through the builders'
own save paths (``model_used="builder"``), so approving again (a restarted
run, the builder sheet) updates the same files instead of adding copies.

When nothing can be built (no master résumé, no pieces, no posting text, the
check fails) the run falls back to today's order (the type's résumé, else the
master) with a one-line note.

The proposal lives in the run's ``drive.files.built``:

    {"resume": {"filename", "markdown", "before", "after"} | None,
     "letter": {"filename", "text", "words"} | None}
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import HTTPException

from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.letter_block import LetterChoices
from app.schemas.resume_block import BuildChoices
from app.services import apply_resume, cover_letters, master_profile, resume_builder
from app.services import letter_builder as letters
from app.services import resume_blocks as blocks_svc
from app.services.actions import prepare

logger = logging.getLogger(__name__)

# Why nothing was built for the job, in one line under the files.
NOTES = {
    "no_master": "Add your master résumé and Apply for me builds one for each job.",
    "no_pieces": "Couldn't read your master résumé's pieces, so it's used as it is.",
    "no_posting": "This job has no posting text to build from, so your usual "
    "résumé is used.",
    "failed": "Couldn't build a résumé for this job, so your usual one is used.",
}


def wants_build(files: dict[str, Any] | None, *, usual: bool = False) -> bool:
    """Build only when the job has no résumé of its own, and the user didn't
    choose "your usual résumé" for it (``usual``)."""
    resume = (files or {}).get("resume") or {}
    return not usual and resume.get("from") != "job"


def has_stories(blocks: list) -> bool:
    return any(getattr(b, "kind", None) == "story" for b in blocks)


def for_view(built: dict[str, Any] | None) -> dict[str, Any] | None:
    """The proposal without its text (an AI's status, the record after OK)."""
    if not built:
        return None
    out: dict[str, Any] = {}
    for key, drop in (("resume", "markdown"), ("letter", "text")):
        part = built.get(key)
        out[key] = {k: v for k, v in part.items() if k != drop} if part else None
    return out


async def _build_resume(
    db, user: User, sj: SavedJob
) -> tuple[dict[str, Any] | None, str | None]:
    """(the built résumé, None) or (None, why not)."""
    if await master_profile.master_resume(db, user.id) is None:
        return None, "no_master"
    try:
        _, listing = await prepare.own_job(db, user.id, sj.id)
        if not (listing.description or "").strip():
            return None, "no_posting"
        if not await prepare.resume_pieces(db, user):
            return None, "no_pieces"
        _, _, built = await prepare.build_resume_for(db, user, sj.id, BuildChoices())
    except (HTTPException, blocks_svc.NoMaster, ValueError) as exc:
        detail = getattr(exc, "status_code", None)
        logger.warning(
            "apply tailor: résumé not built (%s)", detail or type(exc).__name__
        )
        return None, "no_pieces" if detail == 400 else "failed"
    if built.layout_problem or not built.markdown.strip():
        logger.warning("apply tailor: built résumé doesn't fit the page")
        return None, "failed"
    person = await apply_resume.person_name(db, user)
    return {
        "filename": resume_builder.file_name(person, listing.title or ""),
        "markdown": built.markdown,
        "before": built.before.score,
        "after": built.after.score,
    }, None


async def _build_letter(db, user: User, sj: SavedJob) -> dict[str, Any] | None:
    if sj.cover_letter_id or not has_stories(await letters.list_blocks(db, user.id)):
        return None
    try:
        _, _, letter = await prepare.build_letter_for(db, user, sj.id, LetterChoices())
    except HTTPException:
        logger.warning("apply tailor: letter not built")
        return None
    if letter.empty:
        return None
    return {
        "filename": await cover_letters.file_name(db, user.id),
        "text": letter.text,
        "words": letter.words,
    }


async def propose(db, user: User, sj: SavedJob, files: dict[str, Any]) -> dict:
    """The run's files with what was built for the job (or the note why
    not). Nothing is saved. Never raises: any error building means today's
    files with the "failed" note (the run must always have its files)."""
    files = {**files, "built": None, "note": None}
    if not wants_build(files, usual=bool(sj.resume_usual)):
        return files
    try:
        resume, why = await _build_resume(db, user, sj)
    except Exception:
        logger.exception("apply tailor: building the résumé broke")
        resume, why = None, "failed"
    if resume is None:
        files["note"] = NOTES[why or "failed"]
        return files
    letter = None
    if not files.get("letter"):
        try:
            letter = await _build_letter(db, user, sj)
        except Exception:
            # The résumé still goes; the user picks a letter as before.
            logger.exception("apply tailor: building the letter broke")
    files["built"] = {"resume": resume, "letter": letter}
    logger.info(
        "apply tailor: built for a job (match %d → %d, letter %s)",
        resume["before"],
        resume["after"],
        "yes" if letter else "no",
    )
    return files


async def save_resume(db, user: User, sj: SavedJob, built: dict[str, Any]) -> dict:
    """The built résumé becomes the job's (the builder's own save: approving
    again updates the same résumé). Returns the run's file."""
    _, listing = await prepare.own_job(db, user.id, sj.id)
    resume, _ = await apply_resume.save_for_job(
        db,
        user,
        sj,
        built["markdown"],
        None,
        model=prepare.BUILDER,
        filename=built["filename"],
        reuse=await prepare.made_before(db, user, listing),
    )
    return {"id": str(resume.id), "filename": resume.filename, "from": "built"}


async def save_letter(db, user: User, sj: SavedJob, built: dict[str, Any]) -> dict:
    """The built letter becomes the job's (changed in place when it's done
    again). Returns the run's file."""
    doc = await cover_letters.write_for_job(
        db, user.id, sj.id, built["text"], model=cover_letters.BUILDER_MODEL
    )
    sj.cover_letter_id = doc.id
    return {
        "id": str(doc.id),
        "filename": doc.file_name or built.get("filename") or "Cover letter",
        "from": "built",
    }
