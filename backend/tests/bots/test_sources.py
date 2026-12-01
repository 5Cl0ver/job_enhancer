"""Each job bot source reads its recorded JSON (spec 046 B). No network: the
fetch tests answer from ``httpx.MockTransport`` with the same fixtures."""

import json
from pathlib import Path

import httpx
import pytest

from app.services.bots import feeds
from app.services.bots.sources import APIS, ATTRIBUTION, FEEDS, Query, SourceError
from app.services.bots.sources import apis as apis_mod
from app.services.bots.sources.base import pay_text, plain
from app.services.scout_rules import pay as pay_rules

FIX = Path(__file__).parent / "fixtures"


def load(name: str):
    return json.loads((FIX / f"{name}.json").read_text(encoding="utf-8"))


def q(board: str = "", company: str = "", **kw) -> Query:
    return Query(
        titles=kw.pop("titles", ("IT Support",)),
        board=board,
        company=company,
        **kw,
    )


def api(name: str):
    return next(s for s in APIS if s.name == name)


# --------------------------------------------------------------------------- #
# Parsing
# --------------------------------------------------------------------------- #
def test_greenhouse_parses_full_postings_and_skips_bad_links():
    items = FEEDS["greenhouse"].parse(load("greenhouse"), q("quillfeather"))
    assert [i.title for i in items] == [
        "IT Support Specialist",
        "Senior Help Desk Engineer",
        "Staff Accountant",
    ]
    first = items[0]
    assert first.source_id == "greenhouse:quillfeather:4001"
    assert first.company == "Quillfeather Labs"
    assert first.place == "Maplecrest, TX"
    assert first.full and "Active Directory" in first.text and "<" not in first.text
    assert first.posted.year == 2026
    assert items[1].is_remote


def test_lever_reads_pay_workplace_and_lists():
    items = FEEDS["lever"].parse(load("lever"), q("brambleworks", "Brambleworks"))
    tech, net = items
    assert tech.company == "Brambleworks"
    assert tech.place == "Hybrid - Maplecrest, TX"
    assert tech.pay == "USD 24.00 - 30.00 per hour"
    assert (tech.salary_min, tech.salary_max, tech.salary_period) == (24, 30, "hourly")
    assert "Windows desktops" in tech.text and "Requirements" in tech.text
    assert tech.job_type == "Full-time"
    assert net.is_remote and net.place == "Remote"
    assert net.posted.year == 2025 or net.posted.year == 2026


def test_ashby_reads_compensation_and_skips_unlisted():
    items = FEEDS["ashby"].parse(load("ashby"), q("lanternloop", "Lantern Loop"))
    assert len(items) == 1
    job = items[0]
    assert job.pay == "USD 60,000 - 70,000 per year"
    assert job.salary_period == "yearly"
    assert job.place.startswith("Hybrid - Maplecrest, TX; Remote - US")
    assert job.full


def test_smartrecruiters_rows_then_open():
    src = FEEDS["smartrecruiters"]
    items = src.parse(load("smartrecruiters_list"), q("OakhavenSupply"))
    assert [i.title for i in items] == ["IT Technician I", "Director of IT"]
    assert items[0].level == "Entry Level"
    assert not items[0].full and items[0].ref.endswith("/744000000000001")
    assert (
        items[0].url
        == "https://jobs.smartrecruiters.com/OakhavenSupply/744000000000001"
    )


def test_recruitee_reads_euro_pay_and_remote():
    items = FEEDS["recruitee"].parse(load("recruitee"), q("fernvale"))
    job = items[0]
    assert job.company == "Fernvale Tools"
    assert job.is_remote and job.place == "Remote"
    assert job.pay == "EUR 32,000 - 38,000 per year"
    assert "Dutch" in job.text


def test_workday_rows_link_to_the_public_site():
    items = FEEDS["workday"].parse(
        load("workday_list"), q("willowmere|wd5|Careers", "Willowmere Health")
    )
    assert items[0].url == (
        "https://willowmere.wd5.myworkdayjobs.com/Careers/job/Maplecrest-TX/"
        "IT-Support-Analyst_R5001"
    )
    assert items[0].posted == "3 Days Ago"
    assert items[0].source_id == "workday:willowmere|wd5|Careers:R5001"
    assert not items[0].full


def test_workday_rejects_a_bad_board():
    with pytest.raises(SourceError):
        FEEDS["workday"].parse(load("workday_list"), q("bad board"))


def test_adzuna_keeps_its_parse_and_credits_adzuna():
    items = api("adzuna").parse(load("adzuna"), q(country="US"))
    job = items[0]
    assert job.company == "Copperline Services"
    assert job.attribution == "Jobs by Adzuna" == ATTRIBUTION["adzuna"]
    assert job.pay == "USD 48,000 - 52,000 per year"
    assert not job.full  # Adzuna gives a snippet


def test_jsearch_is_full_text():
    job = api("jsearch").parse(load("jsearch"), q())[0]
    assert job.full and job.place == "Maplecrest, TX, US"
    assert job.url == "https://careers.sablewood.example/jobs/0001"


def test_remotive_and_jobicy_are_remote_lists():
    rem = api("remotive").parse(load("remotive"), q())[0]
    job = api("jobicy").parse(load("jobicy"), q())[0]
    assert rem.place.startswith("Remote") and job.place.startswith("Remote")
    assert api("remotive").ready(q(remote="no")) == "lists remote jobs only"
    assert api("remotive").ready(q()) is None


def test_pay_text_is_read_by_the_brain():
    words, *_ = pay_text(60000, 80000, "usd", "year")
    read = pay_rules.parse_pays(words, "USD", field=True)[0]
    assert (read.low, read.high, read.currency, read.period) == (
        60000,
        80000,
        "USD",
        "year",
    )
    assert pay_text(None, None, "USD", "year") == ("", None, None, None)
    # A month is words for the brain but not a saved job's period.
    assert pay_text(3000, None, "EUR", "month") == (
        "EUR 3,000 per month",
        None,
        None,
        None,
    )


def test_plain_keeps_paragraphs():
    assert plain("&lt;p&gt;One&lt;/p&gt;&lt;p&gt;Two &amp;amp; three&lt;/p&gt;") == (
        "One\n\nTwo & three"
    )


# --------------------------------------------------------------------------- #
# Fetching (mock transport, never the network)
# --------------------------------------------------------------------------- #
def _client(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.mark.asyncio
async def test_greenhouse_fetch_asks_for_content_and_names_itself():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["ua"] = request.headers["user-agent"]
        return httpx.Response(200, json=load("greenhouse"))

    async with _client(handler) as client:
        items = await FEEDS["greenhouse"].fetch(client, q("quillfeather"))
    assert len(items) == 3
    assert seen["url"].startswith(
        "https://boards-api.greenhouse.io/v1/boards/quillfeather/jobs?content=true"
    )
    assert seen["ua"].startswith("JobEnhancerBot/")


@pytest.mark.asyncio
async def test_lever_eu_board_uses_the_eu_host():
    hosts = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        return httpx.Response(200, json=load("lever"))

    async with _client(handler) as client:
        await FEEDS["lever"].fetch(client, q("eu:brambleworks"))
    assert hosts == ["api.eu.lever.co"]


@pytest.mark.asyncio
async def test_smartrecruiters_and_workday_open_postings():
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/postings/744000000000001"):
            return httpx.Response(200, json=load("smartrecruiters_posting"))
        if path.endswith("_R5001"):
            return httpx.Response(200, json=load("workday_posting"))
        return httpx.Response(404)

    async with _client(handler) as client:
        sr = FEEDS["smartrecruiters"].parse(
            load("smartrecruiters_list"), q("OakhavenSupply")
        )[0]
        opened = await FEEDS["smartrecruiters"].open(client, sr)
        wd = FEEDS["workday"].parse(load("workday_list"), q("willowmere|wd5|Careers"))[
            0
        ]
        wd_open = await FEEDS["workday"].open(client, wd)
    assert opened.full and "Microsoft 365" in opened.text and "$22" in opened.text
    assert opened.url.endswith("744000000000001-it-technician-i")
    assert wd_open.full and wd_open.place == "Hybrid - Maplecrest, TX"
    assert wd_open.company == "Willowmere Health"


@pytest.mark.asyncio
async def test_workday_pages_carefully():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append((body["searchText"], body["offset"]))
        page = [
            {
                "title": f"IT Support {body['offset'] + n}",
                "externalPath": f"/job/X/IT-Support_R{body['offset'] + n}",
                "locationsText": "Maplecrest, TX",
                "bulletFields": [f"R{body['offset'] + n}"],
            }
            for n in range(20)
        ]
        # Later pages say a total of 0, as Workday does.
        return httpx.Response(
            200, json={"total": 45 if body["offset"] == 0 else 0, "jobPostings": page}
        )

    async with _client(handler) as client:
        items = await FEEDS["workday"].fetch(
            client, q("willowmere|wd5|Careers", titles=("IT Support",))
        )
    assert calls == [("IT Support", 0), ("IT Support", 20), ("IT Support", 40)]
    assert len(items) == 60


@pytest.mark.asyncio
@pytest.mark.parametrize(("status", "retry"), [(429, True), (503, True), (404, False)])
async def test_errors_say_whether_to_retry(status, retry):
    async with _client(lambda r: httpx.Response(status)) as client:
        with pytest.raises(SourceError) as err:
            await FEEDS["greenhouse"].fetch(client, q("quillfeather"))
    assert err.value.retry is retry and err.value.status == status


@pytest.mark.asyncio
async def test_adzuna_searches_the_users_country(monkeypatch):
    monkeypatch.setattr(apis_mod.settings, "adzuna_app_id", "id")
    monkeypatch.setattr(apis_mod.settings, "adzuna_app_key", "key")
    urls = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(request.url)
        return httpx.Response(200, json=load("adzuna"))

    src = api("adzuna")
    assert src.ready(q(country="JP")) == "doesn't cover your country"
    async with _client(handler) as client:
        items = await src.fetch(
            client,
            q(country="GB", titles=("Help Desk", "IT Support"), location="Leeds"),
        )
    assert [u.path for u in urls] == ["/v1/api/jobs/gb/search/1"] * 2
    assert urls[0].params["where"] == "Leeds"
    assert len(items) == 1  # the same job from both searches, once
    assert items[0].pay.startswith("GBP")


def test_apis_need_their_keys(monkeypatch):
    monkeypatch.setattr(apis_mod.settings, "adzuna_app_id", "")
    monkeypatch.setattr(apis_mod.settings, "jsearch_api_key", "")
    assert api("adzuna").ready(q()) == "no key set up on the server"
    assert api("jsearch").ready(q()) == "no key set up on the server"


# --------------------------------------------------------------------------- #
# Finding a company's feed from a link
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("url", "found"),
    [
        (
            "https://boards.greenhouse.io/quillfeather/jobs/4001",
            ("greenhouse", "quillfeather"),
        ),
        (
            "https://job-boards.greenhouse.io/quillfeather",
            ("greenhouse", "quillfeather"),
        ),
        (
            "https://boards.greenhouse.io/embed/job_app?for=quillfeather&token=4001",
            ("greenhouse", "quillfeather"),
        ),
        ("https://jobs.lever.co/brambleworks/abc", ("lever", "brambleworks")),
        ("https://jobs.eu.lever.co/brambleworks/abc", ("lever", "eu:brambleworks")),
        ("https://jobs.ashbyhq.com/lanternloop/123", ("ashby", "lanternloop")),
        (
            "https://jobs.smartrecruiters.com/OakhavenSupply/744-it",
            ("smartrecruiters", "OakhavenSupply"),
        ),
        (
            "https://fernvale.recruitee.com/o/service-desk-agent",
            ("recruitee", "fernvale"),
        ),
        (
            "https://willowmere.wd5.myworkdayjobs.com/en-US/Careers/job/X/IT_R1",
            ("workday", "willowmere|wd5|Careers"),
        ),
        (
            "https://willowmere.wd5.myworkdayjobs.com/Careers",
            ("workday", "willowmere|wd5|Careers"),
        ),
        ("https://www.example.com/careers", None),
        ("javascript:alert(1)", None),
        ("https://boards.greenhouse.io/", None),
    ],
)
def test_detect(url, found):
    assert feeds.detect(url) == found


def test_valid_board():
    assert feeds.valid_board("lever", "eu:brambleworks")
    assert not feeds.valid_board("greenhouse", "../etc")
    assert not feeds.valid_board("workday", "a|b|c")
    assert not feeds.valid_board("icims", "acme")
