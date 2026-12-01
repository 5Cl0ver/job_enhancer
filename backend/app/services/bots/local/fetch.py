"""Reading a company's own website safely (spec 046 D, FR-023).

A "Local companies" run visits websites it learned from map data, search
results and the user's jobs, so the server must never be pointed at itself or
its network (SSRF). Every request here:

- is http(s) only, on the usual ports, with no ``user:password@`` in the link;
- resolves the host and checks EVERY address is public: no private, loopback,
  link-local (the cloud metadata address 169.254.169.254), shared, multicast
  or reserved address, including IPv4 hidden inside IPv6;
- then connects to that checked address (the name goes in the Host header and
  to TLS, so the certificate is still checked against it): a second lookup
  can't swap in another address;
- follows at most ``MAX_REDIRECTS`` redirects by hand, each checked again, and
  only within the same site (registrable domain);
- reads at most ``MAX_BYTES``, only web pages and text, within ``TOTAL_TIMEOUT``.

``Fetcher`` adds what a polite visitor does: robots.txt honoured for our name,
at most ``MAX_PAGES`` pages per company, and never a sign-in page.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from urllib.parse import SplitResult, urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser

import httpx

from app.services.bots.sources.base import USER_AGENT, SourceError
from app.services.scout_companies import site_key

logger = logging.getLogger(__name__)

MAX_REDIRECTS = 2
MAX_BYTES = 1_500_000
# Seconds per network step, and for one whole request (redirects included).
TIMEOUT = 10.0
TOTAL_TIMEOUT = 20.0
# Pages one company's site may be read for (robots.txt not counted).
MAX_PAGES = 6
_PORTS = {"http": 80, "https": 443}
_PAGE_TYPES = ("text/html", "application/xhtml+xml")
_TEXT_TYPES = ("text/plain",)
# Networks that carry another address inside (NAT64, 6to4, Teredo): never
# a company website, and the address inside could be a private one.
_TUNNELS = tuple(
    ipaddress.ip_network(n) for n in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16")
)
_LOGIN = re.compile(
    r"(?:^|[/_.-])(?:log-?in|sign-?in|signon|sso|auth|account|my-?account|register)"
    r"(?:$|[/_.?-])",
    re.I,
)


class Blocked(SourceError):
    """A link the server must not open (not public, another site, too big).
    ``location``: where a redirect to another site pointed (never opened; a
    careers page sent on to its applicant system still tells us which)."""

    def __init__(self, message: str, *, location: str | None = None):
        super().__init__(message)
        self.location = location


class NotAllowed(Blocked):
    """robots.txt asks bots not to open this link (a redirect's target)."""


@dataclass(frozen=True)
class Page:
    url: str
    status: int
    text: str
    content_type: str


async def resolve(host: str) -> list[str]:
    """The host's addresses (tests swap this out: no DNS in tests)."""
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


def public_ip(addr: str) -> bool:
    """A public internet address (never one inside a network)."""
    try:
        ip = ipaddress.ip_address(addr.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        elif any(ip in net for net in _TUNNELS):
            return False
    return bool(
        ip.is_global
        and not ip.is_multicast
        and not ip.is_reserved
        and not ip.is_link_local
        and not ip.is_loopback
        and not ip.is_private
    )


def check_url(url: str) -> SplitResult:
    """The link's parts when it may be opened at all (before DNS)."""
    try:
        parts = urlsplit((url or "").strip())
        port = parts.port
    except ValueError as exc:
        raise Blocked("not a web link") from exc
    if parts.scheme not in _PORTS or not parts.hostname:
        raise Blocked("not a web link")
    if parts.username is not None or parts.password is not None:
        raise Blocked("a link with a sign-in in it")
    if port is not None and port != _PORTS[parts.scheme]:
        raise Blocked("an unusual port")
    host = parts.hostname.lower().rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        raise Blocked("not a public address")
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        pass
    else:
        if not public_ip(host.strip("[]")):
            raise Blocked("not a public address")
    return parts


async def _checked_address(host: str) -> str:
    try:
        addrs = await resolve(host)
    except (OSError, UnicodeError) as exc:
        raise SourceError("couldn't find that site") from exc
    if not addrs:
        raise SourceError("couldn't find that site")
    # Every address must be public: a name that also points inside is refused.
    if not all(public_ip(a) for a in addrs):
        raise Blocked("not a public address")
    return addrs[0]


def login_link(url: str) -> bool:
    """A sign-in or account page (never opened)."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return True
    return bool(_LOGIN.search(parts.path) or _LOGIN.search(parts.hostname or ""))


def open_client() -> httpx.AsyncClient:
    """The client company sites are read with: no proxy or certificate
    settings from the environment, no redirects, and NO kept connections.
    Requests go to a checked address, and connections are pooled by address:
    a kept TLS connection made (and verified) for one site would otherwise be
    reused for another site on the same address (shared hosting), and that
    site's certificate never checked. Tests swap this out."""
    return httpx.AsyncClient(
        trust_env=False,
        follow_redirects=False,
        limits=httpx.Limits(max_keepalive_connections=0),
    )


Allow = Callable[[str], Awaitable[bool]]


async def safe_get(
    client: httpx.AsyncClient,
    url: str,
    *,
    text_ok: bool = False,
    max_bytes: int = MAX_BYTES,
    allow: Allow | None = None,
) -> Page:
    """One page from a public website (see the module's rules). A 4xx/5xx
    answer comes back as a ``Page`` with its status; anything unsafe raises
    ``Blocked``; a network failure raises ``SourceError``. ``allow`` (robots
    .txt) is asked before every redirect is followed: ``NotAllowed``."""
    try:
        return await asyncio.wait_for(
            _get(client, url, text_ok=text_ok, max_bytes=max_bytes, allow=allow),
            TOTAL_TIMEOUT,
        )
    except TimeoutError as exc:
        raise SourceError("timed out", retry=True) from exc


async def _get(
    client: httpx.AsyncClient,
    url: str,
    *,
    text_ok: bool,
    max_bytes: int,
    allow: Allow | None,
) -> Page:
    site = site_key(url)
    for hop in range(MAX_REDIRECTS + 1):
        if hop and allow is not None and not await allow(url):
            raise NotAllowed("its robots.txt asks bots not to")
        parts = check_url(url)
        host = parts.hostname.lower().rstrip(".")
        addr = await _checked_address(host)
        ip_host = f"[{addr}]" if ":" in addr else addr
        netloc = ip_host if parts.port is None else f"{ip_host}:{parts.port}"
        target = urlunsplit((parts.scheme, netloc, parts.path or "/", parts.query, ""))
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/plain" if text_ok else "text/html,application/xhtml+xml",
            "Host": host if parts.port is None else f"{host}:{parts.port}",
            # Never reused for another site on the same address (see
            # ``open_client``), even on a client that keeps connections.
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
                if 300 <= resp.status_code < 400:
                    where = resp.headers.get("location")
                    if not where:
                        raise SourceError(f"answered {resp.status_code}")
                    nxt = urljoin(url, where.strip())
                    if site is None or site_key(nxt) != site:
                        raise Blocked(
                            "sent to another site; not followed", location=nxt
                        )
                    url = nxt
                    continue
                return await _body(resp, url, text_ok=text_ok, max_bytes=max_bytes)
        except httpx.TimeoutException as exc:
            raise SourceError("timed out", retry=True) from exc
        except httpx.HTTPError as exc:
            raise SourceError("couldn't connect", retry=True) from exc
    raise Blocked("sent elsewhere too many times")


async def _body(
    resp: httpx.Response, url: str, *, text_ok: bool, max_bytes: int
) -> Page:
    ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
    if resp.status_code >= 400:
        return Page(url=url, status=resp.status_code, text="", content_type=ctype)
    allowed = _PAGE_TYPES + (_TEXT_TYPES if text_ok else ())
    if ctype and ctype not in allowed:
        raise Blocked("not a web page")
    try:
        size = int(resp.headers.get("content-length") or 0)
    except ValueError:
        size = 0
    if size > max_bytes:
        raise Blocked("page too big")
    body = bytearray()
    async for chunk in resp.aiter_bytes():
        body.extend(chunk)
        if len(body) > max_bytes:
            raise Blocked("page too big")
    text = bytes(body).decode(resp.encoding or "utf-8", errors="replace")
    return Page(url=url, status=resp.status_code, text=text, content_type=ctype)


# --------------------------------------------------------------------------- #
# A polite visitor: robots.txt and a page budget
# --------------------------------------------------------------------------- #
def robots_rules(status: int, text: str) -> RobotFileParser:
    """robots.txt as rules. Missing (404 and other 4xx) = everything allowed;
    401/403 or a server error = nothing allowed (the cautious reading)."""
    rp = RobotFileParser()
    if status == 200:
        rp.parse(text.splitlines())
    elif status in (401, 403) or status >= 500:
        rp.disallow_all = True
    else:
        rp.allow_all = True
    return rp


@dataclass
class Fetcher:
    """Reads one company's site: robots.txt first, ``max_pages`` at most."""

    client: httpx.AsyncClient
    max_pages: int = MAX_PAGES
    pages: int = 0
    _robots: dict[str, RobotFileParser] = field(default_factory=dict)

    @property
    def left(self) -> int:
        return self.max_pages - self.pages

    async def allowed(self, url: str) -> bool:
        parts = check_url(url)
        origin = f"{parts.scheme}://{parts.netloc.lower()}"
        rules = self._robots.get(origin)
        if rules is None:
            try:
                got = await safe_get(self.client, f"{origin}/robots.txt", text_ok=True)
                rules = robots_rules(got.status, got.text)
            except Blocked as exc:
                if not exc.location:
                    raise  # the site itself isn't safe to open
                rules = robots_rules(404, "")  # sent elsewhere: as if missing
            except SourceError:
                rules = robots_rules(503, "")  # unreachable: stay away
            self._robots[origin] = rules
        return rules.can_fetch(USER_AGENT, url)

    async def page(self, url: str) -> Page | None:
        """The page, or None when robots.txt says no, it's a sign-in page or
        the budget is spent. Raises ``Blocked`` / ``SourceError``."""
        if self.left <= 0 or login_link(url):
            return None
        if not await self.allowed(url):
            return None
        self.pages += 1
        try:
            got = await safe_get(self.client, url, allow=self.allowed)
        except NotAllowed:
            return None  # sent on to a page robots.txt keeps us out of
        # Sent on to a sign-in page: not read.
        return None if login_link(got.url) else got
