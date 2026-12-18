"""Job Catcher's pass opens only what Job Catcher does (spec 019, security).

Every route is app-session only unless it opts in with ``get_user_or_pass``.
This test walks the whole route table, so a new route that quietly accepts a
pass fails here until it's added to the allowlist on purpose.
"""

import hashlib
import secrets

import pytest
from fastapi.routing import APIRoute
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.main import app
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.extension import ExtensionToken
from app.models.user import User

# Every (method, path) Job Catcher's background or panel calls. Keep in step
# with extension/src and extension/panel (grep "/v1/").
PASS_ROUTES = {
    ("GET", "/v1/users/me"),
    ("PATCH", "/v1/users/me/claude-project"),
    ("GET", "/v1/users/me/application-profile"),
    ("PUT", "/v1/users/me/application-profile"),
    ("PUT", "/v1/users/me/custom-answers"),
    ("POST", "/v1/users/me/custom-answers/used"),
    ("DELETE", "/v1/users/me/custom-answers/{question_key:path}"),
    ("GET", "/v1/saved-jobs/"),
    ("GET", "/v1/saved-jobs/summary"),
    ("POST", "/v1/saved-jobs/manual"),
    # The folders the save card's "Save to" lists (spec 060): read only.
    ("GET", "/v1/collections/"),
    ("POST", "/v1/saved-jobs/check"),
    ("POST", "/v1/saved-jobs/backfill"),
    ("POST", "/v1/saved-jobs/mark-applied"),
    ("POST", "/v1/saved-jobs/sync-applications"),
    # The job's company link, from the user's Yes in the panel (spec 040).
    ("POST", "/v1/saved-jobs/{saved_job_id}/company-link"),
    # "Not this job?" undoes a link learned from that page (spec 053).
    ("POST", "/v1/saved-jobs/{saved_job_id}/company-link/forget"),
    # A cover letter the user wrote in Job Catcher's Write tab (spec 041).
    ("POST", "/v1/saved-jobs/{saved_job_id}/cover-letter/write"),
    # A résumé tailored in Job Catcher's Write tab becomes the job's (spec 041).
    ("POST", "/v1/saved-jobs/{saved_job_id}/resume/document"),
    # The career profile (spec 083): the same answers Job Catcher already
    # reads and writes through application-profile and custom-answers, as
    # one store. Job Catcher moves to these in step 2; the catalog is public
    # to it either way.
    ("GET", "/v1/profile"),
    ("GET", "/v1/profile/catalog"),
    ("GET", "/v1/profile/search"),
    ("GET", "/v1/profile/fields/{field_key}"),
    ("PUT", "/v1/profile/fields/{field_key}"),
    ("DELETE", "/v1/profile/fields/{field_key}"),
    ("POST", "/v1/profile/answers/{answer_id}/confirm"),
    ("POST", "/v1/profile/history/{history_id}/restore"),
    ("POST", "/v1/profile/used"),
    ("POST", "/v1/profile/wordings"),
    ("PATCH", "/v1/profile/wordings/{wording_id}"),
    ("DELETE", "/v1/profile/wordings/{wording_id}"),
    ("POST", "/v1/profile/custom-fields"),
    ("POST", "/v1/profile/custom-fields/{key}/merge"),
    ("POST", "/v1/profile/resolve"),
    # Spec 084: Job Catcher's exact-match index and its batch save of new
    # questions typed on a form.
    ("GET", "/v1/profile/match-index"),
    ("POST", "/v1/profile/form-answers"),
    # Spec 084 PR 4: one shadow report per page (never a value).
    ("POST", "/v1/profile/matcher-shadow"),
    ("GET", "/v1/profile/needs-look"),
    ("POST", "/v1/profile/needs-look/{answer_id}"),
    ("GET", "/v1/profile/import-summary"),
    ("GET", "/v1/autofill/bundle"),
    # A past job's follow-up answered on its card (spec 085 C).
    ("PUT", "/v1/autofill/work-follow-ups"),
    ("POST", "/v1/autofill/taught"),
    ("GET", "/v1/autofill/taught"),
    ("DELETE", "/v1/autofill/taught/{taught_id}"),
    ("GET", "/v1/autofill/resumes/{resume_id}/details"),
    ("POST", "/v1/autofill/resumes/{resume_id}/read"),
    ("POST", "/v1/autofill/promoted"),
    ("GET", "/v1/autofill/resumes/{resume_id}/file"),
    # The job's cover letter, for Job Catcher to attach or paste (spec 031).
    ("GET", "/v1/autofill/cover-letters/{letter_id}"),
    ("PUT", "/v1/saved-jobs/{saved_job_id}/resume"),
    ("GET", "/v1/ai/resumes"),
    ("GET", "/v1/ai/resumes/active/file"),
    ("POST", "/v1/ai/prompt"),
    # Quick-card suggestions from the user's own answers (spec 060 B).
    ("POST", "/v1/answers/suggest"),
    # One sealed AI pass per page (071 C).
    ("POST", "/v1/answers/fill-assist"),
    # "Write it for me" (spec 086 B): a draft, the text used, and the switch.
    ("POST", "/v1/answers/essay-draft"),
    ("POST", "/v1/answers/essay-used"),
    ("GET", "/v1/answers/essay/switch"),
    # "Use AI" on any question and the résumé help (spec 087 US8/US9).
    ("POST", "/v1/answers/ai-answer"),
    ("POST", "/v1/answers/history-help"),
    # Whether "Review this application" is on for this user (086 C): read only.
    ("GET", "/v1/review/switch"),
    # Answer once (spec 086 A): a page's open boxes, and what a pair means.
    ("POST", "/v1/answers/answer-once"),
    ("POST", "/v1/answers/answer-once/ai"),
    ("POST", "/v1/answers/answer-once/verdict"),
    # What Job Catcher read back from the page (087 PR 4): an edit after a
    # fill, a typed answer (a soft link), the user's tap on "Use this new
    # answer everywhere?".
    ("POST", "/v1/answers/answer-once/edited"),
    ("POST", "/v1/answers/answer-once/typed"),
    ("POST", "/v1/answers/answer-once/update-answer"),
    # AI page mapping (spec 087 PR 6): a page's outline (labels and choices
    # only), and what the user said about a map card.
    ("POST", "/v1/fill-map"),
    ("POST", "/v1/fill-map/confirm"),
    ("POST", "/v1/fill-map/reject"),
    ("POST", "/v1/fill-map/failed"),
    # What happened to every box on a Fill press: ids and counts, never a
    # value (spec 060).
    ("POST", "/v1/extension/fill-records"),
    # Which profile answer a question asked for: hashes and ids only (072 D4).
    ("POST", "/v1/fill-rules/votes"),
    ("POST", "/v1/ai/work-history"),
    ("POST", "/v1/ai/documents/manual"),
    ("POST", "/v1/ai/generate"),
    ("GET", "/v1/ai/documents/{doc_id}/pdf"),
    ("GET", "/v1/scout/runs/active"),
    ("POST", "/v1/scout/captures"),
    ("GET", "/v1/apply/active"),
    ("POST", "/v1/apply/requests/{request_id}/claim"),
    ("POST", "/v1/apply/requests/{request_id}/photo"),
    ("POST", "/v1/apply/requests/{request_id}/result"),
    ("POST", "/v1/apply/runs/{run_id}/event"),
    ("POST", "/v1/apply/runs/{run_id}/live"),
    # Job Catcher's step reports on an Apply for me run (spec 045).
    ("POST", "/v1/apply/runs/{run_id}/step-report"),
    # What happened to the user's fixes, and the tab waiting to show (0.55.1).
    ("POST", "/v1/apply/runs/{run_id}/fill-results"),
    # Job Catcher's board searches for a job bot (spec 046, work orders).
    ("GET", "/v1/bots/work"),
    # Is a search still going? (closes Job Catcher's tab after a Stop, 0.55.1)
    ("GET", "/v1/bots/work/{order_id}"),
    ("POST", "/v1/bots/work/{order_id}/rows"),
    ("POST", "/v1/bots/work/{order_id}/posting"),
    ("POST", "/v1/bots/work/{order_id}/problem"),
    ("POST", "/v1/bots/work/{order_id}/done"),
    # The bot card's Stop and Continue after a site check (046 C).
    ("POST", "/v1/bots/runs/{run_id}/stop"),
    ("POST", "/v1/bots/health/{site}/continue"),
    ("POST", "/v1/extension/hello"),
    # Job Catcher's own failures, kept with no user (spec 032).
    ("POST", "/v1/bugs/caught"),
    # Anyone's "Report a problem" from Job Catcher (spec 044).
    ("POST", "/v1/bugs/report"),
    # "Save this page for testing" from Job Catcher (spec 053).
    ("POST", "/v1/recordings"),
    # The owner's "Report a problem here": a report and its picture. The
    # route itself still refuses anyone but the owner (spec 032).
    ("POST", "/v1/admin/bugs"),
    ("POST", "/v1/admin/bugs/{report_id}/shots"),
    ("DELETE", "/v1/extension/tokens/current"),
}


def _uses(dependant, fn) -> bool:
    return any(d.call is fn or _uses(d, fn) for d in dependant.dependencies)


def _all_routes():
    """Every API route with its full path (FastAPI 0.140 wraps included
    routers; their effective contexts carry the prefixed path)."""
    for route in app.routes:
        if isinstance(route, APIRoute):
            yield route.path, route.methods, route.dependant
        elif hasattr(route, "effective_route_contexts"):
            for ctx in route.effective_route_contexts():
                yield ctx.path, ctx.methods, ctx.dependant


def test_the_route_walk_sees_the_api():
    paths = {path for path, _m, _d in _all_routes()}
    assert "/v1/users/me/export" in paths and len(paths) > 100


def test_only_the_allowlisted_routes_accept_a_pass():
    accepting = set()
    for path, methods, dependant in _all_routes():
        if _uses(dependant, get_user_or_pass):
            accepting |= {(m, path) for m in methods}
    assert accepting == PASS_ROUTES


def test_no_route_uses_both():
    for path, _methods, dependant in _all_routes():
        both = _uses(dependant, get_user_or_pass) and _uses(dependant, get_current_user)
        assert not both, path


async def _a_pass(db: AsyncSession, user: User) -> str:
    token = "jcx_" + secrets.token_urlsafe(32)
    db.add(
        ExtensionToken(
            user_id=user.id, token_hash=hashlib.sha256(token.encode()).hexdigest()
        )
    )
    await db.commit()
    return token


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("DELETE", "/v1/users/me"),
        ("GET", "/v1/users/me/export"),
        ("PATCH", "/v1/users/me"),
        ("GET", "/v1/admin/stats"),
        ("GET", "/v1/admin/users"),
        ("GET", "/v1/email/account"),
        ("POST", "/v1/email/connect"),
        ("GET", "/v1/extension/tokens"),
        ("POST", "/v1/extension/connect/approve"),
    ],
)
async def test_a_pass_is_refused_for_account_admin_email_and_connections(
    anon_client: AsyncClient,
    db_session: AsyncSession,
    admin_user: User,
    method: str,
    path: str,
):
    """Even the owner's own pass can't delete, export, administer, connect
    email or manage Job Catcher connections."""
    token = await _a_pass(db_session, admin_user)
    kwargs = {"json": {}} if method in ("POST", "PATCH") else {}
    r = await anon_client.request(
        method, path, headers={"Authorization": f"Bearer {token}"}, **kwargs
    )
    assert r.status_code == 401, (path, r.status_code, r.text)
    assert "Job Enhancer app" in r.text


@pytest.mark.asyncio
async def test_a_pass_works_on_job_catcher_routes(
    anon_client: AsyncClient, db_session: AsyncSession, test_user: User
):
    token = await _a_pass(db_session, test_user)
    auth = {"Authorization": f"Bearer {token}"}
    assert (await anon_client.get("/v1/users/me", headers=auth)).status_code == 200
    assert (
        await anon_client.get("/v1/saved-jobs/summary", headers=auth)
    ).status_code == 200
    # The folders are read with a pass ("Save to", spec 060), never changed.
    assert (await anon_client.get("/v1/collections/", headers=auth)).status_code == 200
    made = await anon_client.post(
        "/v1/collections/", json={"name": "Apply next"}, headers=auth
    )
    assert made.status_code == 401
    r = await anon_client.patch(
        "/v1/users/me/claude-project",
        json={"claude_project_url": "https://claude.ai/project/abc"},
        headers=auth,
    )
    assert r.status_code == 200
    assert r.json()["claude_project_url"] == "https://claude.ai/project/abc"
    for bad_url in (
        "javascript:alert(1)",
        "https://evil.example/project",
        "http://claude.ai/project/x",
        "https://claude.ai.evil.example/",
        "https://claude.ai/ x",
    ):
        bad = await anon_client.patch(
            "/v1/users/me/claude-project",
            json={"claude_project_url": bad_url},
            headers=auth,
        )
        assert bad.status_code == 422, bad_url
    cleared = await anon_client.patch(
        "/v1/users/me/claude-project", json={"claude_project_url": ""}, headers=auth
    )
    assert cleared.json()["claude_project_url"] is None


@pytest.mark.asyncio
async def test_the_apps_own_settings_take_only_claude_links(client: AsyncClient):
    ok = await client.patch(
        "/v1/users/me", json={"claude_project_url": "https://claude.ai/project/abc"}
    )
    assert ok.status_code == 200
    bad = await client.patch(
        "/v1/users/me", json={"claude_project_url": "https://evil.example/x"}
    )
    assert bad.status_code == 422
