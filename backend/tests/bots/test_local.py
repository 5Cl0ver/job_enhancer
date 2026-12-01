"""Job bots' "Local companies" (spec 046 D): nearby employers from recorded
map and search answers, careers pages and applicant systems from saved HTML
(invented companies), JSON-LD postings, the SSRF rules, robots.txt and the
engine step end to end. No network: DNS and every site are faked."""

import json
import ssl
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpcore
import httpx
import pytest
from sqlalchemy import func, select

from app.config import settings
from app.models.bots import CompanyFeed, LocalCache
from app.models.scout import (
    COMPANY_NO_CAREERS,
    COMPANY_NONE,
    COMPANY_NOT_CHECKED,
    COMPANY_OPENINGS,
    RUN_DONE,
    ScoutCompany,
    ScoutFinding,
)
from app.services.bots import engine
from app.services.bots.local import careers, discover, fetch
from app.services.bots.local import run as local_run
from tests.bots.test_engine import make_bot, start

FIX = Path(__file__).parent / "fixtures"
LOCAL_FIX = FIX / "local"
PUBLIC = "93.184.216.34"


def html(name: str) -> str:
    return (LOCAL_FIX / name).read_text(encoding="utf-8")


def recorded(name: str):
    path = LOCAL_FIX / f"{name}.json"
    if not path.exists():
        path = FIX / f"{name}.json"
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def _no_search_key(monkeypatch):
    monkeypatch.setattr(settings, "brave_search_api_key", "")


@pytest.fixture(autouse=True)
def _no_pacing_waits(monkeypatch):
    """The map services' spacing waits are recorded, not slept."""
    waits: list[float] = []

    async def record(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(discover, "_sleep", record)
    for pace in (discover.NOMINATIM_PACE, discover.OVERPASS_PACE):
        monkeypatch.setattr(pace, "last", None)
    return waits


_WEBS: list = []
_REAL_OPEN_CLIENT = fetch.open_client


@pytest.fixture(autouse=True)
def _site_client(monkeypatch):
    """Company sites are read with ``fetch.open_client``: in tests, the
    latest fake web (the same one the engine's client reads)."""
    _WEBS.clear()

    def fake() -> httpx.AsyncClient:
        return _WEBS[-1].client() if _WEBS else _REAL_OPEN_CLIENT()

    monkeypatch.setattr(fetch, "open_client", fake)


@pytest.fixture
def dns(monkeypatch):
    """Every name resolves to one public address unless the test says else."""
    table: dict[str, list[str]] = {}

    async def fake(host: str) -> list[str]:
        return table.get(host, [PUBLIC])

    monkeypatch.setattr(fetch, "resolve", fake)
    return table


class Web:
    """Fake websites keyed by "host/path". A value is HTML (str), JSON
    (dict/list), a status (int) or a ready ``httpx.Response``."""

    def __init__(self, pages: dict):
        self.pages = pages
        self.asked: list[str] = []
        self.requests: list[httpx.Request] = []
        _WEBS.append(self)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        host = request.headers.get("host", request.url.host)
        where = f"{host}{request.url.path}"
        self.asked.append(where)
        self.requests.append(request)
        got = self.pages.get(where)
        if got is None and request.url.path == "/robots.txt":
            return httpx.Response(404)
        if got is None:
            return httpx.Response(404, text="not here")
        if isinstance(got, httpx.Response):
            return got
        if isinstance(got, int):
            return httpx.Response(got)
        if isinstance(got, (dict, list)):
            return httpx.Response(200, json=got)
        ctype = "text/plain" if where.endswith(".txt") else "text/html; charset=utf-8"
        return httpx.Response(200, text=got, headers={"content-type": ctype})

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self))


# --------------------------------------------------------------------------- #
# Discovery (pure)
# --------------------------------------------------------------------------- #
def test_fields_for_titles():
    assert discover.fields_for(["IT Support Specialist"])[0] == "tech"
    assert discover.fields_for(["Registered Nurse"]) == ["healthcare"]
    assert discover.fields_for(["Zookeeper"]) == ["office"]
    assert len(discover.fields_for(["Help Desk", "Nurse", "Teacher", "Cook"])) <= 2


def test_overpass_query_is_bounded_and_clean():
    q = discover.overpass_query(
        30.12345, -97.5, 24, [["healthcare", "*"], ["amenity", "clinic"]]
    )
    assert q.startswith("[out:json][timeout:25];")
    assert 'nwr["healthcare"]["name"](around:24000,30.12345,-97.50000);' in q
    assert 'nwr["amenity"="clinic"]["name"]' in q
    assert q.endswith(f"out tags {discover.MAX_PER_CATEGORY};")
    bad = discover.overpass_query(1, 2, 5, [['office"];out;', "x"], ["shop", "a b"]])
    assert "nwr" not in bad
    assert discover.radius_km(None) == discover.DEFAULT_KM
    assert discover.radius_km(15) == 24
    assert discover.radius_km(300) == 40


def test_parse_overpass_fixture():
    got = discover.parse_overpass(recorded("overpass"))
    by = {c.name: c for c in got}
    assert list(by) == [
        "Quillfeather Labs",
        "Lantern Loop Clinic",
        "Brambleworks Hardware",
        "Copperkettle Insurance",
        "Driftwood Staffing",
    ]  # the annex is the same website; a nameless place is left out
    assert by["Quillfeather Labs"].website == "https://www.quillfeather.example/"
    assert by["Lantern Loop Clinic"].website == "https://lanternloop-clinic.example"
    assert by["Brambleworks Hardware"].website is None
    assert by["Copperkettle Insurance"].website == "https://copperkettle.example"
    assert by["Driftwood Staffing"].website is None  # a job board isn't its site
    assert {c.source for c in got} == {discover.MAP}


def test_parse_geocode():
    assert discover.parse_geocode([{"lat": "30.1", "lon": "-97.2"}]) == (30.1, -97.2)
    assert discover.parse_geocode([]) is None
    assert discover.parse_geocode([{"lat": "x"}]) is None


def test_parse_search_keeps_company_sites_only():
    got = discover.parse_search(recorded("brave"))
    assert [(c.name, c.website) for c in got] == [
        ("Hollowbrook Systems", "https://hollowbrook.example/"),
        ("Jobs at Pebblestone Networks", "https://jobs.lever.co/pebblestone"),
    ]
    # A board on an applicant system is its own company, not "lever.co".
    assert got[0].key == "hollowbrook.example"
    assert got[1].key == "lever:lever|pebblestone"


# --------------------------------------------------------------------------- #
# Applicant systems and careers pages (pure)
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("url", "system", "feed"),
    [
        (
            "https://boards.greenhouse.io/quillfeather",
            "greenhouse",
            ("greenhouse", "quillfeather"),
        ),
        (
            "https://boards.greenhouse.io/embed/job_board/js?for=quillfeather",
            "greenhouse",
            ("greenhouse", "quillfeather"),
        ),
        ("https://jobs.lever.co/pebblestone/abc", "lever", ("lever", "pebblestone")),
        ("https://jobs.ashbyhq.com/lanternloop", "ashby", ("ashby", "lanternloop")),
        (
            "https://hollowbrook.wd5.myworkdayjobs.com/en-US/External",
            "workday",
            ("workday", "hollowbrook|wd5|External"),
        ),
        (
            "https://careers.smartrecruiters.com/Brambleworks",
            "smartrecruiters",
            ("smartrecruiters", "Brambleworks"),
        ),
        (
            "https://quillfeather.recruitee.com/",
            "recruitee",
            ("recruitee", "quillfeather"),
        ),
        ("https://careers-copperkettle.icims.com/jobs/search", "icims", None),
        ("https://apply.workable.com/hollowbrook/", "workable", None),
        ("https://hollowbrook.bamboohr.com/careers", "bamboohr", None),
        ("https://hollowbrook.applytojob.com/apply", "jazzhr", None),
        ("https://www.greenhouse.io/", None, None),
        ("https://quillfeather.example/careers", None, None),
        ("not a link", None, None),
    ],
)
def test_ats_table(url, system, feed):
    hit = careers.ats_of(url)
    assert (hit.system if hit else None) == system
    assert (hit.feed if hit else None) == feed


def test_careers_links_and_posting_links():
    base = "https://lanternloop-clinic.example/"
    page = careers.scan(html("home_plain.html"), base)
    links = careers.careers_links(page, base)
    assert links == ["https://lanternloop-clinic.example/work-with-us/"]
    # Sign-in pages, emails and other sites are never followed.
    assert not any("sign-in" in u or "social" in u for u in links)
    listing = "https://lanternloop-clinic.example/work-with-us/"
    lst = careers.scan(html("careers_list.html"), listing)
    assert careers.posting_links(lst, listing) == [
        "https://lanternloop-clinic.example/work-with-us/it-support-specialist",
        "https://lanternloop-clinic.example/work-with-us/front-desk-coordinator",
    ]


def test_ats_links_from_anchors_and_frames():
    home = careers.scan(html("home_greenhouse.html"), "https://quillfeather.example/")
    assert [h.feed for h in careers.ats_links(home)] == [("greenhouse", "quillfeather")]
    icims = careers.scan(html("careers_icims.html"), "https://copperkettle.example/")
    hits = careers.ats_links(icims)
    assert [(h.label, h.feed) for h in hits] == [("iCIMS", None)]


def test_jsonld_postings():
    url = "https://lanternloop-clinic.example/work-with-us/it-support-specialist"
    sc = careers.scan(html("posting_jsonld.html"), url)
    (item,) = careers.postings(sc.ld, url, "Lantern Loop")
    assert item.source == "local_companies"
    assert item.title == "IT Support Specialist"
    assert item.company == "Lantern Loop Clinic"
    assert item.url == url
    assert item.place == "Maplecrest, TX"
    assert item.salary_min == 52000 and item.salary_max == 61000
    assert item.salary_period == "yearly" and "per year" in item.pay
    assert item.posted.date().isoformat() == "2026-11-27"
    assert item.job_type == "FULL_TIME"
    assert item.full and "Active Directory" in item.text and "<" not in item.text
    assert "LL-104" in item.source_id


def test_jsonld_lists_types_and_broken_blocks():
    blocks = [
        "{not json",
        json.dumps(
            {
                "@type": "ItemList",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "item": {
                            "@type": ["JobPosting"],
                            "title": "Help Desk Analyst",
                            "jobLocationType": "TELECOMMUTE",
                        },
                    },
                    {"@type": "JobPosting", "name": ""},
                ],
            }
        ),
    ]
    (item,) = careers.postings(blocks, "https://pebblestone.example/jobs", "Pebble")
    assert item.title == "Help Desk Analyst" and item.company == "Pebble"
    assert item.is_remote and item.place == "Remote"
    assert item.url == "https://pebblestone.example/jobs"
    assert careers.postings([], "https://x.example/", "X") == []


# --------------------------------------------------------------------------- #
# SSRF rules
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("addr", "ok"),
    [
        ("10.0.0.1", False),
        ("172.16.4.2", False),
        ("192.168.1.10", False),
        ("127.0.0.1", False),
        ("169.254.169.254", False),  # cloud metadata
        ("100.64.0.1", False),  # shared (carrier NAT)
        ("0.0.0.0", False),
        ("224.0.0.1", False),
        ("::1", False),
        ("fe80::1", False),
        ("fd00::1", False),
        ("::ffff:10.0.0.1", False),
        ("64:ff9b::a00:1", False),
        ("2002:a00:1::", False),
        ("not an ip", False),
        (PUBLIC, True),
        ("2606:4700:4700::1111", True),
    ],
)
def test_public_ip(addr, ok):
    assert fetch.public_ip(addr) is ok


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "ftp://quillfeather.example/",
        "http://user:pw@quillfeather.example/",
        "http://quillfeather.example:8080/",
        "http://localhost/",
        "http://printer.local/",
        "http://10.0.0.1/",
        "http://[::1]/",
        "http://169.254.169.254/latest/meta-data/",
    ],
)
def test_links_that_are_never_opened(url):
    with pytest.raises(fetch.Blocked):
        fetch.check_url(url)


@pytest.mark.asyncio
async def test_a_name_pointing_inside_is_refused(dns):
    dns["inside.example"] = ["10.0.0.5"]
    dns["both.example"] = [PUBLIC, "127.0.0.1"]
    web = Web({})
    async with web.client() as client:
        for host in ("inside.example", "both.example"):
            with pytest.raises(fetch.Blocked):
                await fetch.safe_get(client, f"https://{host}/")
    assert web.asked == []  # nothing was ever sent


@pytest.mark.asyncio
async def test_requests_go_to_the_checked_address(dns):
    web = Web({"quillfeather.example/": "<p>hi</p>"})
    async with web.client() as client:
        page = await fetch.safe_get(client, "https://quillfeather.example/")
    assert page.status == 200 and page.text == "<p>hi</p>"
    (req,) = web.requests
    assert req.url.host == PUBLIC  # pinned: no second lookup
    assert req.headers["host"] == "quillfeather.example"
    assert req.extensions["sni_hostname"] == "quillfeather.example"
    assert "JobEnhancerBot" in req.headers["user-agent"]


@pytest.mark.asyncio
async def test_redirects_stay_on_the_same_site(dns):
    web = Web(
        {
            "www.quillfeather.example/": httpx.Response(
                301, headers={"location": "https://quillfeather.example/home"}
            ),
            "quillfeather.example/home": "<p>home</p>",
            "quillfeather.example/away": httpx.Response(
                302, headers={"location": "http://169.254.169.254/latest/"}
            ),
            "quillfeather.example/other": httpx.Response(
                302, headers={"location": "https://elsewhere.example/"}
            ),
            "quillfeather.example/a": httpx.Response(302, headers={"location": "/b"}),
            "quillfeather.example/b": httpx.Response(302, headers={"location": "/c"}),
            "quillfeather.example/c": httpx.Response(302, headers={"location": "/d"}),
        }
    )
    async with web.client() as client:
        page = await fetch.safe_get(client, "https://www.quillfeather.example/")
        assert page.url == "https://quillfeather.example/home"
        with pytest.raises(fetch.Blocked) as exc:
            await fetch.safe_get(client, "https://quillfeather.example/other")
        assert exc.value.location == "https://elsewhere.example/"
        with pytest.raises(fetch.Blocked):
            await fetch.safe_get(client, "https://quillfeather.example/away")
        with pytest.raises(fetch.Blocked):  # more than MAX_REDIRECTS
            await fetch.safe_get(client, "https://quillfeather.example/a")
    assert not any(a.startswith(("elsewhere", "169.254")) for a in web.asked)
    assert "quillfeather.example/d" not in web.asked


@pytest.mark.asyncio
async def test_huge_and_odd_bodies_are_refused(dns):
    big = "x" * 5000
    web = Web(
        {
            "quillfeather.example/said-big": httpx.Response(
                200,
                headers={"content-type": "text/html", "content-length": "99999999"},
                text="small",
            ),
            "quillfeather.example/is-big": httpx.Response(
                200, headers={"content-type": "text/html"}, text=big
            ),
            "quillfeather.example/file.zip": httpx.Response(
                200, headers={"content-type": "application/zip"}, content=b"PK"
            ),
        }
    )
    async with web.client() as client:
        with pytest.raises(fetch.Blocked):
            await fetch.safe_get(client, "https://quillfeather.example/said-big")
        with pytest.raises(fetch.Blocked):
            await fetch.safe_get(
                client, "https://quillfeather.example/is-big", max_bytes=1000
            )
        with pytest.raises(fetch.Blocked):
            await fetch.safe_get(client, "https://quillfeather.example/file.zip")


# --------------------------------------------------------------------------- #
# robots.txt and the page budget
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_robots_txt_is_respected(dns):
    web = Web(
        {
            "quillfeather.example/robots.txt": (
                "User-agent: JobEnhancerBot\nDisallow: /careers\n\n"
                "User-agent: *\nDisallow:\n"
            ),
            "quillfeather.example/": "<p>home</p>",
            "quillfeather.example/careers": "<p>jobs</p>",
            "copperkettle.example/robots.txt": 500,
        }
    )
    async with web.client() as client:
        f = fetch.Fetcher(client)
        assert (await f.page("https://quillfeather.example/")).text == "<p>home</p>"
        assert await f.page("https://quillfeather.example/careers") is None
        # A robots.txt that can't be read: stay away.
        assert await f.page("https://copperkettle.example/") is None
    assert "quillfeather.example/careers" not in web.asked
    assert "copperkettle.example/" not in web.asked
    assert web.asked.count("quillfeather.example/robots.txt") == 1  # cached


@pytest.mark.asyncio
async def test_page_budget_and_sign_in_pages(dns):
    web = Web({"quillfeather.example/": "<p>home</p>"})
    async with web.client() as client:
        f = fetch.Fetcher(client, max_pages=1)
        assert await f.page("https://quillfeather.example/account/login") is None
        assert await f.page("https://quillfeather.example/") is not None
        assert await f.page("https://quillfeather.example/") is None  # spent
    assert web.asked == ["quillfeather.example/robots.txt", "quillfeather.example/"]


# --------------------------------------------------------------------------- #
# One company, end to end on saved pages
# --------------------------------------------------------------------------- #
async def check(web: Web, website: str, **kw) -> careers.Checked:
    async with web.client() as client:
        return await careers.check_company(
            fetch.Fetcher(client, **kw), "Some Company", website
        )


@pytest.mark.asyncio
async def test_homepage_links_to_its_applicant_system(dns):
    web = Web({"quillfeather.example/": html("home_greenhouse.html")})
    got = await check(web, "quillfeather.example")
    assert got.result == COMPANY_OPENINGS
    assert got.feeds == [("greenhouse", "quillfeather")]
    assert got.systems == ["Greenhouse"]
    assert got.pages == 1
    assert not any("greenhouse" in a or "login" in a for a in web.asked)


@pytest.mark.asyncio
async def test_plain_careers_page_and_jsonld_postings(dns):
    site = "lanternloop-clinic.example"
    web = Web(
        {
            f"{site}/": html("home_plain.html"),
            f"{site}/work-with-us/": html("careers_list.html"),
            f"{site}/work-with-us/it-support-specialist": html("posting_jsonld.html"),
        }
    )
    got = await check(web, f"https://{site}/about")
    assert got.result == COMPANY_OPENINGS
    assert got.careers_url == f"https://{site}/work-with-us/"
    assert [i.title for i in got.postings] == ["IT Support Specialist"]
    assert f"{site}/portal/sign-in" not in web.asked
    # Found on the first posting page: nothing more was read.
    assert f"{site}/work-with-us/front-desk-coordinator" not in web.asked


@pytest.mark.asyncio
async def test_a_system_the_bots_cant_read_is_named(dns):
    site = "copperkettle.example"
    web = Web(
        {f"{site}/": "<p>Insurance</p>", f"{site}/careers": html("careers_icims.html")}
    )
    got = await check(web, site)
    assert got.result == COMPANY_NONE
    assert got.systems == ["iCIMS"] and got.feeds == []
    assert "iCIMS" in got.why
    assert got.careers_url == f"https://{site}/careers"


@pytest.mark.asyncio
async def test_careers_redirect_to_an_applicant_system(dns):
    site = "pebblestone.example"
    web = Web(
        {
            f"{site}/": '<a href="/jobs">Jobs</a>',
            f"{site}/jobs": httpx.Response(
                302, headers={"location": "https://jobs.lever.co/pebblestone"}
            ),
        }
    )
    got = await check(web, site)
    assert got.feeds == [("lever", "pebblestone")] and got.result == COMPANY_OPENINGS
    assert not any(a.startswith("jobs.lever.co") for a in web.asked)


@pytest.mark.asyncio
async def test_no_careers_page_and_unreadable_sites(dns):
    web = Web({"hollowbrook.example/": "<p>We fix computers.</p>"})
    got = await check(web, "hollowbrook.example", max_pages=3)
    assert got.result == COMPANY_NO_CAREERS and got.pages == 3
    dns["inside.example"] = ["192.168.0.2"]
    got = await check(Web({}), "inside.example")
    assert got.result == COMPANY_NOT_CHECKED and "public" in got.why
    blocked = Web({"quiet.example/robots.txt": "User-agent: *\nDisallow: /\n"})
    got = await check(blocked, "quiet.example")
    assert got.result == COMPANY_NOT_CHECKED and "robots" in got.why
    assert blocked.asked == ["quiet.example/robots.txt"]


# --------------------------------------------------------------------------- #
# Discovery with the cache
# --------------------------------------------------------------------------- #
MAP_ANSWER = {
    "elements": [
        {
            "tags": {
                "name": "Quillfeather Labs",
                "website": "https://quillfeather.example",
            }
        },
        {
            "tags": {
                "name": "Lantern Loop Clinic",
                "website": "https://lanternloop-clinic.example",
            }
        },
        {"tags": {"name": "Brambleworks Hardware"}},
    ]
}


def map_pages(**more) -> dict:
    return {
        "nominatim.openstreetmap.org/search": [{"lat": "30.1", "lon": "-97.2"}],
        "overpass-api.de/api/interpreter": MAP_ANSWER,
        **more,
    }


@pytest.mark.asyncio
async def test_nearby_caches_a_week_and_search_is_off_without_key(
    db_session, monkeypatch
):
    monkeypatch.setattr(settings, "brave_search_api_key", "")
    web = Web(map_pages())
    async with web.client() as client:
        kw = {
            "place": "Maplecrest, TX",
            "country": "US",
            "titles": ["IT Support Specialist"],
            "radius_miles": 25,
        }
        found, notes = await discover.nearby(db_session, client, **kw)
        again, _ = await discover.nearby(db_session, client, **kw)
    assert [c.name for c in found] == [c.name for c in again]
    assert len(found) == 3 and notes[discover.MAP] == 3
    assert notes[discover.SEARCH] == "off (no search key)"
    # One map point and one category request, then the cache.
    assert web.asked.count("overpass-api.de/api/interpreter") == 1
    assert web.asked.count("nominatim.openstreetmap.org/search") == 1
    ua = web.requests[0].headers["user-agent"]
    assert ua.startswith("JobEnhancerBot/")
    assert await db_session.scalar(select(func.count()).select_from(LocalCache)) == 2
    # A week later it's asked again.
    for row in await db_session.scalars(select(LocalCache)):
        row.fetched_at = datetime.now(UTC) - timedelta(days=8)
    await db_session.flush()
    async with web.client() as client:
        await discover.nearby(db_session, client, **kw)
    assert web.asked.count("overpass-api.de/api/interpreter") == 2


@pytest.mark.asyncio
async def test_nearby_with_a_search_key(db_session, monkeypatch):
    monkeypatch.setattr(settings, "brave_search_api_key", "test-key")
    web = Web(
        map_pages(**{"api.search.brave.com/res/v1/web/search": recorded("brave")})
    )
    async with web.client() as client:
        found, notes = await discover.nearby(
            db_session,
            client,
            place="Maplecrest, TX",
            country="US",
            titles=["IT Support Specialist"],
            radius_miles=None,
        )
    assert notes[discover.SEARCH] == 2
    assert {c.source for c in found} == {discover.MAP, discover.SEARCH}
    brave = next(r for r in web.requests if r.url.host == "api.search.brave.com")
    assert brave.headers["x-subscription-token"] == "test-key"
    assert brave.url.params["q"] == (
        "IT Support Specialist employers near Maplecrest, TX"
    )


# --------------------------------------------------------------------------- #
# The engine step
# --------------------------------------------------------------------------- #
def local_sites(**more) -> dict:
    return map_pages(
        **{
            "quillfeather.example/": html("home_greenhouse.html"),
            "boards-api.greenhouse.io/v1/boards/quillfeather/jobs": recorded(
                "greenhouse"
            ),
            "lanternloop-clinic.example/": html("home_plain.html"),
            "lanternloop-clinic.example/work-with-us/": html("careers_list.html"),
            "lanternloop-clinic.example/work-with-us/it-support-specialist": html(
                "posting_jsonld.html"
            ),
            **more,
        }
    )


async def local_bot(db, user, track, **kw):
    return await make_bot(
        db,
        user,
        track,
        sources={"feeds": False, "apis": False, "local_companies": True},
        **kw,
    )


@pytest.mark.asyncio
async def test_a_local_companies_run(db_session, sessions, test_user, track, dns):
    bot = await local_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    web = Web(local_sites())
    async with web.client() as client:
        await engine.execute(run.id, sessions=sessions, apis=[], client=client)

    await db_session.refresh(run)
    assert run.status == RUN_DONE
    found = {
        (f.company, f.title): f
        for f in await db_session.scalars(
            select(ScoutFinding).where(ScoutFinding.run_id == run.id)
        )
    }
    assert set(found) == {
        ("Quillfeather Labs", "IT Support Specialist"),
        ("Lantern Loop Clinic", "IT Support Specialist"),
    }
    assert found[("Quillfeather Labs", "IT Support Specialist")].source == "greenhouse"
    clinic = found[("Lantern Loop Clinic", "IT Support Specialist")]
    assert clinic.source == "local_companies" and clinic.score_parts
    # The applicant system became a company feed, found by this step.
    feed = await db_session.scalar(select(CompanyFeed))
    assert (feed.ats, feed.board, feed.found_from) == (
        "greenhouse",
        "quillfeather",
        "local",
    )
    assert feed.last_status == "ok" and feed.last_fetched_at is not None
    # Remembered like Scout's companies (the 7-day rule).
    rows = {
        c.key: c
        for c in await db_session.scalars(
            select(ScoutCompany).where(ScoutCompany.user_id == test_user.id)
        )
    }
    assert set(rows) == {"quillfeather.example", "lanternloop-clinic.example"}
    assert all(r.last_result == COMPANY_OPENINGS for r in rows.values())
    assert rows["lanternloop-clinic.example"].careers_url.endswith("/work-with-us/")
    assert rows["lanternloop-clinic.example"].last_openings[0]["title"] == (
        "IT Support Specialist"
    )
    s = run.stats["by_source"]["local_companies"]
    info = s["companies"]
    assert info["checked"] == 2 and info["with_jobs"] == 2 and info["new_feeds"] == 1
    assert info["skipped"] == {"no_website": 1}
    assert info["found"]["map"] == 3 and info["found"]["yours"] == 0
    assert {c["name"]: c["from"] for c in info["list"]} == {
        "Quillfeather Labs": "map",
        "Lantern Loop Clinic": "map",
    }
    assert s["kept"] == 2
    assert s["found"] == 4  # 3 on the feed (one has no link) + 1 on the site
    assert s["dropped"] == {"too_senior": 1, "title_off": 1}

    # The next run: both were checked this week, and the map is cached.
    run2 = await start(db_session, test_user, bot)
    async with web.client() as client:
        await engine.execute(run2.id, sessions=sessions, apis=[], client=client)
    await db_session.refresh(run2)
    info2 = run2.stats["by_source"]["local_companies"]["companies"]
    assert info2["checked"] == 0
    assert info2["skipped"]["checked_recently"] == 2
    assert web.asked.count("overpass-api.de/api/interpreter") == 1


@pytest.mark.asyncio
async def test_never_check_and_remote_only(db_session, sessions, test_user, track, dns):
    db_session.add(
        ScoutCompany(
            user_id=test_user.id,
            key="quillfeather.example",
            name="Quillfeather Labs",
            website="https://quillfeather.example",
            times_checked=1,
            never_check=True,
        )
    )
    await db_session.commit()
    bot = await local_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    web = Web(local_sites())
    async with web.client() as client:
        await engine.execute(run.id, sessions=sessions, apis=[], client=client)
    await db_session.refresh(run)
    info = run.stats["by_source"]["local_companies"]["companies"]
    assert info["skipped"]["skipped_by_you"] == 1 and info["checked"] == 1
    assert "quillfeather.example/" not in web.asked

    remote = await local_bot(db_session, test_user, track, name="Remote", remote="only")
    run = await start(db_session, test_user, remote)
    web = Web({})
    async with web.client() as client:
        await engine.execute(run.id, sessions=sessions, apis=[], client=client)
    await db_session.refresh(run)
    assert "remote" in run.stats["by_source"]["local_companies"]["skipped"]
    assert web.asked == []


@pytest.mark.asyncio
async def test_pick_prefers_new_then_due_rechecks(db_session, test_user):
    now = datetime.now(UTC)
    for i, (result, days) in enumerate(
        [(COMPANY_NONE, 10), (COMPANY_OPENINGS, 9), (COMPANY_NONE, 2)]
    ):
        db_session.add(
            ScoutCompany(
                user_id=test_user.id,
                key=f"old{i}.example",
                name=f"Old {i}",
                website=f"https://old{i}.example",
                times_checked=1,
                last_result=result,
                last_checked_at=now - timedelta(days=days),
            )
        )
    await db_session.flush()
    cos = [
        discover.Company(f"Old {i}", f"https://old{i}.example", discover.SCOUT)
        for i in range(3)
    ] + [
        discover.Company("New", "https://new.example", discover.MAP),
        discover.Company("New again", "https://www.new.example/", discover.SEARCH),
        discover.Company("Board", "https://www.indeed.com/cmp/x", discover.SEARCH),
    ]
    picked, skipped = await local_run.pick(db_session, test_user.id, cos, 2, now=now)
    assert [co.name for co, _ in picked] == ["New", "Old 1"]  # openings first
    assert skipped == {"job_site": 1, "checked_recently": 1, "over_the_limit": 1}


# --------------------------------------------------------------------------- #
# Review of #101: one TLS check per site, robots on redirects, pacing
# --------------------------------------------------------------------------- #
_OK = b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nok"


class _Recorder(httpcore.AsyncMockBackend):
    """A network that answers every connection with one page, and records
    each TCP connection and TLS handshake (name and how it's verified)."""

    def __init__(self) -> None:
        super().__init__([_OK])
        self.tcp: list[tuple[str, int]] = []
        self.tls: list[tuple[str | None, bool, bool]] = []

    async def connect_tcp(self, host, port, timeout=None, **kw):
        self.tcp.append((host, port))
        stream = await super().connect_tcp(host, port, timeout, **kw)
        plain_start = stream.start_tls

        async def start_tls(ssl_context, server_hostname=None, timeout=None):
            self.tls.append(
                (
                    server_hostname,
                    ssl_context.check_hostname,
                    ssl_context.verify_mode == ssl.CERT_REQUIRED,
                )
            )
            return await plain_start(ssl_context, server_hostname, timeout)

        stream.start_tls = start_tls
        return stream


@pytest.mark.asyncio
@pytest.mark.parametrize("which", ["site client", "a pooling client"])
async def test_two_sites_on_one_address_each_get_their_own_tls(dns, which):
    """Shared hosting: two sites, one address. Each must get its own TLS
    handshake, verified for its own name (no connection reused)."""
    backend = _Recorder()
    if which == "site client":
        client = _REAL_OPEN_CLIENT()
        assert client.trust_env is False
    else:  # even a client that keeps connections: "Connection: close"
        client = httpx.AsyncClient()
    async with client:
        client._transport._pool._network_backend = backend
        for host in ("quillfeather.example", "copperkettle.example"):
            page = await fetch.safe_get(client, f"https://{host}/")
            assert page.text == "ok"
    assert backend.tcp == [(PUBLIC, 443), (PUBLIC, 443)]
    assert backend.tls == [
        ("quillfeather.example", True, True),
        ("copperkettle.example", True, True),
    ]


@pytest.mark.asyncio
async def test_pinned_requests_never_keep_the_connection(dns):
    web = Web({"quillfeather.example/": "<p>hi</p>"})
    async with web.client() as client:
        await fetch.safe_get(client, "https://quillfeather.example/")
    assert web.requests[0].headers["connection"] == "close"


@pytest.mark.asyncio
async def test_robots_txt_is_asked_before_a_redirect_is_followed(dns):
    web = Web(
        {
            "quillfeather.example/robots.txt": "User-agent: *\nDisallow: /private\n",
            "quillfeather.example/careers": httpx.Response(
                302, headers={"location": "/private/jobs"}
            ),
            "quillfeather.example/private/jobs": "<p>jobs</p>",
            "www.quillfeather.example/robots.txt": "User-agent: *\nDisallow: /\n",
            "quillfeather.example/team": httpx.Response(
                301, headers={"location": "https://www.quillfeather.example/team"}
            ),
            "www.quillfeather.example/team": "<p>team</p>",
        }
    )
    async with web.client() as client:
        f = fetch.Fetcher(client)
        assert await f.page("https://quillfeather.example/careers") is None
        # Another host on the same site has its own robots.txt.
        assert await f.page("https://quillfeather.example/team") is None
    assert "quillfeather.example/private/jobs" not in web.asked
    assert "www.quillfeather.example/robots.txt" in web.asked
    assert "www.quillfeather.example/team" not in web.asked


@pytest.mark.asyncio
async def test_map_services_are_paced_app_wide(monkeypatch, _no_pacing_waits):
    now = [100.0]
    monkeypatch.setattr(discover, "_clock", lambda: now[0])
    pace = discover.Pace(1.0)
    await pace.wait()
    now[0] += 0.25
    await pace.wait()
    now[0] += 5
    await pace.wait()
    assert _no_pacing_waits == [0.75]


@pytest.mark.asyncio
async def test_nominatim_and_overpass_wait_their_turn(db_session, _no_pacing_waits):
    discover.NOMINATIM_PACE.last = discover._clock()
    discover.OVERPASS_PACE.last = discover._clock()
    web = Web(map_pages())
    async with web.client() as client:
        await discover.nearby(
            db_session,
            client,
            place="Maplecrest, TX",
            country="US",
            titles=["IT Support Specialist"],
            radius_miles=10,
        )
    assert len(_no_pacing_waits) == 2 and all(0 < w <= 1 for w in _no_pacing_waits)
    assert "+https://" in web.requests[0].headers["user-agent"]  # a contact link
