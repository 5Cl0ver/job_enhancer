"""A company's careers page and applicant system, found by code (046 D).

From a company's website, ``check_company`` finds where it lists jobs:

1. the homepage's links (and embedded frames/scripts) to an applicant system
   (Greenhouse, Lever, Workday, iCIMS…: ``ATS_HOSTS``). One the bots can read
   (``feeds.detect``) becomes a company job feed; others are named;
2. otherwise its careers page: links whose words or path say careers / jobs /
   join us / work with us, then the usual paths (``COMMON_PATHS``); the page is
   checked again for applicant-system links;
3. otherwise job postings written into the pages themselves as JSON-LD
   (``JobPosting``), on the careers page or the posting pages it links to,
   read the way Job Catcher's reader reads them (structured data first).

Everything is read through ``fetch.Fetcher`` (public sites only, robots.txt,
a few pages per company, never a sign-in page). Parsing is pure.
"""

from __future__ import annotations

import json
import re
from collections import deque
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlsplit

from app.models.bots import LOCAL
from app.models.scout import (
    COMPANY_NO_CAREERS,
    COMPANY_NONE,
    COMPANY_NOT_CHECKED,
    COMPANY_OPENINGS,
)
from app.services.bots.feeds import detect, valid_board
from app.services.bots.local.fetch import Blocked, Fetcher, login_link
from app.services.bots.sources.base import (
    Item,
    SourceError,
    clean,
    from_iso,
    link,
    pay_text,
    plain,
)
from app.services.scout_companies import site_key

# (host, system, label): a link on this host (or under it) is that system's.
ATS_HOSTS: tuple[tuple[str, str, str], ...] = (
    ("boards.greenhouse.io", "greenhouse", "Greenhouse"),
    ("job-boards.greenhouse.io", "greenhouse", "Greenhouse"),
    ("jobs.lever.co", "lever", "Lever"),
    ("jobs.eu.lever.co", "lever", "Lever"),
    ("jobs.ashbyhq.com", "ashby", "Ashby"),
    ("jobs.smartrecruiters.com", "smartrecruiters", "SmartRecruiters"),
    ("careers.smartrecruiters.com", "smartrecruiters", "SmartRecruiters"),
    ("recruitee.com", "recruitee", "Recruitee"),
    ("myworkdayjobs.com", "workday", "Workday"),
    ("myworkdaysite.com", "workday", "Workday"),
    ("icims.com", "icims", "iCIMS"),
    ("apply.workable.com", "workable", "Workable"),
    ("jobs.workable.com", "workable", "Workable"),
    ("jobs.jobvite.com", "jobvite", "Jobvite"),
    ("bamboohr.com", "bamboohr", "BambooHR"),
    ("applytojob.com", "jazzhr", "JazzHR"),
    ("breezy.hr", "breezy", "Breezy HR"),
    ("recruiting.paylocity.com", "paylocity", "Paylocity"),
    ("recruiting.ultipro.com", "ukg", "UKG"),
    ("dayforcehcm.com", "dayforce", "Dayforce"),
    ("taleo.net", "taleo", "Taleo"),
    ("successfactors.com", "successfactors", "SAP SuccessFactors"),
    ("successfactors.eu", "successfactors", "SAP SuccessFactors"),
    ("paycomonline.net", "paycom", "Paycom"),
    ("workforcenow.adp.com", "adp", "ADP"),
    ("teamtailor.com", "teamtailor", "Teamtailor"),
    ("ats.rippling.com", "rippling", "Rippling"),
)
COMMON_PATHS = (
    "/careers",
    "/jobs",
    "/join-us",
    "/work-with-us",
    "/employment",
    "/about/careers",
    "/company/careers",
)
# Careers links followed from one page, and posting pages opened from one.
MAX_CAREER_LINKS = 4
MAX_POSTING_LINKS = 4
# Postings read from one page's structured data.
MAX_POSTINGS = 50

_CAREER_WORDS = re.compile(
    r"\b(?:careers?|jobs?|join\s+(?:us|our\s+team|the\s+team)|work\s+(?:with|for)\s+us"
    r"|employment|opportunit(?:y|ies)|openings?|we.?re\s+hiring|now\s+hiring"
    r"|vacanc(?:y|ies))\b",
    re.I,
)
_CAREER_PATH = re.compile(
    r"/(?:careers?|jobs?|join(?:-us)?|work-?with-?us|employment|opportunities"
    r"|openings|hiring|vacancies)(?:/|$|\.html?$)",
    re.I,
)
# A single posting under a careers path: /careers/front-desk-lead, /jobs/123.
_POSTING_PATH = re.compile(
    r"/(?:careers?|jobs?|positions?|openings?|opportunities|vacancies)/[^/?#]{3,}",
    re.I,
)


# --------------------------------------------------------------------------- #
# Applicant systems
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class AtsLink:
    system: str
    label: str
    url: str
    # (ats, board) when the bots can read its public list.
    feed: tuple[str, str] | None = None


def ats_of(url: str | None) -> AtsLink | None:
    """The applicant system a link is on, or None."""
    try:
        host = (urlsplit((url or "").strip()).hostname or "").lower()
    except ValueError:
        return None
    host = host.removeprefix("www.")
    for suffix, system, label in ATS_HOSTS:
        if host == suffix or host.endswith(f".{suffix}"):
            found = detect(url)
            feed = found if found and valid_board(*found) else None
            return AtsLink(system=system, label=label, url=str(url), feed=feed)
    return None


# --------------------------------------------------------------------------- #
# Reading a page
# --------------------------------------------------------------------------- #
@dataclass
class Scan:
    links: list[tuple[str, str]] = field(default_factory=list)  # (url, words)
    embeds: list[str] = field(default_factory=list)  # iframe/script/form urls
    ld: list[str] = field(default_factory=list)
    password: bool = False


class _Parser(HTMLParser):
    def __init__(self, base: str):
        super().__init__(convert_charrefs=True)
        self.base = base
        self.out = Scan()
        self._href: str | None = None
        self._words: list[str] = []
        self._ld: list[str] | None = None

    def _abs(self, value: str | None) -> str | None:
        value = (value or "").strip()
        if not value or value.startswith("#"):
            return None
        url = urljoin(self.base, value)
        return url if link(url) else None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "a":
            self._href = self._abs(a.get("href"))
            self._words = [a.get("title", ""), a.get("aria-label", "")]
        elif tag in ("iframe", "frame", "embed"):
            if url := self._abs(a.get("src")):
                self.out.embeds.append(url)
        elif tag == "form":
            if url := self._abs(a.get("action")):
                self.out.embeds.append(url)
        elif tag == "script":
            if "ld+json" in a.get("type", "").lower():
                self._ld = []
            elif url := self._abs(a.get("src")):
                self.out.embeds.append(url)
        elif tag == "input" and a.get("type", "").lower() == "password":
            self.out.password = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href:
            words = " ".join(" ".join(self._words).split())[:200]
            self.out.links.append((self._href, words))
            self._href = None
        elif tag == "script" and self._ld is not None:
            self.out.ld.append("".join(self._ld))
            self._ld = None

    def handle_data(self, data: str) -> None:
        if self._ld is not None:
            self._ld.append(data)
        elif self._href:
            self._words.append(data)


def scan(html: str, base: str) -> Scan:
    parser = _Parser(base)
    try:
        parser.feed(html or "")
        parser.close()
    except (AssertionError, ValueError):  # broken markup: keep what was read
        pass
    return parser.out


def _same_site(url: str, base: str) -> bool:
    key = site_key(url)
    return bool(key) and key == site_key(base)


def careers_links(page: Scan, base: str) -> list[str]:
    """The page's links to its own careers page: by their words first, then
    by their path."""
    by_words, by_path, seen = [], [], set()
    for url, words in page.links:
        clean_url = url.split("#", 1)[0]
        if clean_url in seen or not _same_site(clean_url, base):
            continue
        if login_link(clean_url):
            continue
        path = urlsplit(clean_url).path
        if _CAREER_WORDS.search(words):
            by_words.append(clean_url)
        elif _CAREER_PATH.search(path):
            by_path.append(clean_url)
        else:
            continue
        seen.add(clean_url)
    return (by_words + by_path)[:MAX_CAREER_LINKS]


def posting_links(page: Scan, base: str) -> list[str]:
    """Links to single postings on the company's own site."""
    here = base.split("#", 1)[0].rstrip("/")
    under = urlsplit(here).path.rstrip("/")
    out: list[str] = []
    for url, _words in page.links:
        clean_url = url.split("#", 1)[0]
        if (
            clean_url.rstrip("/") == here
            or clean_url in out
            or not _same_site(clean_url, base)
            or login_link(clean_url)
        ):
            continue
        path = urlsplit(clean_url).path
        # Under the careers page itself (/work-with-us/front-desk), or under a
        # usual careers path (/jobs/123).
        if (under and path.startswith(under + "/") and len(path) > len(under) + 3) or (
            _POSTING_PATH.search(path)
        ):
            out.append(clean_url)
    return out[:MAX_POSTING_LINKS]


def ats_links(page: Scan) -> list[AtsLink]:
    out: dict[tuple, AtsLink] = {}
    for url in [u for u, _ in page.links] + page.embeds:
        hit = ats_of(url)
        if hit is not None:
            out.setdefault(hit.feed or (hit.system,), hit)
    return list(out.values())


# --------------------------------------------------------------------------- #
# JSON-LD job postings
# --------------------------------------------------------------------------- #
def _types(node: dict) -> set[str]:
    t = node.get("@type")
    values = t if isinstance(t, list) else [t]
    return {str(v).rsplit("/", 1)[-1].lower() for v in values if v}


def _walk(node: Any, out: list[dict], depth: int = 0) -> None:
    if depth > 6 or len(out) >= MAX_POSTINGS:
        return
    if isinstance(node, list):
        for child in node:
            _walk(child, out, depth + 1)
    elif isinstance(node, dict):
        if "jobposting" in _types(node):
            out.append(node)
            return
        for key in ("@graph", "itemListElement", "item", "mainEntity"):
            if key in node:
                _walk(node[key], out, depth + 1)


def _name(value: Any) -> str:
    if isinstance(value, dict):
        return clean(value.get("name"), 255)
    if isinstance(value, list) and value:
        return _name(value[0])
    return clean(value, 255)


def _place(posting: dict) -> tuple[str, bool]:
    remote = "telecommute" in str(posting.get("jobLocationType") or "").lower()
    locs = posting.get("jobLocation")
    locs = locs if isinstance(locs, list) else [locs]
    places = []
    for loc in locs:
        if not isinstance(loc, dict):
            continue
        addr = loc.get("address")
        if isinstance(addr, dict):
            parts = [
                clean(addr.get(k), 80)
                for k in ("addressLocality", "addressRegion")
                if addr.get(k) and not isinstance(addr.get(k), dict)
            ]
            if not parts and isinstance(addr.get("addressCountry"), str):
                parts = [clean(addr["addressCountry"], 80)]
            if parts:
                places.append(", ".join(parts))
        elif isinstance(addr, str) and addr.strip():
            places.append(clean(addr, 120))
    place = "; ".join(dict.fromkeys(places))[:255]
    if not place and remote:
        place = "Remote"
    return place, remote


def _pay(posting: dict) -> tuple[str, int | None, int | None, str | None]:
    base = posting.get("baseSalary")
    if not isinstance(base, dict):
        return "", None, None, None
    value = base.get("value")
    unit = base.get("unitText")
    if isinstance(value, dict):
        unit = value.get("unitText") or unit
        low = value.get("minValue", value.get("value"))
        high = value.get("maxValue")
    else:
        low, high = value, None
    return pay_text(low, high, base.get("currency"), unit)


def postings(blocks: list[str], page_url: str, company: str) -> list[Item]:
    """The ``JobPosting``s in a page's JSON-LD blocks, as items. A posting
    without its own link uses the page's (one job per page is the usual)."""
    found: list[dict] = []
    for raw in blocks:
        try:
            data = json.loads(raw.strip().removeprefix("<!--").removesuffix("-->"))
        except (ValueError, TypeError):
            continue
        _walk(data, found)
    items: list[Item] = []
    for n, p in enumerate(found[:MAX_POSTINGS]):
        title = clean(p.get("title") or p.get("name"), 500)
        if not title:
            continue
        url = link(p.get("url")) or link(p.get("sameAs")) or page_url
        pay, low, high, period = _pay(p)
        place, remote = _place(p)
        text = plain(str(p.get("description") or ""))
        kind = p.get("employmentType")
        kind = ", ".join(map(str, kind)) if isinstance(kind, list) else kind
        ident = p.get("identifier")
        ident = ident.get("value") if isinstance(ident, dict) else ident
        items.append(
            Item(
                source=LOCAL,
                source_id=f"{LOCAL}:{url}:{clean(ident, 80) or n}",
                title=title,
                company=_name(p.get("hiringOrganization")) or clean(company, 255),
                url=url,
                place=place,
                pay=pay,
                posted=from_iso(p.get("datePosted")),
                text=text,
                full=bool(text),
                is_remote=remote,
                salary_min=low,
                salary_max=high,
                salary_period=period,
                job_type=clean(kind, 50) or None,
            )
        )
    return items


# --------------------------------------------------------------------------- #
# One company
# --------------------------------------------------------------------------- #
@dataclass
class Checked:
    """What a company's site had. ``result`` is one of Scout's company
    results (openings / none / no_careers / not_checked)."""

    result: str
    careers_url: str | None = None
    feeds: list[tuple[str, str]] = field(default_factory=list)
    systems: list[str] = field(default_factory=list)
    postings: list[Item] = field(default_factory=list)
    pages: int = 0
    why: str = ""


def homepage(website: str) -> str:
    w = (website or "").strip()
    parts = urlsplit(w if "//" in w else f"https://{w}")
    return f"{parts.scheme}://{parts.netloc}/"


class _Found:
    def __init__(self) -> None:
        self.feeds: list[tuple[str, str]] = []
        self.systems: list[str] = []
        self.system_url: str | None = None
        self.items: list[Item] = []
        self.seen: set[str] = set()

    def take_ats(self, hits: list[AtsLink]) -> None:
        for hit in hits:
            if hit.feed and hit.feed not in self.feeds:
                self.feeds.append(hit.feed)
            if hit.label not in self.systems:
                self.systems.append(hit.label)
            self.system_url = self.system_url or hit.url

    def take_items(self, items: list[Item]) -> None:
        for item in items:
            if item.source_id not in self.seen:
                self.seen.add(item.source_id)
                self.items.append(item)

    @property
    def done(self) -> bool:
        return bool(self.feeds or self.items)


async def check_company(fetcher: Fetcher, company: str, website: str) -> Checked:
    """Find the company's job list (see the module). Never raises for a site
    that can't be read: that's ``not_checked`` with a reason."""
    home = homepage(website)
    hit = ats_of(website)
    if hit is not None:  # the "website" is its job list already
        found = _Found()
        found.take_ats([hit])
        return _result(found, hit.url, fetcher)
    try:
        page = await fetcher.page(home)
    except Blocked as exc:
        if exc.location and (hit := ats_of(exc.location)):
            found = _Found()
            found.take_ats([hit])
            return _result(found, hit.url, fetcher)
        return Checked(COMPANY_NOT_CHECKED, why=str(exc), pages=fetcher.pages)
    except SourceError as exc:
        return Checked(COMPANY_NOT_CHECKED, why=str(exc), pages=fetcher.pages)
    if page is None:
        return Checked(
            COMPANY_NOT_CHECKED, why="its robots.txt asks bots not to", pages=0
        )
    if page.status >= 400:
        return Checked(
            COMPANY_NOT_CHECKED, why=f"answered {page.status}", pages=fetcher.pages
        )
    found = _Found()
    first = scan(page.text, page.url)
    found.take_ats(ats_links(first))
    found.take_items(postings(first.ld, page.url, company))
    if found.done:
        return _result(found, None, fetcher)

    careers_url: str | None = None
    origin = home.rstrip("/")
    queue: deque[tuple[str, str]] = deque(
        [(u, "careers") for u in careers_links(first, page.url)]
        + [(origin + p, "careers") for p in COMMON_PATHS]
    )
    tried = {page.url.rstrip("/"), home.rstrip("/")}
    while queue and fetcher.left > 0 and not found.done:
        url, kind = queue.popleft()
        if url.rstrip("/") in tried:
            continue
        tried.add(url.rstrip("/"))
        if (
            kind == "careers"
            and careers_url
            and url.startswith(origin + "/")
            and urlsplit(url).path in COMMON_PATHS
        ):
            continue  # one careers page found: the usual paths aren't needed
        try:
            got = await fetcher.page(url)
        except Blocked as exc:
            if exc.location and (hit := ats_of(exc.location)):
                found.take_ats([hit])
                careers_url = careers_url or url
            continue
        except SourceError:
            continue
        if got is None or got.status >= 400:
            continue
        sc = scan(got.text, got.url)
        if sc.password:
            continue
        if kind == "careers":
            careers_url = careers_url or got.url
        found.take_ats(ats_links(sc))
        found.take_items(postings(sc.ld, got.url, company))
        if kind == "careers" and not found.done:
            queue.extendleft(
                (u, "posting") for u in reversed(posting_links(sc, got.url))
            )
    return _result(found, careers_url, fetcher)


def _result(found: _Found, careers_url: str | None, fetcher: Fetcher) -> Checked:
    out = Checked(
        result=COMPANY_NO_CAREERS,
        careers_url=careers_url or found.system_url,
        feeds=found.feeds,
        systems=found.systems,
        postings=found.items,
        pages=fetcher.pages,
    )
    if found.done:
        out.result = COMPANY_OPENINGS
    elif found.systems:
        out.result = COMPANY_NONE
        out.why = f"uses {', '.join(found.systems)}, which the bot can't read yet"
    elif careers_url:
        out.result = COMPANY_NONE
        out.why = "its careers page has no job list the bot can read"
    else:
        out.why = "no careers page found"
    return out
