"""PREPARE actions (specs 047 and 048): match a job, build and approve its
résumé and letter, list résumés and pick the one a job uses.

The builders' orchestration (load the job and the user's pieces, build, save)
lives here once; the résumé and letter builder routes call it too.
"""

from __future__ import annotations

import logging
import uuid

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import defer
from starlette.concurrency import run_in_threadpool

from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.schemas.letter_block import LetterChoices
from app.schemas.resume_block import BuildChoices
from app.services import (
    apply_resume,
    cover_letters,
    master_profile,
    match,
    resume_builder,
)
from app.services import letter_builder as letters
from app.services import resume_blocks as blocks_svc
from app.services import saved_jobs as sj_svc
from app.services import skill_inventory as skills_svc
from app.services.actions.base import ActionIn, Ctx, action, out, parse_id

logger = logging.getLogger(__name__)

BUILDER = "builder"


# --------------------------------------------------------------------------- #
# Shared with the builder routes
# --------------------------------------------------------------------------- #
async def own_job(db, user_id: uuid.UUID, saved_job_id: uuid.UUID):
    """The user's saved job and its listing, or 404."""
    sj = await db.scalar(
        select(SavedJob).where(SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    )
    listing = await db.get(JobListing, sj.job_listing_id) if sj else None
    if sj is None or listing is None:
        raise HTTPException(status_code=404, detail="That job isn't yours.")
    return sj, listing


async def resume_pieces(db, user: User) -> list:
    """The master's pieces, read again first when there are none yet or the
    master changed since they were read (a new job, a corrected fact): a
    résumé is never built from an old master. Reading again keeps the user's
    edits, tags, on/off and order."""
    rows = await blocks_svc.list_blocks(db, user.id)
    master = await master_profile.master_resume(db, user.id)
    stale = master is None or any(
        b.in_master and b.source_resume_id != master.id for b in rows
    )
    if rows and not stale:
        return rows
    try:
        await blocks_svc.import_master(db, user.id, master)
    except blocks_svc.NoMaster as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    return await blocks_svc.list_blocks(db, user.id)


async def build_resume_for(db, user: User, saved_job_id: uuid.UUID, data: BuildChoices):
    """(saved job, listing, built résumé) for the user's choices."""
    sj, listing = await own_job(db, user.id, saved_job_id)
    rows = await resume_pieces(db, user)
    choices = resume_builder.Choices(
        on=dict(data.on),
        order=list(data.order),
        skills_off=list(data.skills_off),
        reworded=dict(data.reworded),
    )
    # "Have it" skills, and "A little" ones the user chose to add (050 C).
    have = skills_svc.for_resume(
        await skills_svc.list_skills(db, user.id), data.skills_on
    )
    try:
        # Drawing the pages to fit the budget takes a moment: off the loop.
        built = await run_in_threadpool(
            resume_builder.build,
            rows,
            listing.description or "",
            title=listing.title or "",
            choices=choices,
            have=have,
            company=listing.company or "",
        )
    except resume_builder.Invented as exc:
        logger.error("resume builder: no-invention check failed")
        raise HTTPException(
            status_code=422,
            detail="Something went wrong building it, so nothing was saved.",
        ) from exc
    return sj, listing, built


async def made_before(
    db, user: User, listing: JobListing
) -> tuple[uuid.UUID | None, uuid.UUID | None]:
    """The (document, résumé) the builder made for this job before, if any."""
    doc = await db.scalar(
        select(GeneratedDocument)
        .where(
            GeneratedDocument.user_id == user.id,
            GeneratedDocument.job_listing_id == listing.id,
            GeneratedDocument.document_type == "resume",
            GeneratedDocument.model_used == BUILDER,
        )
        .order_by(GeneratedDocument.created_at.desc())
        .limit(1)
    )
    if doc is None:
        return None, None
    resume_id = await db.scalar(
        select(Resume.id).where(Resume.user_id == user.id, Resume.document_id == doc.id)
    )
    return doc.id, resume_id


async def approve_resume_for(
    db, user: User, saved_job_id: uuid.UUID, data: BuildChoices
):
    """Build with the user's choices and make it the job's résumé (approving
    again updates that résumé). Returns (résumé, document, built); the caller
    commits."""
    sj, listing, built = await build_resume_for(db, user, saved_job_id, data)
    if built.layout_problem:
        raise HTTPException(status_code=422, detail=built.layout_problem)
    person = await apply_resume.person_name(db, user)
    resume, doc = await apply_resume.save_for_job(
        db,
        user,
        sj,
        built.markdown,
        None,
        model=BUILDER,
        filename=resume_builder.file_name(person, listing.title or ""),
        reuse=await made_before(db, user, listing),
    )
    return resume, doc, built


async def build_letter_for(
    db, user: User, saved_job_id: uuid.UUID, data: LetterChoices
):
    """(saved job, listing, letter) from the user's own pieces."""
    sj, listing = await own_job(db, user.id, saved_job_id)
    try:
        hello = letters.check_hello(data.hello_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    letter = letters.build(
        await letters.list_blocks(db, user.id),
        listing.description or "",
        company=listing.company or "",
        title=listing.title or "",
        signer=await cover_letters.signer_name(db, user.id),
        hello_name=hello,
        chosen={"hook": data.hook, "story": data.story, "close": data.close},
    )
    return sj, listing, letter


async def approve_letter_for(
    db, user: User, saved_job_id: uuid.UUID, data: LetterChoices
):
    """Build the letter on the server and make it the job's cover letter
    (approving again changes it in place). Returns (document, letter); the
    caller commits."""
    sj, _, letter = await build_letter_for(db, user, saved_job_id, data)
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
    return doc, letter


# --------------------------------------------------------------------------- #
# Actions
# --------------------------------------------------------------------------- #
class JobIn(ActionIn):
    job_id: str = Field(min_length=1, max_length=40)


@action("match_job", JobIn)
async def match_job(ctx: Ctx, data: JobIn) -> dict:
    """How well the master résumé covers the job's skills, what's missing,
    and which of those the user said they have (or hasn't been asked)."""
    sj, listing = await own_job(ctx.db, ctx.user_id, parse_id(data.job_id, "job"))
    master = await master_profile.master_resume(ctx.db, ctx.user_id)
    text = (master.extracted_text or "") if master else ""
    posting = listing.description or ""
    base = {"job_id": str(sj.id), "title": listing.title, "company": listing.company}
    if not text.strip() or not posting.strip():
        return {
            **base,
            "score": None,
            "no_master": not text.strip(),
            "no_posting": not posting.strip(),
        }
    result = match.match_resume(text, posting)
    rows = await skills_svc.list_skills(ctx.db, ctx.user_id)
    have = set(skills_svc.have(rows))
    answered = [r.skill for r in rows]
    return {
        **base,
        "score": result.score,
        "matched": result.matched,
        "missing": result.missing,
        "missing_you_have": [k for k in result.missing if k in have],
        "to_ask": skills_svc.to_ask(result.missing, answered),
    }


class BuildResumeIn(JobIn):
    on: dict[str, bool] = Field(default_factory=dict, max_length=400)
    order: list[str] = Field(default_factory=list, max_length=400)
    skills_off: list[str] = Field(default_factory=list, max_length=100)

    def choices(self) -> BuildChoices:
        return BuildChoices(on=self.on, order=self.order, skills_off=self.skills_off)


def _score(m) -> dict:
    return {"score": m.score, "matched": m.matched, "missing": m.missing}


@action("build_resume", BuildResumeIn)
async def build_resume(ctx: Ctx, data: BuildResumeIn) -> dict:
    """A preview of the résumé for this job from the user's own pieces.
    Nothing is saved."""
    _, listing, built = await build_resume_for(
        ctx.db, ctx.user, parse_id(data.job_id, "job"), data.choices()
    )
    person = await apply_resume.person_name(ctx.db, ctx.user)
    answered = [r.skill for r in await skills_svc.list_skills(ctx.db, ctx.user_id)]
    return {
        "job_id": data.job_id,
        "markdown": built.markdown,
        "pages": built.pages,
        "before": _score(built.before),
        "after": _score(built.after),
        "skills_added": [w for _, w in built.added],
        "skills_left_out": [w for _, w in built.left_out],
        "skills_to_ask": skills_svc.to_ask(built.before.missing, answered),
        "file_name": resume_builder.file_name(person, listing.title or ""),
        "layout_problem": built.layout_problem or None,
        "notes": built.notes,
        "can_approve": not built.layout_problem,
    }


@action("approve_resume", BuildResumeIn)
async def approve_resume(ctx: Ctx, data: BuildResumeIn) -> dict:
    """Make the built résumé this job's résumé (reversible: the job's résumé
    can be changed back any time)."""
    resume, doc, built = await approve_resume_for(
        ctx.db, ctx.user, parse_id(data.job_id, "job"), data.choices()
    )
    logger.info("resume builder: approved for a job (score %d)", built.after.score)
    return out(
        {
            "job_id": data.job_id,
            "resume_id": resume.id,
            "document_id": doc.id,
            "filename": resume.filename,
            "score": built.after.score,
        }
    )


class LetterIn(JobIn):
    hook: str | None = Field(None, max_length=40)
    story: str | None = Field(None, max_length=40)
    close: str | None = Field(None, max_length=40)
    hello_name: str = Field("", max_length=120)

    def choices(self) -> LetterChoices:
        return LetterChoices(
            hook=self.hook,
            story=self.story,
            close=self.close,
            hello_name=self.hello_name,
        )


@action("build_letter", LetterIn)
async def build_letter(ctx: Ctx, data: LetterIn) -> dict:
    """A preview of the cover letter from the user's own stories, with the
    other pieces that could go in each part. Nothing is saved."""
    _, listing, letter = await build_letter_for(
        ctx.db, ctx.user, parse_id(data.job_id, "job"), data.choices()
    )
    return {
        "job_id": data.job_id,
        "text": letter.text,
        "words": letter.words,
        "parts": letter.parts,
        "options": {
            kind: [{"id": o.id, "title": o.title} for o in opts]
            for kind, opts in letter.options.items()
        },
        "warnings": [t for _, t in letter.warnings],
        "can_approve": not letter.empty,
        "company": listing.company or "",
        "job_title": listing.title or "",
    }


@action("approve_letter", LetterIn)
async def approve_letter(ctx: Ctx, data: LetterIn) -> dict:
    """Make the built letter this job's cover letter."""
    doc, letter = await approve_letter_for(
        ctx.db, ctx.user, parse_id(data.job_id, "job"), data.choices()
    )
    logger.info(
        "letter builder: approved for a job (%d words, %d warnings)",
        letter.words,
        len(letter.warnings),
    )
    return out({"job_id": data.job_id, "letter_id": doc.id, "words": letter.words})


class NoInput(ActionIn):
    pass


@action("list_resumes", NoInput)
async def list_resumes(ctx: Ctx, data: NoInput) -> dict:
    rows = await ctx.db.scalars(
        select(Resume)
        .options(defer(Resume.file_data), defer(Resume.extracted_text))
        .where(Resume.user_id == ctx.user_id)
        .order_by(Resume.created_at.desc())
    )
    return {
        "resumes": [
            out(
                {
                    "resume_id": r.id,
                    "filename": r.filename,
                    "is_master": r.is_master,
                    "made_for_a_job": r.uploaded_for_job,
                    "created_at": r.created_at,
                }
            )
            for r in rows
        ]
    }


class JobResumeIn(JobIn):
    resume_id: str | None = Field(
        None, max_length=40, description="None = the usual résumé"
    )


@action("set_job_resume", JobResumeIn)
async def set_job_resume(ctx: Ctx, data: JobResumeIn) -> dict:
    """The résumé this job is applied with; none = the usual one."""
    rid = parse_id(data.resume_id, "résumé") if data.resume_id else None
    sj = await sj_svc.set_job_resume(
        ctx.db, ctx.user_id, parse_id(data.job_id, "job"), rid, usual=rid is None
    )
    return out({"job_id": sj.id, "resume_id": sj.resume_id, "usual": sj.resume_usual})
