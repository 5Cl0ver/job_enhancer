"""Saved jobs endpoints (US2 — Save and Organize Jobs)."""

import uuid

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from slowapi import Limiter
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.job_listing import JobListing
from app.models.saved_job import ORIGIN_EXTENSION, ORIGIN_SEARCH
from app.models.user import User
from app.schemas.job_link import JobOption, LinkJobRequest, LinkResult, LinkUndo
from app.schemas.saved_job import (
    ApplicationSyncRequest,
    ApplicationSyncResult,
    BackfillResult,
    CompanyLinkIn,
    CoverLetterWriteIn,
    JobCoverLetterIn,
    JobResumeDocumentIn,
    JobResumeIn,
    JobSavedCheck,
    JobSavedResult,
    JobSourceOut,
    ListingRename,
    ManualJobCreate,
    MarkAppliedRequest,
    MarkAppliedResult,
    MoveJobsIn,
    MoveJobsOut,
    PostingCheckOut,
    SavedJobCreate,
    SavedJobListItem,
    SavedJobSchema,
    SavedJobSummary,
    SavedJobSummaryResponse,
    SavedJobUpdate,
    StageChangeOut,
)
from app.services import (
    apply_resume,
    cover_letters,
    job_links,
    job_source,
    posting_check,
    resume_history,
    resume_parser,
    stage_history,
)
from app.services import saved_jobs as svc
from app.services.posting_refs import posting_refs
from app.utils import uploads
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)


@router.get("/", response_model=list[SavedJobListItem])
async def list_saved_jobs(
    collection_id: uuid.UUID | None = Query(None),
    pipeline_stage_id: uuid.UUID | None = Query(None),
    is_archived: bool = Query(False),
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> list[SavedJobListItem]:
    """Saved jobs for the list and board views. Listings carry a short
    description preview; the full text comes from ``GET /jobs/{id}``."""
    rows = await svc.list_saved_jobs(
        db,
        user.id,
        collection_id,
        pipeline_stage_id,
        is_archived,
        with_description=False,
    )
    fits = await svc.scout_fits(db, user.id)
    doubtful = await svc.doubtful_names(db, user.id)
    out = []
    for r in rows:
        item = SavedJobListItem.model_validate(r)
        item.scout = fits.get(r.id)
        if item.scout and item.job_listing.posted_at is None:
            # A bot's kept job: its posting date as the bot read it (069 A).
            item.job_listing.posted_at = item.scout.posted_at
        item.name_doubtful = r.id in doubtful
        out.append(item)
    return out


@router.get("/summary", response_model=SavedJobSummaryResponse)
async def saved_jobs_summary(
    version: str | None = Query(None, max_length=64),
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> SavedJobSummaryResponse:
    """Slim saved-job list for the browser extension, with a change check.

    Pass the ``version`` from the last response: if nothing changed, the
    answer is ``{"changed": false}`` from one aggregate query and the list is
    not read at all. Otherwise it returns the slim list and the new version.
    """
    current = await svc.saved_jobs_version(db, user.id)
    if version is not None and version == current:
        return SavedJobSummaryResponse(version=current, changed=False)
    rows = await svc.list_saved_job_summaries(db, user.id)
    return SavedJobSummaryResponse(
        version=current,
        changed=True,
        jobs=[
            SavedJobSummary(
                id=r.id,
                job_listing_id=r.job_listing_id,
                title=r.title,
                company=r.company,
                location=r.location,
                url=r.apply_url,
                applied_at=r.applied_at,
                resume_id=svc.effective_resume_id(r),
                resume_usual=bool(r.resume_usual),
                cover_letter_id=r.cover_letter_id,
                company_url=r.custom_apply_url or None,
                salary_min=r.salary_min,
                salary_max=r.salary_max,
                salary_period=r.salary_period,
                refs=posting_refs(r.title, r.description),
                currency=r.currency,
            )
            for r in rows
        ],
    )


@router.post("/", response_model=SavedJobSchema, status_code=201)
async def save_job(
    data: SavedJobCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedJobSchema:
    """The app's own Save (Find, a saved search's results, a job's page). With
    no folder named it goes in the user's default one, so the toast and the
    job's Folder line both name it. A save from Find's results is "from Find"
    unless the listing says otherwise (an email's), so "How you found it"
    shows (069 A); a person-made job saved again from its own page isn't."""
    listing = await db.get(JobListing, data.job_listing_id)
    if data.collection_id is None:
        data = data.model_copy(
            update={"collection_id": await svc.default_collection_id(db, user.id)}
        )
    origin = svc.listing_origin(listing)
    if origin is None and data.from_find:
        origin = ORIGIN_SEARCH
    sj = await svc.save_job(db, user.id, data, origin=origin)
    await db.commit()
    return SavedJobSchema.model_validate(sj)


@router.post("/manual", response_model=SavedJobSchema, status_code=201)
async def save_manual_job(
    data: ManualJobCreate,
    request: Request,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> SavedJobSchema:
    """Add a job found on an external site by URL + details (FR-004a)."""
    # Job Catcher builds from before it sent ``origin`` are told apart by where
    # the request comes from: only an extension has a chrome-extension origin.
    from_extension = request.headers.get("origin", "").startswith("chrome-extension://")
    sj = await svc.save_manual_job(
        db, user.id, data, origin=ORIGIN_EXTENSION if from_extension else None
    )
    await db.commit()
    return SavedJobSchema.model_validate(sj)


@router.post("/check", response_model=JobSavedResult)
async def check_saved(
    data: JobSavedCheck,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> JobSavedResult:
    """Is this job already in the user's tracker? Used by the extension to show
    an 'already saved' state before the user clicks. `needs_details` invites a
    passive backfill when the extension can see the full posting."""
    listing = await svc.get_saved_listing(
        db, user.id, data.title, data.company, data.location, data.url
    )
    if listing is None:
        return JobSavedResult(saved=False)
    return JobSavedResult(saved=True, needs_details=svc.listing_needs_details(listing))


@router.post("/backfill", response_model=BackfillResult)
async def backfill_details(
    data: ManualJobCreate,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> BackfillResult:
    """Passive backfill: upgrade an already-saved job's listing with the full
    details the extension captured from the actual job page. Only ever upgrades
    (longer description / filling empty fields); no-op if the job isn't saved."""
    fields = await svc.backfill_job_details(db, user.id, data)
    if fields:
        await db.commit()
    return BackfillResult(updated=bool(fields), fields=fields)


@router.post("/mark-applied", response_model=MarkAppliedResult)
async def mark_applied(
    data: MarkAppliedRequest,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> MarkAppliedResult:
    """Auto-track: the extension detected an application SUBMIT on an ATS page.
    Moves the matching saved job to Applied (sets applied_at). No match → no-op,
    unless the application said which job it is (`create`, spec 034): then
    it's saved from that and marked applied, once."""
    matched, created = await svc.track_applied(
        db, user.id, data.title, data.company, data.saved_job_id, data.create
    )
    if matched:
        await db.commit()
    return MarkAppliedResult(matched=matched, created=created)


@router.post("/move", response_model=MoveJobsOut)
async def move_saved_jobs(
    data: MoveJobsIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MoveJobsOut:
    """Select jobs → Move to… (spec 049 F): many jobs into one folder at once."""
    moved = await svc.move_saved_jobs(
        db, user.id, data.saved_job_ids, data.collection_id
    )
    await db.commit()
    return MoveJobsOut(moved=moved)


@router.post("/sync-applications", response_model=ApplicationSyncResult)
async def sync_applications(
    data: ApplicationSyncRequest,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> ApplicationSyncResult:
    """Bulk-reconcile applications the user already made on a job board (read off
    their 'My jobs' list by the extension): fuzzy-match each to a saved job and
    move it to the mapped stage, importing the rest as new tracked jobs."""
    result = await svc.sync_applications(db, user.id, data.applications)
    await db.commit()
    return result


@router.get("/{saved_job_id}/source", response_model=JobSourceOut)
async def saved_job_source(
    saved_job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobSourceOut:
    """Where this job came from: its folder, and the Scout search or the email
    that put it in My Jobs."""
    return await job_source.job_source(db, user.id, saved_job_id)


@router.get("/{saved_job_id}/history", response_model=list[StageChangeOut])
async def saved_job_history(
    saved_job_id: uuid.UUID,
    tz: str | None = Query(None, max_length=64),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Where it's been (spec 070 A): every stage move of the job, newest
    first, with when, from, to and why. ``tz`` (an IANA zone such as
    "America/Chicago") is the reader's, for the sentence's time; UTC without
    it. Only the job's owner may read it (404 otherwise)."""
    return await stage_history.history(db, saved_job_id, user.id, tz=tz)


@router.patch("/{saved_job_id}/listing", response_model=SavedJobListItem)
async def rename_listing(
    saved_job_id: uuid.UUID,
    data: ListingRename,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedJobListItem:
    """Fix (or confirm) a saved job's title, company, place or link. Only this
    user's job changes; the shared listing is never edited."""
    sj = await svc.rename_listing(db, user.id, saved_job_id, data)
    await db.commit()
    sj = await svc.get_saved_job(db, sj.id, user.id, with_description=False)
    return SavedJobListItem.model_validate(sj)


@router.post("/{saved_job_id}/posting-check", response_model=PostingCheckOut)
@_limiter.limit("6/minute;60/hour")
async def check_posting(
    request: Request,
    saved_job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PostingCheckOut:
    """Is the posting still open? Checks the job's link now (spec 070 B):
    a short fetch, its site's job API when it has one, and what it saw kept
    on the job. Limited per user: each check reaches out to a job site."""
    sj = await posting_check.check_saved_job(db, user.id, saved_job_id)
    if sj is None:
        raise HTTPException(status_code=404, detail="Saved job not found")
    return PostingCheckOut(
        posting_status=sj.posting_status or posting_check.UNKNOWN,
        posting_checked_at=sj.posting_checked_at,
        posting_closed_reason=sj.posting_closed_reason,
    )


@router.get("/{saved_job_id}/link-options", response_model=list[JobOption])
async def link_options(
    saved_job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[JobOption]:
    """The saved jobs a job made from an email could really be, likeliest first."""
    return await job_links.job_options(db, user.id, saved_job_id)


@router.post("/{saved_job_id}/link", response_model=LinkResult)
async def link_job(
    saved_job_id: uuid.UUID,
    data: LinkJobRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> LinkResult:
    """This job made from an email is really another saved job: its emails move
    there, that card moves forward if needed, and this copy is removed."""
    result = await job_links.link_job(db, user.id, saved_job_id, data.target_id)
    await db.commit()
    return result


@router.post("/{saved_job_id}/unlink", status_code=204)
async def unlink_job(
    saved_job_id: uuid.UUID,
    data: LinkUndo,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Undo a link: the copy comes back with its emails."""
    await job_links.unlink_job(db, user.id, saved_job_id, data)
    await db.commit()


@router.put("/{saved_job_id}/resume", status_code=204)
async def choose_job_resume(
    saved_job_id: uuid.UUID,
    data: JobResumeIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The résumé Job Catcher uploads and fills from for this job (spec 020).
    Job Catcher's "Filling from … · Change" and the app's job page both set it."""
    await svc.set_job_resume(db, user.id, saved_job_id, data.resume_id, data.usual)
    await db.commit()
    return Response(status_code=204)


@router.post("/{saved_job_id}/resume/document")
async def use_resume_document(
    saved_job_id: uuid.UUID,
    data: JobResumeDocumentIn,
    # Job Catcher's Write tab, with its pass or a session (spec 041).
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """A résumé tailored for this job (its document) becomes the job's own
    résumé: Job Catcher uploads it on this job's application, and only there.
    Only the user's own résumé document written for THIS job."""
    try:
        resume = await apply_resume.use_document_for_job(
            db, user, saved_job_id, data.document_id
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    await db.commit()
    return {"resume_id": str(resume.id), "filename": resume.filename}


async def _read_upload(file: UploadFile, fallback: str) -> tuple[bytes, str, str, str]:
    """An uploaded PDF or Word file (spec 042): its bytes, real type, a safe
    name and its text. 400 for an empty, too big, unsupported or unreadable
    file, in plain words."""
    content = await file.read(uploads.MAX_BYTES + 1)
    try:
        mime, name = uploads.check_upload(content, file.filename, fallback)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    try:
        text = await resume_parser.parse_resume(content, mime)
    except Exception as e:  # a broken or locked file
        raise HTTPException(
            status_code=400, detail="Couldn't open that file. Try another copy."
        ) from e
    return content, mime, name, text


@router.post("/{saved_job_id}/resume/upload", status_code=201)
async def upload_job_resume(
    saved_job_id: uuid.UUID,
    background: BackgroundTasks,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user's own résumé file for THIS job (spec 042): Job Catcher uploads
    it on this job's application. Never the usual résumé; no other job
    changes."""
    content, mime, name, text = await _read_upload(file, "Résumé")
    try:
        resume = await apply_resume.upload_for_job(
            db, user, saved_job_id, content, mime, name, text
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    await db.commit()
    # Read into its sections for autofill, like any résumé (spec 020).
    background.add_task(resume_history.read_in_background, resume.id)
    return {"resume_id": str(resume.id), "filename": resume.filename}


@router.post("/{saved_job_id}/cover-letter/upload", status_code=201)
async def upload_job_cover_letter(
    saved_job_id: uuid.UUID,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user's own cover letter file for THIS job (spec 042): Job Catcher
    attaches it as it is; its text goes in cover-letter text boxes."""
    content, mime, name, text = await _read_upload(file, "Cover letter")
    try:
        doc = await cover_letters.upload_for_job(
            db, user.id, saved_job_id, content, mime, name, text
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    await db.commit()
    return {"id": str(doc.id), "filename": doc.file_name}


@router.post("/{saved_job_id}/company-link")
async def learn_company_link(
    saved_job_id: uuid.UUID,
    data: CompanyLinkIn,
    # Job Catcher calls it, connected with its pass or a session (spec 040).
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user said this page is the job's application (spec 040, Job
    Catcher's "Is this the application for <job>? Yes"): it becomes the job's
    apply link when it names its posting (never over the user's own link)."""
    saved = await svc.learn_company_link(db, user.id, saved_job_id, data.url)
    await db.commit()
    return {"saved": saved}


@router.post("/{saved_job_id}/company-link/forget")
async def forget_company_link(
    saved_job_id: uuid.UUID,
    data: CompanyLinkIn,
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Job Catcher's "Not this job?" on a page the job learned its link from
    (spec 053): that learned link goes. A link the user set is never touched,
    nor one learned from another page."""
    forgot = await svc.forget_company_link(db, user.id, saved_job_id, data.url)
    await db.commit()
    return {"forgot": forgot}


@router.put("/{saved_job_id}/cover-letter", status_code=204)
async def choose_job_cover_letter(
    saved_job_id: uuid.UUID,
    data: JobCoverLetterIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The cover letter that goes with this job (spec 031): Job Catcher
    attaches it to a cover-letter upload box or pastes it into a cover-letter
    text box. Null = none."""
    try:
        await cover_letters.set_for_job(db, user.id, saved_job_id, data.cover_letter_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    await db.commit()
    return Response(status_code=204)


@router.post("/{saved_job_id}/cover-letter/write", status_code=201)
async def write_job_cover_letter(
    saved_job_id: uuid.UUID,
    data: CoverLetterWriteIn,
    # The app's "Write your own", and Job Catcher's Write tab with its pass
    # or a session (spec 041).
    user: User = Depends(get_user_or_pass),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """The user's own cover letter for this job (spec 040), typed or pasted:
    it becomes the job's letter, its PDF drawn like Claude's. No AI."""
    try:
        doc = await cover_letters.write_for_job(db, user.id, saved_job_id, data.text)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    await db.commit()
    return {"id": str(doc.id)}


@router.patch("/{saved_job_id}", response_model=SavedJobListItem)
async def update_saved_job(
    saved_job_id: uuid.UUID,
    data: SavedJobUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedJobListItem:
    sj = await svc.update_saved_job(db, saved_job_id, user.id, data)
    await db.commit()
    await db.refresh(sj)  # reload server-generated updated_at
    return SavedJobListItem.model_validate(sj)


@router.delete("/{saved_job_id}", status_code=204)
async def delete_saved_job(
    saved_job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await svc.delete_saved_job(db, saved_job_id, user.id)
    await db.commit()
