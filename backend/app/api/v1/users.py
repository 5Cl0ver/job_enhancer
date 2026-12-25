"""User account endpoints (US6 — Account Management): profile, export, delete."""

import json
import logging
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from slowapi import Limiter
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer, selectinload

from app.config import settings
from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.action_confirmation import ActionConfirmation
from app.models.application_profile import ApplicationProfile
from app.models.apply import ApplyRun, ProfileFact
from app.models.collection import Collection
from app.models.custom_answer import CustomAnswer
from app.models.extension import ExtensionInstall, ExtensionToken
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.letter_block import LetterBlock
from app.models.meaning_vote import MeaningVote
from app.models.onboarding import UserOnboarding
from app.models.pipeline_stage import PipelineStage
from app.models.resume import Resume
from app.models.resume_block import ResumeBlock
from app.models.saved_job import SavedJob
from app.models.skill_inventory import SkillInventory
from app.models.skipped_site import SkippedSite
from app.models.stage_change import StageChange
from app.models.taught_field import TaughtField
from app.models.usage import UsageCounter
from app.models.user import User
from app.profile import legacy, matcher_switch, switch
from app.profile.write import ProfileError
from app.schemas.user import (
    ApplicationProfileSchema,
    ClaudeProjectUpdate,
    CustomAnswerSchema,
    CustomAnswersUpsert,
    CustomAnswersUsed,
    ProfileFillResult,
    UserProfile,
    UserUpdate,
)
from app.services import allowance, apply_learn
from app.services.bots import rescore
from app.services.profile_extract import extract_profile
from app.services.secret_answers import is_secret_answer, without_secrets
from app.services.ssn_guard import has_ssn_shape, scrub_deep
from app.services.users import soft_delete_user
from app.utils.rate_limit import rate_limit_key

_limiter = Limiter(key_func=rate_limit_key)
logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/me", response_model=UserProfile)
async def get_profile(user: User = Depends(get_user_or_pass)) -> UserProfile:
    return UserProfile.model_validate(user)


@router.patch("/me", response_model=UserProfile)
async def update_profile(
    data: UserUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserProfile:
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(user, key, value)
    await db.commit()
    await db.refresh(user)
    return UserProfile.model_validate(user)


@router.patch("/me/claude-project", response_model=UserProfile)
async def update_claude_project(
    data: ClaudeProjectUpdate,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> UserProfile:
    """Just the Claude Project link: the one account setting Job Catcher
    changes (PATCH /me stays app-only)."""
    user.claude_project_url = data.claude_project_url
    await db.commit()
    await db.refresh(user)
    return UserProfile.model_validate(user)


@router.get("/me/application-profile", response_model=ApplicationProfileSchema)
async def get_application_profile(
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> ApplicationProfileSchema:
    """The user's profile vault (empty defaults if never filled)."""
    if await switch.uses_store(db, user):  # spec 083, R1
        return await legacy.profile_schema(db, user)
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    if profile is None:
        return ApplicationProfileSchema()
    return ApplicationProfileSchema.model_validate(profile)


@router.put("/me/application-profile", response_model=ApplicationProfileSchema)
async def update_application_profile(
    data: ApplicationProfileSchema,
    background: BackgroundTasks,
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> ApplicationProfileSchema:
    """Upsert the profile vault. Only the fields sent are changed, so partial
    saves from the Settings form never wipe other answers."""
    if await switch.uses_store(db, user):  # spec 083, W1
        try:
            await legacy.save_profile_fields(
                db,
                user,
                data.model_dump(exclude_unset=True),
                source=switch.source_of(request),
            )
        except ProfileError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        await db.commit()
        background.add_task(rescore.after_change, user.id)  # 050 C
        return await legacy.profile_schema(db, user)
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    if profile is None:
        profile = ApplicationProfile(user_id=user.id)
        db.add(profile)
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(profile, key, value)
    await db.commit()
    await db.refresh(profile)
    # About me reads the profile's skills: open bot results scored again.
    background.add_task(rescore.after_change, user.id)  # 050 C
    return ApplicationProfileSchema.model_validate(profile)


@router.post("/me/application-profile/from-resume", response_model=ProfileFillResult)
@_limiter.limit("5/minute")
async def fill_profile_from_resume(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ProfileFillResult:
    """Fill EMPTY vault fields from the active resume (regex + LLM hybrid).
    User-entered answers are never overwritten, and fields a resume can't
    state (work auth, salary, notice) are never guessed."""
    resume = await db.scalar(
        select(Resume).where(Resume.user_id == user.id, Resume.is_active.is_(True))
    )
    if not resume or not resume.extracted_text:
        raise HTTPException(status_code=404, detail="Upload a resume first")

    if settings.ai_in_profile_fill:  # one of today's free AI reads (spec 019)
        async with allowance.spending(db, user, "ai_read"):
            extracted = await extract_profile(resume.extracted_text)
    else:  # AI paused: the built-in reader only, nothing spent
        extracted = await extract_profile(resume.extracted_text)

    if await switch.uses_store(db, user):  # spec 083, W2: empty fields only
        filled = await legacy.fill_from_resume(db, user, extracted)
        await db.commit()
        return ProfileFillResult(
            profile=await legacy.profile_schema(db, user), filled=sorted(filled)
        )
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    if profile is None:
        profile = ApplicationProfile(user_id=user.id)
        db.add(profile)

    filled: list[str] = []
    for key, value in extracted.items():
        if getattr(profile, key, None) in (None, ""):
            setattr(profile, key, value)
            filled.append(key)

    await db.commit()
    await db.refresh(profile)
    return ProfileFillResult(
        profile=ApplicationProfileSchema.model_validate(profile),
        filled=sorted(filled),
    )


# ---------------------------------------------------------------------------
# Learn-as-you-go: remembered answers to questions the profile can't map.
# ---------------------------------------------------------------------------


@router.get("/me/custom-answers", response_model=list[CustomAnswerSchema])
async def get_custom_answers(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[CustomAnswerSchema]:
    """The autofill memory — answers keyed by a normalized question. The
    extension fetches these to fill custom questions on any form. Never a
    one-time code, password, PIN, card or SSN (spec 055), even one an older
    Job Catcher stored."""
    if await switch.uses_store(db, user):  # spec 083, R2
        rows = await legacy.custom_answer_rows(db, user.id)
        return [CustomAnswerSchema.model_validate(r) for r in rows]
    rows = await db.scalars(select(CustomAnswer).where(CustomAnswer.user_id == user.id))
    return [CustomAnswerSchema.model_validate(r) for r in without_secrets(rows)]


@router.put("/me/custom-answers", response_model=list[CustomAnswerSchema])
async def upsert_custom_answers(
    data: CustomAnswersUpsert,
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> list[CustomAnswerSchema]:
    """Save answers the user just taught us — upsert by question_key so
    re-answering a question updates it instead of duplicating. A one-time
    code, password, PIN, card or SSN is never stored (spec 055): left out,
    quietly, so an older Job Catcher's batch still saves the rest. A Social
    Security number is refused by its own shape too (spec 092), whatever
    the box was called."""
    answers = [
        a
        for a in data.answers
        if not is_secret_answer(a.question_key, a.question_text, a.answer)
        # Spec 093: nor when the words beside it hold one (the list it was
        # chosen from, the site).
        and not any(has_ssn_shape(w) for w in [*(a.options or []), a.host] if w)
    ]
    if len(answers) < len(data.answers):
        logger.info(
            "custom answers: refused %d secret answer(s)",
            len(data.answers) - len(answers),
        )
    if await switch.uses_store(db, user):  # spec 083, W4
        await legacy.save_custom_answers(
            db,
            user,
            answers,
            source=switch.source_of(request),
            # 085-E: kept as the catalog field the rules settle on, matcher on only.
            settle=await matcher_switch.mode_for(db, user, store_on=True) == "on",
        )
        await db.commit()
        rows = await legacy.custom_answer_rows(db, user.id)
        return [CustomAnswerSchema.model_validate(r) for r in rows]
    existing = {
        r.question_key: r
        for r in await db.scalars(
            select(CustomAnswer).where(CustomAnswer.user_id == user.id)
        )
    }
    seen_again: list[str] = []
    for item in answers:
        row = existing.get(item.question_key)
        if item.confirmed:
            # Filled by Job Catcher from this kept answer and left as it was
            # (spec 060): seen once more. Never a new row, never a change to
            # the answer, its choices or whose it is.
            if row is not None:
                seen_again.append(item.question_key)
            continue
        same = row is not None and _same_answer(row.answer, item.answer)
        if row is None:
            row = CustomAnswer(user_id=user.id, question_key=item.question_key)
            db.add(row)
            existing[item.question_key] = row
        row.question_text = item.question_text
        row.answer = item.answer
        row.source = None  # saved by the user: theirs now, not Claude's
        # The list it was chosen from (spec 060). Sent: that list. Not sent
        # (typed in the app): the old list stays only while the answer is
        # still one of its choices.
        if item.options is not None:
            row.options = item.options
        elif not same and not any(
            _same_answer(o, item.answer) for o in (row.options or [])
        ):
            row.options = None
        if item.widget is not None:
            row.widget = item.widget
        if item.host is not None:
            row.host = item.host
        row.seen_count = (row.seen_count or 1) + 1 if same else 1
    if seen_again:
        await db.execute(
            update(CustomAnswer)
            .where(
                CustomAnswer.user_id == user.id,
                CustomAnswer.question_key.in_(seen_again),
            )
            .values(
                seen_count=CustomAnswer.seen_count + 1,
                updated_at=CustomAnswer.updated_at,  # not an edit
            )
        )
    kept = [a.question_key for a in answers if not a.confirmed]
    await apply_learn.unforget(db, user.id, kept)
    await db.commit()
    rows = await db.scalars(select(CustomAnswer).where(CustomAnswer.user_id == user.id))
    return [CustomAnswerSchema.model_validate(r) for r in without_secrets(rows)]


def _same_answer(a: str | None, b: str | None) -> bool:
    """The same answer, case and spacing aside."""
    return (
        " ".join(str(a or "").split()).casefold()
        == " ".join(str(b or "").split()).casefold()
    )


@router.post("/me/custom-answers/used", status_code=204)
@_limiter.limit("60/minute")
async def mark_answers_used(
    request: Request,
    data: CustomAnswersUsed,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Autofill just reused these learned answers — bump use_count + last_used_at
    for the Answer Library insights. Best-effort; unknown keys are ignored.
    updated_at is preserved (it means 'last edited', not 'last used')."""
    if not data.question_keys:
        return
    if await switch.uses_store(db, user):  # spec 083, W5
        await legacy.mark_custom_used(db, user.id, data.question_keys)
        await db.commit()
        return
    await db.execute(
        update(CustomAnswer)
        .where(
            CustomAnswer.user_id == user.id,
            CustomAnswer.question_key.in_(data.question_keys),
        )
        .values(
            use_count=CustomAnswer.use_count + 1,
            last_used_at=func.now(),
            updated_at=CustomAnswer.updated_at,  # don't let onupdate touch it
        )
    )
    await db.commit()


@router.delete("/me/custom-answers/{question_key:path}", status_code=204)
async def delete_custom_answer(
    question_key: str,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Forget one learned answer (the user fixed/removed it in Settings)."""
    if await switch.uses_store(db, user):  # spec 083, W6 (D15)
        await legacy.forget_custom_answer(db, user.id, question_key)
        await db.commit()
        return
    await db.execute(
        delete(CustomAnswer).where(
            CustomAnswer.user_id == user.id,
            CustomAnswer.question_key == question_key,
        )
    )
    # Deleted stays deleted: Claude's runs never learn it again (spec 029).
    await apply_learn.forget(db, user.id, question_key)
    await db.commit()


@router.get("/me/export")
async def export_data(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Serialize all user-owned data as a JSON download."""
    saved_jobs = (
        (
            await db.execute(
                select(SavedJob)
                # The export lists title/company/location/URL, not descriptions.
                .options(
                    selectinload(SavedJob.job_listing).options(
                        defer(JobListing.description)
                    )
                )
                .where(SavedJob.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )

    collections = (
        (await db.execute(select(Collection).where(Collection.user_id == user.id)))
        .scalars()
        .all()
    )

    stages = (
        (
            await db.execute(
                select(PipelineStage).where(PipelineStage.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )

    resumes = (
        (await db.execute(select(Resume).where(Resume.user_id == user.id)))
        .scalars()
        .all()
    )

    documents = (
        (
            await db.execute(
                select(GeneratedDocument).where(GeneratedDocument.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )

    app_profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )

    custom_answers = (
        (await db.execute(select(CustomAnswer).where(CustomAnswer.user_id == user.id)))
        .scalars()
        .all()
    )

    taught_fields = (
        (await db.execute(select(TaughtField).where(TaughtField.user_id == user.id)))
        .scalars()
        .all()
    )
    meaning_votes = (
        (await db.execute(select(MeaningVote).where(MeaningVote.user_id == user.id)))
        .scalars()
        .all()
    )

    resume_pieces = (
        (
            await db.execute(
                select(ResumeBlock)
                .where(ResumeBlock.user_id == user.id)
                .order_by(ResumeBlock.position)
            )
        )
        .scalars()
        .all()
    )

    skills_i_have = (
        await db.scalars(
            select(SkillInventory)
            .where(SkillInventory.user_id == user.id)
            .order_by(SkillInventory.skill)
        )
    ).all()
    letter_pieces = (
        await db.scalars(
            select(LetterBlock)
            .where(LetterBlock.user_id == user.id)
            .order_by(LetterBlock.kind, LetterBlock.position)
        )
    ).all()

    told_claude = (
        (await db.execute(select(ProfileFact).where(ProfileFact.user_id == user.id)))
        .scalars()
        .all()
    )
    if await switch.uses_store(db, user):  # spec 083, R17: from the store
        from types import SimpleNamespace as _NS

        app_profile = await legacy.read.profile_row(db, user)
        custom_answers = [
            _NS(**r) for r in await legacy.custom_answer_rows(db, user.id)
        ]
        told_claude = [
            _NS(question=f["question"], answer=f["answer"], updated_at=f["created_at"])
            for f in await legacy.fact_rows(db, user.id)
        ]
    profile_block = await legacy.export_block(db, user.id)
    # Spec 084: Job Catcher's shadow reports (field keys and counts only).
    from app.profile import shadow

    shadow_reports = await shadow.export_rows(db, user.id)
    # Spec 086 A: which questions the user said mean the same (never a value).
    from app.profile import answer_once, shared_pairs

    meaning_pairs = await answer_once.export_rows(db, user.id)
    shared_votes = await shared_pairs.export_rows(db, user.id)
    # Spec 087 PR 6: the user's AI page maps (keys and hashes, never a value).
    from app.profile import fill_map

    fill_maps = await fill_map.export_rows(db, user.id)
    # Spec 085 part C: the answers kept per past job.
    from app.services import work_follow_ups

    follow_ups = await work_follow_ups.export_rows(db, user.id)
    apply_runs = (
        (await db.execute(select(ApplyRun).where(ApplyRun.user_id == user.id)))
        .scalars()
        .all()
    )

    ext_tokens = (
        (
            await db.execute(
                select(ExtensionToken).where(ExtensionToken.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )
    ext_installs = (
        (
            await db.execute(
                select(ExtensionInstall).where(ExtensionInstall.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )

    skipped_sites = (
        await db.scalars(
            select(SkippedSite)
            .where(SkippedSite.user_id == user.id)
            .order_by(SkippedSite.created_at)
        )
    ).all()

    stage_changes = (
        await db.scalars(
            select(StageChange)
            .where(StageChange.user_id == user.id)
            .order_by(StageChange.saved_job_id, StageChange.at)
        )
    ).all()

    onboarding_row = await db.get(UserOnboarding, user.id)
    # Free-service use, the last 90 days (spec 019 part C).
    since = allowance.period_for("live_search", datetime.now(UTC) - timedelta(days=90))
    usage_rows = (
        await db.scalars(
            select(UsageCounter).where(
                # from that month on: days ("2026-08-26") and months ("2026-08")
                UsageCounter.user_id == user.id,
                UsageCounter.period >= since[:7],
            )
        )
    ).all()
    # What a connected AI asked for and what the user said (spec 048).
    confirmations = (
        await db.scalars(
            select(ActionConfirmation)
            .where(ActionConfirmation.user_id == user.id)
            .order_by(ActionConfirmation.created_at)
        )
    ).all()

    def _dt(v: datetime | None) -> str | None:
        return v.isoformat() if v else None

    export = {
        "exported_at": datetime.utcnow().isoformat() + "Z",
        "user": {
            "id": str(user.id),
            "email": user.email,
            "name": user.name,
            "role": user.role,
            "created_at": _dt(user.created_at),
            "last_active_at": _dt(user.last_active_at),
        },
        "saved_jobs": [
            {
                "id": str(sj.id),
                "job_listing": {
                    "title": sj.custom_title or sj.job_listing.title,
                    "company": sj.custom_company or sj.job_listing.company,
                    "location": sj.custom_location or sj.job_listing.location,
                    "apply_url": sj.custom_apply_url or sj.job_listing.apply_url,
                    "source": sj.job_listing.source,
                },
                "notes": sj.notes,
                "applied_at": _dt(sj.applied_at),
                "created_at": _dt(sj.created_at),
            }
            for sj in saved_jobs
        ],
        "collections": [
            {"id": str(c.id), "name": c.name, "is_default": c.is_default}
            for c in collections
        ],
        "pipeline_stages": [
            {"id": str(s.id), "name": s.name, "sort_order": s.sort_order}
            for s in stages
        ],
        "resumes": [
            {
                "id": str(r.id),
                "filename": r.filename,
                "created_at": _dt(r.created_at),
            }
            for r in resumes
        ],
        "generated_documents": [
            {
                "id": str(d.id),
                "document_type": d.document_type,
                "created_at": _dt(d.created_at),
            }
            for d in documents
        ],
        "application_profile": (
            ApplicationProfileSchema.model_validate(
                app_profile, from_attributes=True
            ).model_dump()
            if app_profile
            else None
        ),
        # What I'm looking for (spec 049 D).
        "looking_for": (
            {
                k: getattr(app_profile, k)
                for k in (
                    "min_pay",
                    "search_place",
                    "search_radius",
                    "search_radius_unit",
                    "remote_rule",
                    "avoid_words",
                    "skip_companies",
                )
            }
            if app_profile
            else None
        ),
        "custom_answers": [
            {
                "question_key": a.question_key,
                "question_text": a.question_text,
                "answer": a.answer,
                "use_count": a.use_count,
                "updated_at": _dt(a.updated_at),
                "last_used_at": _dt(a.last_used_at),
                "source": a.source,
                # Spec 060: the choices it was picked from, and where.
                "options": a.options,
                "widget": a.widget,
                "host": a.host,
                "seen_count": a.seen_count,
            }
            for a in custom_answers
        ],
        "taught_fields": [
            {
                "site": t.site,
                "fingerprint": t.fingerprint,
                "profile_key": t.profile_key,
                "answer": t.answer,
                "created_at": _dt(t.created_at),
            }
            for t in taught_fields
        ],
        # Which profile answer a question asked for, as hashes (072 D4).
        "meaning_votes": [
            {
                "system": v.system,
                "label_sha": v.label_sha,
                "options_sha": v.options_sha,
                "kind": v.kind,
                "meaning": v.meaning,
                "polarity": v.polarity,
                "created_at": _dt(v.created_at),
            }
            for v in meaning_votes
        ],
        # The master résumé as pieces (spec 047).
        "resume_pieces": [
            {
                "kind": b.kind,
                "section": b.section,
                "text": b.text,
                "tags": b.tags,
                "locked": b.locked,
                "default_on": b.default_on,
                "position": b.position,
            }
            for b in resume_pieces
        ],
        # Skills I have and cover-letter pieces (spec 047 C).
        "skills_i_have": [
            {"skill": s.skill, "level": s.level, "updated_at": _dt(s.updated_at)}
            for s in skills_i_have
        ],
        "letter_pieces": [
            {
                "kind": b.kind,
                "title": b.title,
                "text": b.text,
                "tags": b.tags,
                "position": b.position,
            }
            for b in letter_pieces
        ],
        # Apply with Claude (spec 022): what the user told Claude, and each
        # application's steps and answers (photos are images: not exported).
        "told_claude": [
            {
                "question": f.question,
                "answer": f.answer,
                "updated_at": _dt(f.updated_at),
            }
            for f in told_claude
        ],
        "apply_runs": [
            {
                "id": str(r.id),
                "saved_job_id": str(r.saved_job_id),
                "status": r.status,
                "questions": r.questions,
                "pages": [
                    {k: p.get(k) for k in ("n", "title", "url", "answers", "at")}
                    for p in r.pages or []
                ],
                "created_at": _dt(r.created_at),
                "finished_at": _dt(r.finished_at),
            }
            for r in apply_runs
        ],
        # Where each job has been (spec 070 A).
        "stage_history": [
            {
                "saved_job_id": str(c.saved_job_id),
                "at": _dt(c.at),
                "from": c.from_name,
                "to": c.to_name,
                "source": c.source,
                "detail": c.detail,
            }
            for c in stage_changes
        ],
        # Sites to skip (spec 024).
        "skipped_sites": [
            {"host": s.host, "created_at": _dt(s.created_at)} for s in skipped_sites
        ],
        # Connected Job Catchers: never the passes themselves (or their hashes).
        "job_catcher_connections": [
            {
                "browser": t.browser,
                "created_at": _dt(t.created_at),
                "last_used_at": _dt(t.last_used_at),
                "revoked_at": _dt(t.revoked_at),
            }
            for t in ext_tokens
        ],
        "job_catcher_installs": [
            {
                "version": i.version,
                "browser": i.browser,
                "first_seen_at": _dt(i.first_seen_at),
                "last_seen_at": _dt(i.last_seen_at),
            }
            for i in ext_installs
        ],
        "onboarding": (
            {
                "welcome_step": onboarding_row.welcome_step,
                "welcome_done_at": _dt(onboarding_row.welcome_done_at),
                "profile_reviewed_at": _dt(onboarding_row.profile_reviewed_at),
                "checklist_hidden": onboarding_row.checklist_hidden,
                "claude_seen_at": _dt(onboarding_row.claude_seen_at),
            }
            if onboarding_row
            else None
        ),
        "usage": [
            {"kind": u.kind, "period": u.period, "count": u.count} for u in usage_rows
        ],
        # The career profile store (spec 083): every answer, its history, the
        # wordings linked to it and the user's own questions.
        "profile": profile_block,
        # Spec 084 (research D42): what shadow mode compared, per page.
        "profile_matcher_shadow": shadow_reports,
        "profile_meaning_pairs": meaning_pairs,
        "shared_meaning_votes": shared_votes,
        "fill_maps": fill_maps,
        # Spec 085 part C: "Reason for leaving" and the like, per past job.
        "work_follow_ups": follow_ups,
        "assistant_confirmations": [
            {
                "action": c.action,
                "payload": c.payload,
                "status": c.status,
                "via": c.via,
                "created_at": _dt(c.created_at),
                "confirmed_at": _dt(c.confirmed_at),
            }
            for c in confirmations
        ],
    }

    # Spec 092: a Social Security number an older version kept never leaves
    # again, not even here: its place says "[removed]".
    export = scrub_deep(export, out=True)
    json_bytes = json.dumps(export, indent=2).encode()
    return StreamingResponse(
        iter([json_bytes]),
        media_type="application/json",
        headers={
            "Content-Disposition": 'attachment; filename="job_enhancer_export.json"'
        },
    )


@router.delete("/me", status_code=204)
async def delete_account(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Delete the current user account (FR-020).

    The account is deactivated immediately; all owned rows and stored
    files are permanently purged after a 30-day grace period by the
    daily `purge_deleted_users` job (cascade via FK).
    """
    await soft_delete_user(db, user)
