"""Is a saved job's posting still open? (spec 070 B)

A tester pressed "Open application" on a saved iCIMS job and got "The
requested job could not be found", while Today still offered the job. This
checks the link the user opens and records what it saw on the saved job:
``posting_status`` "open" | "closed" | "unknown", ``posting_checked_at`` and
``posting_closed_reason``.

Conservative: "closed" only on a strong signal, never a guess.

- **A site's own job API**, when the link names the posting in a way the
  API reads (Greenhouse, Lever, SmartRecruiters, Workable, Workday's cxs):
  the posting there = open; its "not found" (404) = closed.
- **The page itself**: a site's own closed page (iCIMS's "The requested job
  could not be found" / ``notFound=1``, Greenhouse's ``?error=true``,
  Workable's ``?not_found=true``, Lever's 404 page, Workday's "doesn't
  exist"); a 404 from a known applicant system or any 410 Gone; a short page
  that opens by saying the job is gone (``job_facts.posting_closed``, the
  same reading Scout uses for dead links).
- **Everything else is "unknown"**: a sign-in wall (LinkedIn is never even
  fetched), a robot check (iCIMS sits behind one for servers), a 403/429/5xx,
  a time-out, a link that now goes somewhere that no longer names the
  posting, a 404 on a site the app doesn't know.

Fetching follows the SSRF rules of ``bots.local.fetch`` (public addresses
only, each redirect checked again), with a short time-out, a browser-like
User-Agent, and at most 1 MB read. Nothing here runs on a page load: the job
page asks for a check (``check_saved_job``, rate-limited per user) and the
scheduler checks saved jobs not yet applied to, each at most once a day
(``check_due``).
"""

from __future__ import annotations

import asyncio
import html
import logging
import re
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, quote, unquote, urljoin, urlsplit, urlunsplit

import httpx
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import selectinload

from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.models.saved_job import SavedJob
from app.services import job_facts
from app.services.bots.local import fetch as safe
from app.services.bots.sources.base import SourceError

logger = logging.getLogger(__name__)

OPEN = "open"
CLOSED = "closed"
UNKNOWN = "unknown"

#: Read at most this much of any answer (the rest is never downloaded).
MAX_BYTES = 1_000_000
#: Seconds per network step, and for one whole check (redirects included).
TIMEOUT = 8.0
TOTAL_TIMEOUT = 15.0
MAX_REDIRECTS = 5
#: A real browser's name: several applicant systems answer a robot's name
#: with a different page.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
#: A saved job is checked again after this long (scheduled checks).
RECHECK_AFTER = timedelta(hours=24)
#: Jobs one scheduled run checks, and how many at once.
BATCH = 25
AT_ONCE = 3
_REASON_MAX = 300


@dataclass(frozen=True)
class Verdict:
    status: str  # OPEN | CLOSED | UNKNOWN
    reason: str


@dataclass(frozen=True)
class Answer:
    """One HTTP answer, after redirects: where it ended, its status, its
    headers (lower-case names) and up to ``MAX_BYTES`` of its body."""

    url: str
    status: int
    text: str
    headers: dict[str, str]


class FetchFailed(Exception):
    """The site couldn't be reached (or must not be)."""


# --------------------------------------------------------------------------- #
# Which site a link is on
# --------------------------------------------------------------------------- #
_SITE_NAMES = {
    "linkedin": "LinkedIn",
    "icims": "iCIMS",
    "workday": "Workday",
    "greenhouse": "Greenhouse",
    "lever": "Lever",
    "ashby": "Ashby",
    "smartrecruiters": "SmartRecruiters",
    "workable": "Workable",
}


def _host(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").lower().rstrip(".")
    except ValueError:
        return ""


def site_of(url: str | None) -> str | None:
    """The applicant system a link is on, when it's one the check knows."""
    host = _host(url or "")
    if not host:
        return None

    def on(domain: str) -> bool:
        return host == domain or host.endswith("." + domain)

    if on("linkedin.com"):
        return "linkedin"
    if on("icims.com"):
        return "icims"
    if on("myworkdayjobs.com") or on("myworkdaysite.com"):
        return "workday"
    if on("greenhouse.io"):
        return "greenhouse"
    if on("lever.co"):
        return "lever"
    if on("ashbyhq.com"):
        return "ashby"
    if on("smartrecruiters.com"):
        return "smartrecruiters"
    if on("workable.com"):
        return "workable"
    return None


# --------------------------------------------------------------------------- #
# A site's own job API for one posting
# --------------------------------------------------------------------------- #
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_LOCALE = re.compile(r"^[a-z]{2}(?:-[A-Za-z]{2,4})?$")


def api_url(url: str) -> str | None:
    """The site's public job API address for this one posting, when the link
    names it the way the API reads it (None otherwise: the page is read)."""
    site = site_of(url)
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    path = parts.path.rstrip("/")
    segs = [unquote(s) for s in path.split("/") if s]
    query = parse_qs(parts.query)

    if site == "greenhouse":
        api = (
            "https://boards-api.eu.greenhouse.io"
            if ".eu." in host
            else "https://boards-api.greenhouse.io"
        )
        board = job = None
        if len(segs) >= 3 and segs[1] == "jobs" and segs[2].isdigit():
            board, job = segs[0], segs[2]
        elif segs[:2] == ["embed", "job_app"]:
            board = (query.get("for") or [None])[0]
            job = (query.get("token") or [None])[0]
        if board and job and job.isdigit() and board != "embed":
            return f"{api}/v1/boards/{quote(board)}/jobs/{job}"
        return None

    if site == "lever":
        if len(segs) >= 2 and re.fullmatch(_UUID, segs[1], re.I):
            api = (
                "https://api.eu.lever.co" if ".eu." in host else "https://api.lever.co"
            )
            return f"{api}/v0/postings/{quote(segs[0])}/{segs[1].lower()}"
        return None

    if site == "smartrecruiters":
        if (
            host in ("jobs.smartrecruiters.com", "careers.smartrecruiters.com")
            and len(segs) >= 2
        ):
            m = re.match(r"^(\d{6,})(?:-|$)", segs[1])
            if m:
                return (
                    "https://api.smartrecruiters.com/v1/companies/"
                    f"{quote(segs[0])}/postings/{m.group(1)}"
                )
        return None

    if site == "workable":
        if host == "apply.workable.com" and len(segs) >= 3 and segs[1] == "j":
            return (
                "https://apply.workable.com/api/v1/accounts/"
                f"{quote(segs[0])}/jobs/{quote(segs[2])}"
            )
        return None

    if site == "workday" and host.endswith("myworkdayjobs.com"):
        # https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/City/Title_R-1
        # -> https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/Careers/job/City/Title_R-1
        rest = list(segs)
        if rest and _LOCALE.match(rest[0]):
            rest = rest[1:]
        if len(rest) < 3 or rest[1] != "job":
            return None
        job = rest[2:]
        while job and job[-1].lower() in ("apply", "application", "applymanually"):
            job = job[:-1]
        if not job or "_" not in job[-1]:
            return None
        tenant = host.split(".")[0]
        tail = "/".join(quote(s) for s in job)
        return f"https://{host}/wday/cxs/{tenant}/{quote(rest[0])}/job/{tail}"
    return None


def classify_api(url: str, answer: Answer) -> Verdict | None:
    """What a site's job API said about the posting (None: it didn't say,
    read the page instead)."""
    site = site_of(url) or ""
    name = _SITE_NAMES.get(site, "The site")
    body = answer.text[:2000]
    if answer.status == 200:
        if site == "workday" and "jobPostingInfo" not in body:
            return None
        return Verdict(OPEN, f"{_own(name)} job API lists the posting")
    if answer.status in (404, 410):
        # Workable answers a missing ACCOUNT with a plain "Not Found" too:
        # only "Job not found" is about the posting.
        if site == "workable" and "job not found" not in body.lower():
            return None
        said = _api_said(body)
        return Verdict(
            CLOSED,
            f"{_own(name)} job API says the posting is gone"
            f" ({answer.status}{f': {said}' if said else ''})",
        )
    return None


def _own(name: str) -> str:
    """ "Lever's", "SmartRecruiters'"."""
    return f"{name}'" if name.endswith("s") else f"{name}'s"


def _api_said(body: str) -> str:
    """The short message a job API answered with ("Job not found")."""
    m = re.search(r'"(?:error|message)"\s*:\s*"([^"]{1,200})"', body)
    if m:
        return re.sub(r"\[MDC:[^\]]*\]\s*", "", m.group(1)).strip()
    plain = body.strip()
    return plain if 0 < len(plain) <= 40 and "<" not in plain else ""


# --------------------------------------------------------------------------- #
# What a page says
# --------------------------------------------------------------------------- #
_DROP = re.compile(
    r"<(script|style|noscript|template|svg)\b[^>]*>.*?</\1\s*>", re.I | re.S
)
_TAG = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"\s+")


def visible_text(page: str) -> str:
    """A page's words, as a person would read them (no scripts or styles)."""
    text = _TAG.sub(" ", _DROP.sub(" ", page or ""))
    return _SPACE.sub(" ", html.unescape(text)).strip()


#: Each applicant system's own closed page, in its own words.
_SITE_CLOSED = {
    "icims": re.compile(
        r"the requested job could not be found"
        r"|the job you are looking for is no longer (?:available|open)",
        re.I,
    ),
    "workday": re.compile(r"the page you are looking for doesn.?t exist", re.I),
    "lever": re.compile(r"the job posting you.?re looking for might have closed", re.I),
    "greenhouse": re.compile(r"the job you are looking for is no longer open", re.I),
}
#: Said by many sites on a short "this job is gone" page.
_ANY_CLOSED = re.compile(
    r"\b(?:job|position|posting|opening)\s+you(?:.re|\s+are)\s+looking\s+for\s+"
    r"(?:is\s+no\s+longer\s+(?:available|open|active)"
    r"|(?:might|may)\s+have\s+(?:closed|been\s+removed|expired)"
    r"|has\s+(?:been\s+)?(?:closed|filled|removed|expired)"
    r"|(?:could\s+not|cannot|can.?t)\s+be\s+found)",
    re.I,
)
#: A site that shows a robot check instead of the page.
_WALL_TITLE = re.compile(
    r"<title>\s*(?:human verification|just a moment|attention required"
    r"|access denied|are you a robot|security check|captcha)",
    re.I,
)
#: Applicant systems whose 404 on a posting's link means the posting is gone.
_KNOWN_404 = {
    "icims",
    "workday",
    "greenhouse",
    "lever",
    "ashby",
    "smartrecruiters",
    "workable",
}
_DRAWN_BY_SCRIPT = {"workday", "ashby"}
_WALLED = (401, 403, 405, 407, 429)
_DETAILS = re.compile(
    r"""["']@type["']\s*:\s*["']JobPosting["']|<meta[^>]+property=["']og:title["'][^>]+content=["'][^"']""",
    re.I,
)
#: A posting's own id in a link: a long number or a UUID.
_ID = re.compile(rf"(?<![0-9a-z])(?:\d{{5,}}|{_UUID})(?![0-9a-z])", re.I)


def _flag(url: str, name: str, value: str = "") -> bool:
    try:
        q = parse_qs(urlsplit(url).query)
    except ValueError:
        return False
    for key, vals in q.items():
        if key.lower() == name.lower() and (
            not value or any(v.lower() == value for v in vals)
        ):
            return True
    return False


def _ids(url: str) -> set[str]:
    try:
        parts = urlsplit(url)
    except ValueError:
        return set()
    return {m.lower() for m in _ID.findall(unquote(f"{parts.path}?{parts.query}"))}


def _quote_back(text: str, pattern: re.Pattern) -> str:
    m = pattern.search(text)
    return m.group(0) if m else ""


def classify_page(url: str, answer: Answer) -> Verdict:
    """What the posting's page said (after redirects): see the module."""
    # The page the link ENDED on decides which site's rules apply: an iCIMS
    # link sent on to another site's 404 isn't iCIMS saying the job is gone.
    site = site_of(answer.url)
    name = _SITE_NAMES.get(site or "", "The page")
    status = answer.status
    final = answer.url

    # The site's own "this job is gone" address, whatever the status.
    if site == "icims" and (
        _flag(final, "notFound", "1") or _flag(final, "notfound", "1")
    ):
        return Verdict(
            CLOSED, 'iCIMS sent the link to its "job not found" page (notFound=1)'
        )
    if site_of(final) == "greenhouse" and _flag(final, "error", "true"):
        return Verdict(
            CLOSED,
            'Greenhouse sent the link to the board\'s "not found" page (error=true)',
        )
    if site_of(final) == "workable" and _flag(final, "not_found", "true"):
        return Verdict(
            CLOSED, "Workable sent the link to the company's page with not_found=true"
        )

    head = answer.text[:200_000]
    if (
        status in _WALLED
        or answer.headers.get("x-amzn-waf-action")
        or answer.headers.get("cf-mitigated")
        or _WALL_TITLE.search(head)
    ):
        return Verdict(
            UNKNOWN,
            f"{name} wouldn't show the page to a robot ({status}): open it to see",
        )

    words = visible_text(head)
    own = _SITE_CLOSED.get(site or "")
    said = _quote_back(words[:3000], own) if own else ""
    if not said and (status in (404, 410) or len(words) <= 1500):
        said = _quote_back(words[:3000], _ANY_CLOSED)
    if said:
        return Verdict(CLOSED, f"{name} says: “{said}” ({status})")

    if status == 410:
        return Verdict(CLOSED, f"{name} answered 410 Gone")
    if status == 404:
        if site in _KNOWN_404:
            return Verdict(CLOSED, f"{name} answered 404 Not Found for the posting")
        return Verdict(UNKNOWN, "The page answered 404 Not Found; open it to see")
    if status >= 400:
        return Verdict(UNKNOWN, f"{name} answered {status}; try again later")
    if status >= 300:
        return Verdict(UNKNOWN, f"{name} sent the link on too many times")

    if job_facts.posting_closed(words):
        quote_ = _quote_back(words[:400], job_facts._CLOSED)
        return Verdict(CLOSED, f"{name} says: “{quote_}”")

    # Sent on to a page that no longer names the posting (a careers home or
    # a search): the posting may be gone, but that isn't proof.
    want = _ids(url)
    if want and final != url and not (want & _ids(final)):
        return Verdict(
            UNKNOWN, "The link now goes to another page that doesn't name the posting"
        )
    # Pages drawn in the browser (Workday, Ashby) send the same empty shell
    # for a live posting and a gone one; only a live one carries the
    # posting's details for search engines.
    if site in _DRAWN_BY_SCRIPT and not _DETAILS.search(head):
        return Verdict(
            UNKNOWN,
            f"{_own(name)} page is drawn by the browser; couldn't tell from here",
        )
    return Verdict(OPEN, f"{name} still shows the posting ({status})")


# --------------------------------------------------------------------------- #
# Fetching, safely
# --------------------------------------------------------------------------- #
Fetch = Callable[[str, str], Awaitable[Answer]]


def _client() -> httpx.AsyncClient:
    """Tests swap this out (no network in tests)."""
    return safe.open_client()


async def fetch(url: str, accept: str) -> Answer:
    """One link, following redirects (each one checked again: public
    addresses only), reading at most ``MAX_BYTES``. Raises ``FetchFailed``."""
    try:
        async with _client() as client:
            return await asyncio.wait_for(_fetch(client, url, accept), TOTAL_TIMEOUT)
    except TimeoutError as exc:
        raise FetchFailed("timed out") from exc


async def _fetch(client: httpx.AsyncClient, url: str, accept: str) -> Answer:
    for _hop in range(MAX_REDIRECTS + 1):
        try:
            parts = safe.check_url(url)
            host = parts.hostname.lower().rstrip(".")
            addr = await safe._checked_address(host)
        except SourceError as exc:  # Blocked is one too
            raise FetchFailed(str(exc)) from exc
        ip_host = f"[{addr}]" if ":" in addr else addr
        netloc = ip_host if parts.port is None else f"{ip_host}:{parts.port}"
        target = urlunsplit((parts.scheme, netloc, parts.path or "/", parts.query, ""))
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": accept,
            "Accept-Language": "en-US,en;q=0.9",
            "Host": host if parts.port is None else f"{host}:{parts.port}",
            "Connection": "close",
        }
        extensions = {"sni_hostname": host} if parts.scheme == "https" else {}
        try:
            async with client.stream(
                "GET",
                target,
                headers=headers,
                extensions=extensions,
                follow_redirects=False,
                timeout=TIMEOUT,
            ) as resp:
                if 300 <= resp.status_code < 400 and resp.headers.get("location"):
                    url = urljoin(url, resp.headers["location"].strip())
                    continue
                body = bytearray()
                async for chunk in resp.aiter_bytes():
                    body.extend(chunk)
                    if len(body) >= MAX_BYTES:
                        del body[MAX_BYTES:]
                        break
                text = bytes(body).decode(resp.encoding or "utf-8", errors="replace")
                return Answer(
                    url=url,
                    status=resp.status_code,
                    text=text,
                    headers={k.lower(): v for k, v in resp.headers.items()},
                )
        except httpx.TimeoutException as exc:
            raise FetchFailed("timed out") from exc
        except httpx.HTTPError as exc:
            raise FetchFailed("couldn't connect") from exc
    return Answer(url=url, status=310, text="", headers={})


# --------------------------------------------------------------------------- #
# One link
# --------------------------------------------------------------------------- #
def _web(url: str | None) -> str | None:
    url = (url or "").strip()
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    return url if parts.scheme in ("http", "https") and parts.hostname else None


async def check_url(url: str | None, *, get: Fetch | None = None) -> Verdict:
    """Is the posting at this link still open? Never raises."""
    get = get or fetch
    link = _web(url)
    if not link:
        return Verdict(UNKNOWN, "No web link to check")
    site = site_of(link)
    if site == "linkedin":
        return Verdict(
            UNKNOWN, "LinkedIn needs a sign-in to show a posting, so it isn't checked"
        )
    try:
        api = api_url(link)
        if api:
            try:
                got = await get(api, "application/json")
            except FetchFailed:
                got = None
            if got is not None and got.status in _WALLED:
                # Its gate turned the robot away: the page has the same gate.
                return classify_page(link, got)
            said = classify_api(link, got) if got is not None else None
            if said is not None:
                return said
        page = await get(link, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
    except FetchFailed as exc:
        return Verdict(UNKNOWN, f"Couldn't reach the site ({exc}); try again later")
    except Exception:  # never let one odd page break a check
        logger.exception("posting check failed for %s", _host(link))
        return Verdict(UNKNOWN, "Couldn't read the page; try again later")
    return classify_page(link, page)


# --------------------------------------------------------------------------- #
# Saved jobs
# --------------------------------------------------------------------------- #
# The same words the app's Today reads (frontend lib/today stageBucket): a job
# is still "to apply" when its stage says none of these and it wasn't applied.
_PAST_SAVED = re.compile(
    r"reject|declin|withdraw|ghost|closed|not moving|no longer|offer|hired|accepted"
    r"|interview|screen|phone|take[-\s]?home|assessment|assignment|coding|challenge"
    r"|onsite|on-site|final|technical|\b(?:applied|submitted|under review)\b",
    re.I,
)


#: The same, as plain words SQL can match (``check_due`` filters with them so
#: jobs past Saved never fill its batch; ``still_to_apply`` is the last word).
_PAST_SAVED_WORDS = (
    "reject",
    "declin",
    "withdraw",
    "ghost",
    "closed",
    "not moving",
    "no longer",
    "offer",
    "hired",
    "accepted",
    "interview",
    "screen",
    "assessment",
    "assignment",
    "take-home",
    "take home",
    "challenge",
    "applied",
    "submitted",
    "under review",
)


def still_to_apply(stage_name: str | None, applied_at: datetime | None) -> bool:
    """Saved and not applied to (Today's Next to apply)."""
    return applied_at is None and not _PAST_SAVED.search(stage_name or "")


def link_of(sj: SavedJob) -> str | None:
    """The link "Open application" opens: the user's own, else the listing's."""
    listing = sj.job_listing
    return sj.custom_apply_url or (listing.apply_url if listing else None)


def record(sj: SavedJob, verdict: Verdict, now: datetime | None = None) -> None:
    sj.posting_status = verdict.status
    sj.posting_checked_at = now or datetime.now(UTC)
    sj.posting_closed_reason = verdict.reason[:_REASON_MAX] or None


async def check_saved_job(
    db: AsyncSession, user_id: uuid.UUID, saved_job_id: uuid.UUID
) -> SavedJob | None:
    """Check one of the user's saved jobs now ("Check if it's still open")
    and keep what it saw. None when it isn't theirs."""
    mine = (SavedJob.id == saved_job_id, SavedJob.user_id == user_id)
    sj = await db.scalar(
        select(SavedJob).options(selectinload(SavedJob.job_listing)).where(*mine)
    )
    if sj is None:
        return None
    link = link_of(sj)
    # Let go of the connection while the site answers (up to TOTAL_TIMEOUT,
    # twice with an API): a slow job site must not hold the database.
    await db.commit()  # nothing written yet; ends the read, keeps loaded rows
    verdict = await check_url(link)
    sj = await db.scalar(
        select(SavedJob)
        .options(selectinload(SavedJob.job_listing))
        .where(*mine)
        .execution_options(populate_existing=True)
    )
    if sj is None:
        return None  # removed meanwhile
    record(sj, verdict)
    await db.commit()
    return sj


async def check_due(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    limit: int = BATCH,
    get: Fetch | None = None,
) -> int:
    """Scheduled: check saved jobs not applied to yet whose posting wasn't
    checked in the last day, oldest check first. The network is used with no
    database session open. Returns how many were checked."""
    now = datetime.now(UTC)
    link = func.coalesce(
        func.nullif(SavedJob.custom_apply_url, ""), JobListing.apply_url
    )
    async with session_factory() as db:
        rows = (
            await db.execute(
                select(
                    SavedJob.id,
                    SavedJob.custom_apply_url,
                    JobListing.apply_url,
                    SavedJob.applied_at,
                    PipelineStage.name,
                )
                .join(JobListing, SavedJob.job_listing_id == JobListing.id)
                .outerjoin(
                    PipelineStage, SavedJob.pipeline_stage_id == PipelineStage.id
                )
                .where(
                    SavedJob.is_archived.is_(False),
                    SavedJob.applied_at.is_(None),
                    func.lower(func.coalesce(link, "")).like("http%"),
                    or_(
                        PipelineStage.name.is_(None),
                        and_(
                            *[
                                ~func.lower(PipelineStage.name).like(f"%{w}%")
                                for w in _PAST_SAVED_WORDS
                            ]
                        ),
                    ),
                    or_(
                        SavedJob.posting_checked_at.is_(None),
                        SavedJob.posting_checked_at < now - RECHECK_AFTER,
                    ),
                )
                .order_by(SavedJob.posting_checked_at.asc().nulls_first())
                .limit(limit * 4)
            )
        ).all()
    due: list[tuple[uuid.UUID, str]] = []
    skipped: list[uuid.UUID] = []
    for r in rows:
        if len(due) >= limit:
            break
        if still_to_apply(r[4], r[3]) and _web(r[1] or r[2]):
            due.append((r[0], r[1] or r[2]))
        else:
            skipped.append(r[0])
    if skipped:
        # Looked at and passed over (a stage SQL can't read as past Saved):
        # stamped, status untouched, so they move to the back of the queue
        # and never hold up the jobs behind them.
        async with session_factory() as db:
            await db.execute(
                update(SavedJob)
                .where(SavedJob.id.in_(skipped))
                .values(posting_checked_at=now)
                .execution_options(synchronize_session=False)
            )
            await db.commit()
    if not due:
        return 0

    gate = asyncio.Semaphore(AT_ONCE)
    hosts: dict[str, asyncio.Lock] = {}

    async def one(link: str) -> Verdict:
        # One site at a time (never two requests to the same site at once).
        lock = hosts.setdefault(_host(link), asyncio.Lock())
        async with gate, lock:
            return await check_url(link, get=get)

    verdicts = await asyncio.gather(*(one(link) for _id, link in due))
    async with session_factory() as db:
        for (sj_id, _link), verdict in zip(due, verdicts, strict=True):
            sj = await db.get(SavedJob, sj_id)
            if sj is not None:
                record(sj, verdict)
        await db.commit()
    closed = sum(v.status == CLOSED for v in verdicts)
    logger.info("Posting check: %d checked, %d closed", len(due), closed)
    return len(due)
