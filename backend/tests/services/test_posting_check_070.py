"""Is the posting still open? (spec 070 B) — the classifier, per site.

Fixtures in tests/fixtures/posting_check/ are small invented pages and API
answers modelled on each site's real structure (checked 2026-12-10); no real
company data. No test here reaches the network: ``get`` is a fake, and the
fetch layer runs on httpx's MockTransport with DNS swapped out.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import SavedJob
from app.services import posting_check as pc
from app.services.bots.local import fetch as safe

FIX = Path(__file__).resolve().parents[1] / "fixtures" / "posting_check"


def fx(name: str) -> str:
    return (FIX / name).read_text(encoding="utf-8")


def ans(
    url: str, status: int, body: str = "", headers: dict | None = None
) -> pc.Answer:
    return pc.Answer(url=url, status=status, text=body, headers=headers or {})


class FakeGet:
    """Answers by URL; records every URL asked for."""

    def __init__(self, answers: dict[str, pc.Answer | Exception]):
        self.answers = answers
        self.asked: list[str] = []

    async def __call__(self, url: str, accept: str) -> pc.Answer:
        self.asked.append(url)
        got = self.answers.get(url)
        if got is None:
            raise AssertionError(f"unexpected fetch: {url}")
        if isinstance(got, Exception):
            raise got
        return got


# --------------------------------------------------------------------------- #
# Which site, and its API address
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "url,site",
    [
        ("https://www.linkedin.com/jobs/view/123456789/", "linkedin"),
        ("https://careers-northwind.icims.com/jobs/12345/example-analyst/job", "icims"),
        ("https://northwind.wd5.myworkdayjobs.com/Careers/job/X/Y_R1", "workday"),
        (
            "https://job-boards.greenhouse.io/northwindexample/jobs/4000001",
            "greenhouse",
        ),
        (
            "https://jobs.lever.co/northwind-example/11111111-2222-4333-8444-555555555555",
            "lever",
        ),
        (
            "https://jobs.ashbyhq.com/northwind/11111111-2222-4333-8444-555555555555",
            "ashby",
        ),
        (
            "https://jobs.smartrecruiters.com/NorthwindExample/744000012345678-x",
            "smartrecruiters",
        ),
        ("https://apply.workable.com/northwind/j/ABC123DEF4/", "workable"),
        ("https://careers.example.org/jobs/1", None),
        ("https://notlinkedin.com/jobs/1", None),
    ],
)
def test_site_of(url, site):
    assert pc.site_of(url) == site


@pytest.mark.parametrize(
    "url,api",
    [
        (
            "https://boards.greenhouse.io/northwindexample/jobs/4000001",
            "https://boards-api.greenhouse.io/v1/boards/northwindexample/jobs/4000001",
        ),
        (
            "https://job-boards.greenhouse.io/northwindexample/jobs/4000001?gh_src=x",
            "https://boards-api.greenhouse.io/v1/boards/northwindexample/jobs/4000001",
        ),
        (
            "https://boards.greenhouse.io/embed/job_app?for=northwindexample&token=4000001",
            "https://boards-api.greenhouse.io/v1/boards/northwindexample/jobs/4000001",
        ),
        (
            "https://job-boards.eu.greenhouse.io/northwindexample/jobs/4000001",
            "https://boards-api.eu.greenhouse.io/v1/boards/northwindexample/jobs/4000001",
        ),
        (
            "https://jobs.lever.co/northwind-example/11111111-2222-4333-8444-555555555555/apply",
            "https://api.lever.co/v0/postings/northwind-example/11111111-2222-4333-8444-555555555555",
        ),
        (
            "https://jobs.smartrecruiters.com/NorthwindExample/744000012345678-example-coordinator",
            "https://api.smartrecruiters.com/v1/companies/NorthwindExample/postings/744000012345678",
        ),
        (
            "https://apply.workable.com/northwind/j/ABC123DEF4/",
            "https://apply.workable.com/api/v1/accounts/northwind/jobs/ABC123DEF4",
        ),
        (
            "https://northwind.wd5.myworkdayjobs.com/en-US/Careers/job/Springfield-IL/Example-Analyst_R0001234",
            "https://northwind.wd5.myworkdayjobs.com/wday/cxs/northwind/Careers/job/Springfield-IL/Example-Analyst_R0001234",
        ),
        (
            "https://northwind.wd5.myworkdayjobs.com/Careers/job/Springfield-IL/Example-Analyst_R0001234/apply",
            "https://northwind.wd5.myworkdayjobs.com/wday/cxs/northwind/Careers/job/Springfield-IL/Example-Analyst_R0001234",
        ),
        # Links the API can't read: the page is read instead.
        ("https://northwind.wd5.myworkdayjobs.com/Careers", None),
        ("https://job-boards.greenhouse.io/northwindexample", None),
        (
            "https://jobs.ashbyhq.com/northwind/11111111-2222-4333-8444-555555555555",
            None,
        ),
        ("https://careers-northwind.icims.com/jobs/12345/example-analyst/job", None),
        ("https://www.example.org/careers?gh_jid=4000001", None),
    ],
)
def test_api_url(url, api):
    assert pc.api_url(url) == api


# --------------------------------------------------------------------------- #
# Each site: open and closed
# --------------------------------------------------------------------------- #
ICIMS = "https://careers-northwind.icims.com/jobs/12345/example-analyst/job"
WD = "https://northwind.wd5.myworkdayjobs.com/Careers/job/Springfield-IL/Example-Analyst_R0001234"
WD_API = pc.api_url(WD)
GH = "https://job-boards.greenhouse.io/northwindexample/jobs/4000001"
GH_API = pc.api_url(GH)
LEVER = "https://jobs.lever.co/northwind-example/11111111-2222-4333-8444-555555555555"
LEVER_API = pc.api_url(LEVER)
ASHBY = "https://jobs.ashbyhq.com/northwind/11111111-2222-4333-8444-555555555555"
SR = "https://jobs.smartrecruiters.com/NorthwindExample/744000012345678-example-coordinator"
SR_API = pc.api_url(SR)
WK = "https://apply.workable.com/northwind/j/ABC123DEF4/"
WK_API = pc.api_url(WK)


async def test_icims_open():
    get = FakeGet({ICIMS: ans(ICIMS, 200, fx("icims_open.html"))})
    v = await pc.check_url(ICIMS, get=get)
    assert v.status == pc.OPEN


async def test_icims_closed_by_its_words():
    get = FakeGet({ICIMS: ans(ICIMS, 200, fx("icims_closed.html"))})
    v = await pc.check_url(ICIMS, get=get)
    assert v.status == pc.CLOSED
    assert "The requested job could not be found" in v.reason


async def test_icims_closed_by_not_found_address():
    final = "https://careers-northwind.icims.com/jobs/search?ss=1&notFound=1"
    v = pc.classify_page(
        ICIMS, ans(final, 200, "<html><body>Search jobs</body></html>")
    )
    assert v.status == pc.CLOSED and "notFound=1" in v.reason


async def test_icims_robot_check_is_unknown_never_closed():
    get = FakeGet(
        {
            ICIMS: ans(
                ICIMS, 405, fx("icims_wall.html"), {"x-amzn-waf-action": "captcha"}
            )
        }
    )
    v = await pc.check_url(ICIMS, get=get)
    assert v.status == pc.UNKNOWN and "robot" in v.reason


async def test_workday_api_open_and_closed():
    get = FakeGet({WD_API: ans(WD_API, 200, fx("workday_cxs_open.json"))})
    assert (await pc.check_url(WD, get=get)).status == pc.OPEN
    assert get.asked == [WD_API]  # the API answered: the page isn't fetched
    get = FakeGet({WD_API: ans(WD_API, 404, fx("workday_cxs_closed.json"))})
    v = await pc.check_url(WD, get=get)
    assert v.status == pc.CLOSED and "Workday" in v.reason and "404" in v.reason


async def test_workday_api_down_reads_the_page():
    shell = FakeGet(
        {
            WD_API: ans(WD_API, 500, "oops"),
            WD: ans(WD, 200, fx("workday_page_shell.html")),
        }
    )
    # The same empty shell for a live and a gone posting: can't tell.
    assert (await pc.check_url(WD, get=shell)).status == pc.UNKNOWN
    live = FakeGet(
        {
            WD_API: pc.FetchFailed("timed out"),
            WD: ans(WD, 200, fx("workday_page_open.html")),
        }
    )
    assert (await pc.check_url(WD, get=live)).status == pc.OPEN


async def test_greenhouse_api():
    get = FakeGet({GH_API: ans(GH_API, 200, fx("greenhouse_api_open.json"))})
    assert (await pc.check_url(GH, get=get)).status == pc.OPEN
    get = FakeGet({GH_API: ans(GH_API, 404, fx("greenhouse_api_closed.json"))})
    v = await pc.check_url(GH, get=get)
    assert v.status == pc.CLOSED and "Job not found" in v.reason


def test_greenhouse_board_error_redirect_is_closed():
    final = "https://job-boards.greenhouse.io/northwindexample?error=true"
    v = pc.classify_page(GH, ans(final, 200, "<html><body>Open roles</body></html>"))
    assert v.status == pc.CLOSED and "error=true" in v.reason


async def test_lever_api_and_page():
    get = FakeGet({LEVER_API: ans(LEVER_API, 200, fx("lever_api_open.json"))})
    assert (await pc.check_url(LEVER, get=get)).status == pc.OPEN
    get = FakeGet({LEVER_API: ans(LEVER_API, 404, fx("lever_api_closed.json"))})
    v = await pc.check_url(LEVER, get=get)
    assert v.status == pc.CLOSED and "Document not found" in v.reason
    page = pc.classify_page(LEVER, ans(LEVER, 404, fx("lever_closed.html")))
    assert page.status == pc.CLOSED and "might have closed" in page.reason


async def test_ashby():
    get = FakeGet({ASHBY: ans(ASHBY, 200, fx("ashby_open.html"))})
    assert (await pc.check_url(ASHBY, get=get)).status == pc.OPEN
    get = FakeGet({ASHBY: ans(ASHBY, 404, fx("ashby_closed.html"))})
    v = await pc.check_url(ASHBY, get=get)
    assert v.status == pc.CLOSED and "404" in v.reason


async def test_smartrecruiters_api():
    get = FakeGet({SR_API: ans(SR_API, 200, fx("smartrecruiters_api_open.json"))})
    assert (await pc.check_url(SR, get=get)).status == pc.OPEN
    get = FakeGet({SR_API: ans(SR_API, 404, fx("smartrecruiters_api_closed.json"))})
    v = await pc.check_url(SR, get=get)
    assert v.status == pc.CLOSED and "Resource not found" in v.reason
    assert "MDC" not in v.reason


async def test_workable_api_and_redirect():
    get = FakeGet({WK_API: ans(WK_API, 200, fx("workable_api_open.json"))})
    assert (await pc.check_url(WK, get=get)).status == pc.OPEN
    get = FakeGet({WK_API: ans(WK_API, 404, fx("workable_api_closed.txt"))})
    assert (await pc.check_url(WK, get=get)).status == pc.CLOSED
    # The ACCOUNT is gone (a plain "Not Found"): not proof about the job,
    # the page is read; Workable sends it to /oops.
    get = FakeGet(
        {
            WK_API: ans(WK_API, 404, fx("workable_api_no_account.txt")),
            WK: ans("https://apply.workable.com/oops", 200, "<title>Workable</title>"),
        }
    )
    assert (await pc.check_url(WK, get=get)).status != pc.CLOSED
    final = "https://apply.workable.com/northwind/?not_found=true"
    assert pc.classify_page(WK, ans(final, 200, "<html></html>")).status == pc.CLOSED


async def test_linkedin_is_never_fetched_or_closed():
    get = FakeGet({})
    v = await pc.check_url("https://www.linkedin.com/jobs/view/123456789/", get=get)
    assert v.status == pc.UNKNOWN and "sign-in" in v.reason
    assert get.asked == []


# --------------------------------------------------------------------------- #
# Any other site: conservative
# --------------------------------------------------------------------------- #
OTHER = "https://careers.harbor-example.org/jobs/88123-example-bookkeeper"


def test_generic_open_page_mentioning_a_deadline_stays_open():
    v = pc.classify_page(OTHER, ans(OTHER, 200, fx("generic_open.html")))
    assert v.status == pc.OPEN


def test_generic_short_filled_page_is_closed():
    v = pc.classify_page(OTHER, ans(OTHER, 200, fx("generic_closed.html")))
    assert v.status == pc.CLOSED and "has been filled" in v.reason


def test_generic_404_without_words_is_unknown_but_410_is_closed():
    assert (
        pc.classify_page(OTHER, ans(OTHER, 404, fx("generic_404.html"))).status
        == pc.UNKNOWN
    )
    assert pc.classify_page(OTHER, ans(OTHER, 410, "")).status == pc.CLOSED


def test_generic_404_saying_the_job_is_gone_is_closed():
    body = "<h1>Sorry</h1><p>The job you are looking for is no longer available.</p>"
    v = pc.classify_page(OTHER, ans(OTHER, 404, body))
    assert v.status == pc.CLOSED


@pytest.mark.parametrize("status", [401, 403, 429])
def test_walls_and_limits_are_unknown(status):
    assert (
        pc.classify_page(OTHER, ans(OTHER, status, fx("generic_closed.html"))).status
        == pc.UNKNOWN
    )


def test_cloudflare_challenge_is_unknown():
    body = (
        "<html><head><title>Just a moment...</title></head><body>Checking</body></html>"
    )
    assert pc.classify_page(OTHER, ans(OTHER, 200, body)).status == pc.UNKNOWN


def test_server_error_is_unknown():
    assert pc.classify_page(OTHER, ans(OTHER, 503, "")).status == pc.UNKNOWN


def test_sent_to_a_page_that_no_longer_names_the_posting_is_unknown():
    home = "https://careers.harbor-example.org/"
    v = pc.classify_page(OTHER, ans(home, 200, fx("generic_open.html")))
    assert v.status == pc.UNKNOWN


async def test_network_failure_and_no_link_are_unknown():
    get = FakeGet({OTHER: pc.FetchFailed("timed out")})
    v = await pc.check_url(OTHER, get=get)
    assert v.status == pc.UNKNOWN and "timed out" in v.reason
    assert (
        await pc.check_url("mailto:jobs@example.org", get=FakeGet({}))
    ).status == pc.UNKNOWN
    assert (await pc.check_url(None, get=FakeGet({}))).status == pc.UNKNOWN


async def test_odd_failure_never_raises():
    get = FakeGet({OTHER: RuntimeError("boom")})
    assert (await pc.check_url(OTHER, get=get)).status == pc.UNKNOWN


# --------------------------------------------------------------------------- #
# Fetching: SSRF rules, redirects, the 1 MB cap (MockTransport, no network)
# --------------------------------------------------------------------------- #
@pytest.fixture
def dns(monkeypatch):
    table = {
        "careers.harbor-example.org": ["93.184.216.34"],
        "jobs.harbor-example.org": ["93.184.216.35"],
        "inside.harbor-example.org": ["10.0.0.5"],
    }

    async def resolve(host):
        return table.get(host, [])

    monkeypatch.setattr(safe, "resolve", resolve)
    return table


def _mock(monkeypatch, handler):
    monkeypatch.setattr(
        pc, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )


async def test_fetch_follows_redirects_with_a_browser_name(monkeypatch, dns):
    seen = []

    def handler(req: httpx.Request):
        seen.append((req.headers["host"], req.url.path, req.headers["user-agent"]))
        if req.headers["host"] == "careers.harbor-example.org":
            return httpx.Response(
                302, headers={"location": "https://jobs.harbor-example.org/j/88123"}
            )
        return httpx.Response(200, text="<h1>Example Bookkeeper</h1>")

    _mock(monkeypatch, handler)
    got = await pc.fetch(OTHER, "text/html")
    assert got.status == 200 and got.url == "https://jobs.harbor-example.org/j/88123"
    assert [s[0] for s in seen] == [
        "careers.harbor-example.org",
        "jobs.harbor-example.org",
    ]
    assert all(s[2].startswith("Mozilla/5.0") for s in seen)


async def test_fetch_never_opens_an_inside_address(monkeypatch, dns):
    def handler(req):
        return httpx.Response(
            302, headers={"location": "https://inside.harbor-example.org/admin"}
        )

    _mock(monkeypatch, handler)
    with pytest.raises(pc.FetchFailed):
        await pc.fetch(OTHER, "text/html")
    with pytest.raises(pc.FetchFailed):
        await pc.fetch("http://127.0.0.1/jobs/1", "text/html")
    v = await pc.check_url("http://169.254.169.254/latest/meta-data")
    assert v.status == pc.UNKNOWN


async def test_fetch_reads_at_most_1_mb(monkeypatch, dns):
    big = b"a" * (pc.MAX_BYTES + 500_000)
    _mock(monkeypatch, lambda req: httpx.Response(200, content=big))
    got = await pc.fetch(OTHER, "text/html")
    assert len(got.text) == pc.MAX_BYTES


# --------------------------------------------------------------------------- #
# Saved jobs: who is still to apply, and the scheduled batch
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "stage,applied,want",
    [
        ("Saved", None, True),
        ("Apply later", None, True),
        (None, None, True),
        ("Applied", None, False),
        ("Phone screen", None, False),
        ("Rejected", None, False),
        ("Saved", datetime(2026, 12, 1, tzinfo=UTC), False),
    ],
)
def test_still_to_apply(stage, applied, want):
    assert pc.still_to_apply(stage, applied) is want


async def _job(db, user, url, *, stage="Saved", **kw) -> SavedJob:
    n = uuid.uuid4().hex[:8]
    listing = JobListing(
        external_id=f"t-{n}",
        source="manual",
        title=f"Example role {n}",
        company="Northwind Example",
        location="Springfield, IL",
        apply_url=url,
        content_hash=n * 8,
        company_normalized="northwind example",
        title_normalized=f"example role {n}",
    )
    db.add(listing)
    await db.flush()
    stage_id = await db.scalar(
        select(PipelineStage.id).where(
            PipelineStage.user_id == user.id, PipelineStage.name == stage
        )
    )
    sj = SavedJob(
        user_id=user.id, job_listing_id=listing.id, pipeline_stage_id=stage_id, **kw
    )
    db.add(sj)
    await db.commit()
    return sj


async def test_check_due_checks_only_jobs_still_to_apply_once_a_day(
    engine, db_session, test_user
):
    now = datetime.now(UTC)
    gone = await _job(db_session, test_user, ICIMS)
    fresh = await _job(
        db_session,
        test_user,
        GH,
        posting_status="open",
        posting_checked_at=now - timedelta(hours=2),
    )
    stale = await _job(
        db_session,
        test_user,
        GH,
        posting_status="open",
        posting_checked_at=now - timedelta(hours=30),
    )
    applied = await _job(db_session, test_user, ASHBY, stage="Applied")
    archived = await _job(db_session, test_user, ASHBY, is_archived=True)
    no_link = await _job(db_session, test_user, "mailto:jobs@example.org")

    get = FakeGet(
        {
            ICIMS: ans(ICIMS, 200, fx("icims_closed.html")),
            GH_API: ans(GH_API, 200, fx("greenhouse_api_open.json")),
        }
    )
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    assert await pc.check_due(maker, get=get) == 2
    assert sorted(get.asked) == sorted([ICIMS, GH_API])

    async with maker() as db:
        rows = {sj.id: sj for sj in (await db.execute(select(SavedJob))).scalars()}
    assert rows[gone.id].posting_status == pc.CLOSED
    assert "could not be found" in rows[gone.id].posting_closed_reason
    assert rows[stale.id].posting_status == pc.OPEN
    assert rows[stale.id].posting_checked_at.replace(tzinfo=UTC) > now - timedelta(
        minutes=1
    )
    assert rows[fresh.id].posting_checked_at.replace(tzinfo=UTC) < now - timedelta(
        hours=1
    )
    for skipped in (applied, archived, no_link):
        assert rows[skipped.id].posting_status is None

    # Run again straight away: nothing is due.
    assert await pc.check_due(maker, get=FakeGet({})) == 0


async def test_check_due_respects_its_batch(engine, db_session, test_user):
    for _ in range(4):
        await _job(db_session, test_user, ASHBY)
    get = FakeGet({ASHBY: ans(ASHBY, 200, fx("ashby_open.html"))})
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    assert await pc.check_due(maker, limit=3, get=get) == 3


async def test_an_api_behind_a_robot_gate_is_unknown_and_the_page_is_not_tried():
    # Workday's cxs sits behind Cloudflare, which answers a server's request
    # with 429 (checked 2026-12-10): never closed, and no second request.
    get = FakeGet({WD_API: ans(WD_API, 429, "<html><title></title></html>")})
    v = await pc.check_url(WD, get=get)
    assert v.status == pc.UNKNOWN and "429" in v.reason
    assert get.asked == [WD_API]


def test_names_ending_in_s_read_right():
    got = ans(SR_API, 404, fx("smartrecruiters_api_closed.json"))
    assert pc.classify_api(SR, got).reason.startswith("SmartRecruiters' job API")
    assert pc.classify_api(GH, ans(GH_API, 200, "{}")).reason.startswith("Greenhouse's")


# --------------------------------------------------------------------------- #
# Review fixes (PR #199)
# --------------------------------------------------------------------------- #
async def test_ineligible_rows_never_block_the_queue(engine, db_session, test_user):
    """101 never-checked rows the batch skips (an interview stage with no
    applied date, a mail link) sit ahead of one due job: it is still checked,
    and the skipped ones rotate out of the front of the queue."""
    now = datetime.now(UTC)
    for i in range(101):
        if i % 2:
            await _job(db_session, test_user, ASHBY, stage="Interview")
        else:
            await _job(db_session, test_user, "mailto:jobs@example.org")
    due = await _job(
        db_session,
        test_user,
        GH,
        posting_status="open",
        posting_checked_at=now - timedelta(hours=30),
    )
    get = FakeGet({GH_API: ans(GH_API, 404, fx("greenhouse_api_closed.json"))})
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    assert await pc.check_due(maker, get=get) == 1
    async with maker() as db:
        got = await db.get(SavedJob, due.id)
        assert got.posting_status == pc.CLOSED
        rows = (await db.execute(select(SavedJob))).scalars().all()
    skipped = [r for r in rows if r.id != due.id]
    # Never fetched, never given a status; stamped only if they were looked at.
    assert all(r.posting_status is None for r in skipped)
    assert get.asked == [GH_API]


async def test_skipped_rows_in_the_batch_are_stamped(engine, db_session, test_user):
    """A row SQL lets through but the closer stage reading skips (a custom
    stage "Final round") is stamped so it rotates out; its status is left."""
    stage = PipelineStage(user_id=test_user.id, name="Final round", sort_order=99)
    db_session.add(stage)
    await db_session.commit()
    sj = await _job(db_session, test_user, ASHBY)
    sj.pipeline_stage_id = stage.id
    await db_session.commit()
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    get = FakeGet({})
    assert await pc.check_due(maker, get=get) == 0
    assert get.asked == []
    async with maker() as db:
        got = await db.get(SavedJob, sj.id)
    assert got.posting_status is None
    assert got.posting_checked_at is not None


def test_a_404_after_a_redirect_to_another_site_is_unknown():
    # An iCIMS link sent on to the company's own site, which 404s: that's not
    # iCIMS saying the posting is gone.
    final = "https://www.harbor-example.org/careers/old-link"
    v = pc.classify_page(ICIMS, ans(final, 404, fx("generic_404.html")))
    assert v.status == pc.UNKNOWN
    # Nor do iCIMS's own words count on another site's page (a long page).
    body = "<p>" + "Our team builds invented widgets. " * 80 + "</p>"
    body += "<p>The requested job could not be found</p>"
    v = pc.classify_page(ICIMS, ans(final, 200, body))
    assert v.status != pc.CLOSED


async def test_check_saved_job_lets_go_of_the_database_while_fetching(
    db_session, test_user, monkeypatch
):
    sj = await _job(db_session, test_user, ICIMS)
    seen = []

    async def get(url, accept):
        seen.append(db_session.in_transaction())
        return ans(url, 200, fx("icims_closed.html"))

    monkeypatch.setattr(pc, "fetch", get)
    got = await pc.check_saved_job(db_session, test_user.id, sj.id)
    assert seen == [False]  # no transaction (so no connection) held
    assert got.posting_status == pc.CLOSED
    await db_session.refresh(got)
    assert got.posting_status == pc.CLOSED
