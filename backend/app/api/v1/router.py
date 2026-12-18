"""Aggregate all v1 API routers."""

from fastapi import APIRouter

from app.api.v1 import (
    about,
    actions,
    admin,
    admin_bugs,
    ai,
    analytics,
    answer_once,
    answers,
    apply,
    attention,
    autofill,
    boost,
    bots,
    bugs,
    collections,
    cover_letters,
    email,
    email_forward,
    essay,
    extension,
    fill_map,
    fill_records,
    fill_rules,
    jobs,
    letter_builder,
    looking_for,
    notify,
    onboarding,
    profile,
    recordings,
    resume_builder,
    resume_pieces,
    review,
    saved_jobs,
    saved_searches,
    scout,
    skill_inventory,
    skipped_sites,
    smart_boost,
    tracker,
    usage,
    users,
    work_follow_ups,
)

api_router = APIRouter(prefix="/v1")

api_router.include_router(jobs.router, prefix="/jobs", tags=["Jobs"])
api_router.include_router(saved_jobs.router, prefix="/saved-jobs", tags=["SavedJobs"])
api_router.include_router(
    saved_searches.router, prefix="/saved-searches", tags=["SavedSearches"]
)
api_router.include_router(
    collections.router, prefix="/collections", tags=["Collections"]
)
api_router.include_router(tracker.router, prefix="/pipeline-stages", tags=["Tracker"])
api_router.include_router(ai.router, prefix="/ai", tags=["AI"])
api_router.include_router(
    cover_letters.router, prefix="/cover-letters", tags=["Cover letters"]
)
api_router.include_router(
    resume_pieces.router, prefix="/resume-pieces", tags=["Résumé builder"]
)
api_router.include_router(
    resume_builder.router, prefix="/saved-jobs", tags=["Résumé builder"]
)
api_router.include_router(
    skill_inventory.router, prefix="/skill-inventory", tags=["Résumé builder"]
)
api_router.include_router(
    skill_inventory.job_router, prefix="/saved-jobs", tags=["Résumé builder"]
)
api_router.include_router(
    letter_builder.blocks_router, prefix="/letter-blocks", tags=["Résumé builder"]
)
api_router.include_router(
    letter_builder.router, prefix="/saved-jobs", tags=["Résumé builder"]
)
api_router.include_router(users.router, prefix="/users", tags=["Users"])
api_router.include_router(smart_boost.router, prefix="/me", tags=["Smart boost"])
api_router.include_router(looking_for.router, prefix="/users", tags=["Users"])
api_router.include_router(profile.router, prefix="/profile", tags=["Career profile"])
api_router.include_router(boost.router, prefix="/boost", tags=["Smart boost"])
# One sealed AI pass per page (071 C); the retired suggestions (spec 060 B).
api_router.include_router(answers.router, prefix="/answers", tags=["Smart boost"])
api_router.include_router(answer_once.router, prefix="/answers", tags=["Answer once"])
api_router.include_router(admin.router, prefix="/admin", tags=["Admin"])
api_router.include_router(
    admin_bugs.router, prefix="/admin/bugs", tags=["Bugs & ideas"]
)
api_router.include_router(bugs.router, prefix="/bugs", tags=["Bugs & ideas"])
api_router.include_router(
    recordings.router, prefix="/recordings", tags=["Saved test pages"]
)
api_router.include_router(
    recordings.admin_router, prefix="/admin/recordings", tags=["Saved test pages"]
)
api_router.include_router(analytics.router, prefix="/analytics", tags=["Analytics"])
api_router.include_router(email.router, prefix="/email", tags=["Email"])
# Forward your job emails (spec 070): the address and the mail service's POST.
api_router.include_router(email_forward.router, prefix="/email", tags=["Email"])
api_router.include_router(attention.router, prefix="/attention", tags=["Attention"])
api_router.include_router(scout.router, prefix="/scout", tags=["Scout"])
api_router.include_router(bots.router, prefix="/bots", tags=["Job Bots"])
api_router.include_router(about.router, prefix="/about", tags=["About"])
api_router.include_router(fill_rules.router, prefix="/fill-rules", tags=["Job Catcher"])
api_router.include_router(fill_map.router, prefix="/fill-map", tags=["Job Catcher"])
api_router.include_router(notify.router, prefix="/notify", tags=["Morning summary"])
api_router.include_router(actions.router, prefix="/actions", tags=["Assistant"])
api_router.include_router(
    skipped_sites.router, prefix="/skipped-sites", tags=["Sites to skip"]
)
api_router.include_router(autofill.router, prefix="/autofill", tags=["Autofill"])
api_router.include_router(extension.router, prefix="/extension", tags=["Job Catcher"])
# Fill records (spec 060): what happened to every box on a Fill press.
api_router.include_router(
    fill_records.router, prefix="/extension", tags=["Job Catcher"]
)
api_router.include_router(onboarding.router, tags=["Onboarding"])
api_router.include_router(usage.router, tags=["Usage"])
api_router.include_router(apply.router, prefix="/apply", tags=["Apply with Claude"])
api_router.include_router(
    apply.facts_router, prefix="/profile-facts", tags=["Apply with Claude"]
)
# Answers kept per past job (spec 085 part C).
api_router.include_router(work_follow_ups.router, prefix="/autofill", tags=["Autofill"])
# "Write it for me": essay drafts (spec 086 B).
api_router.include_router(essay.router, prefix="/answers", tags=["Smart boost"])
api_router.include_router(review.router, prefix="/review", tags=["Job Catcher"])
