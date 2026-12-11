"""Forward your job emails: any email, no password (spec 070).

Each user can get a private address, ``jobs-<token>@<INBOUND_DOMAIN>``. A mail
service in front of the app (Cloudflare Email Routing + an Email Worker; see
``specs/070-forward-inbox``) POSTs every message sent there to
``/v1/email/inbound``. This module:

- makes and replaces the address (:func:`get_or_create`, :func:`rotate`);
- checks the request came from that mail service (:func:`authorized`);
- reads the request in the shapes mail services send (:func:`read_payload`):
  the raw message (Cloudflare), JSON with the raw message (Forward Email,
  Postmark), or a form (Mailgun ``body-mime``, SendGrid raw);
- unwraps a forwarded email (:func:`unwrap`) so the ORIGINAL sender, subject,
  date and text are what gets read; and
- runs the same classify → match → store path an email found over IMAP takes
  (:func:`receive` calls ``email_scan.detect_events`` with one message).

Nothing of the email is kept beyond what an IMAP-found update keeps (sender,
subject, date, the verdict): no body, no attachments.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import email
import hashlib
import hmac
import json
import re
import secrets
import string
import time
import uuid
from bisect import bisect_right
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta, timezone
from email.message import Message
from email.parser import BytesParser
from email.utils import getaddresses, parseaddr, parsedate_to_datetime
from itertools import accumulate
from urllib.parse import parse_qsl, urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.detected_event import STATUS_SKIPPED, DetectedEvent
from app.models.email_forward import EmailForward
from app.services import job_links
from app.services.email_imap import _parse_message
from app.services.email_scan import SCAN_TEXT_LIMIT, EmailMessage, detect_events
from app.services.email_text import PARSE_FAILED, clean_header, newest_text

# --------------------------------------------------------------------------- #
# The address
# --------------------------------------------------------------------------- #
LOCAL_PREFIX = "jobs-"
TOKEN_LEN = 10
_TOKEN_CHARS = string.ascii_lowercase + string.digits
# "jobs-<token>", also after a "+" or "." (a service's own plus-addressing,
# e.g. Postmark's "hash+jobs-<token>@inbound…").
_LOCAL_RE = re.compile(rf"(?:^|[+.]){LOCAL_PREFIX}([a-z0-9]{{{TOKEN_LEN}}})$")

# Where a forwarded email lives in DetectedEvent: no folder, no UID.
FORWARDED_FOLDER = "FORWARDED"

# The biggest message accepted (raw, with attachments). Job emails are small;
# a forward with a big attachment is refused rather than tying up the server.
MAX_INBOUND_BYTES = 10 * 1024 * 1024

# How old a signed request may be (replays).
SIGNATURE_MAX_AGE = 300

# last_result values
RESULT_UPDATE = "update"  # an update about a job (or one to answer)
RESULT_NOTHING = "nothing_new"  # read, nothing about the user's jobs
RESULT_DUPLICATE = "duplicate"  # this email was already received
RESULT_NO_TEXT = "no_text"  # nothing readable (an image, an empty email)
RESULT_CONFIRMATION = "confirmation"  # a mail service asking to confirm


def enabled() -> bool:
    """Forwarding is on only when the owner set both the domain and secret."""
    return bool(settings.inbound_domain.strip() and settings.inbound_secret.strip())


def new_token() -> str:
    """10 random lowercase letters and digits (about 52 bits): unguessable,
    unrelated to the user id, short enough to read out."""
    return "".join(secrets.choice(_TOKEN_CHARS) for _ in range(TOKEN_LEN))


def address_of(token: str) -> str:
    return f"{LOCAL_PREFIX}{token}@{settings.inbound_domain.strip().lower()}"


def token_from_address(address: str) -> str | None:
    """The token in ``jobs-<token>@<INBOUND_DOMAIN>``, else None (another
    domain, or not one of ours)."""
    addr = parseaddr(address or "")[1].strip().lower()
    local, _, domain = addr.rpartition("@")
    if not local or domain != settings.inbound_domain.strip().lower():
        return None
    m = _LOCAL_RE.search(local)
    return m.group(1) if m else None


async def get_forward(db: AsyncSession, user_id: uuid.UUID) -> EmailForward | None:
    return await db.scalar(select(EmailForward).where(EmailForward.user_id == user_id))


async def get_or_create(db: AsyncSession, user_id: uuid.UUID) -> EmailForward:
    """The user's forwarding address, made on first ask."""
    row = await get_forward(db, user_id)
    if row is not None:
        return row
    for _ in range(5):  # a token clash is ~impossible; retry anyway
        row = EmailForward(id=uuid.uuid4(), user_id=user_id, token=new_token())
        try:
            async with db.begin_nested():
                db.add(row)
            return row
        except IntegrityError:
            existing = await get_forward(db, user_id)
            if existing is not None:  # made by a request at the same moment
                return existing
    raise RuntimeError("could not make a forwarding address")


async def rotate(db: AsyncSession, user_id: uuid.UUID) -> EmailForward:
    """A new address; the old one stops working at once. Updates already
    found stay (they point at this row, not at the token)."""
    row = await get_or_create(db, user_id)
    for _ in range(5):
        token = new_token()
        if await db.scalar(select(EmailForward.id).where(EmailForward.token == token)):
            continue
        row.token = token
        row.rotated_at = datetime.now(tz=UTC)
        row.confirm_code = row.confirm_link = row.confirm_from = None
        row.confirm_at = None
        await db.flush()
        return row
    raise RuntimeError("could not make a forwarding address")


# --------------------------------------------------------------------------- #
# Who is calling: the mail service, proven by the shared secret
# --------------------------------------------------------------------------- #
def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def _hmac_hex(secret: str, data: bytes) -> str:
    return hmac.new(secret.encode(), data, hashlib.sha256).hexdigest()


def _fresh(timestamp: str, now: float) -> bool:
    try:
        return abs(now - float(timestamp)) <= SIGNATURE_MAX_AGE
    except ValueError:
        return False


def authorized(
    headers: Mapping[str, str],
    body: bytes,
    form: Mapping[str, str] | None = None,
    now: float | None = None,
) -> bool:
    """Did the mail service send this? Any ONE of:

    - ``X-Inbound-Secret: <secret>`` (the Cloudflare Worker we ship);
    - ``X-Inbound-Signature: sha256=<hex>`` with ``X-Inbound-Timestamp``: an
      HMAC-SHA256 of ``"<timestamp>." + body``, at most 5 minutes old;
    - ``Authorization: Bearer <secret>``, or Basic auth whose password is the
      secret (Postmark / CloudMailin put it in the webhook URL);
    - Mailgun's signature (form fields ``timestamp``, ``token``,
      ``signature`` = HMAC-SHA256 of timestamp+token, keyed with the secret).

    Every comparison is constant-time. Off (no secret) → never authorized.
    """
    secret = settings.inbound_secret.strip()
    if not secret:
        return False
    now = time.time() if now is None else now
    h = {k.lower(): v for k, v in headers.items()}

    if (given := h.get("x-inbound-secret")) and _same(given.strip(), secret):
        return True

    sig, ts = h.get("x-inbound-signature", ""), h.get("x-inbound-timestamp", "")
    if sig and ts and _fresh(ts, now):
        want = _hmac_hex(secret, ts.encode() + b"." + body)
        if _same(sig.strip().removeprefix("sha256="), want):
            return True

    auth = h.get("authorization", "")
    scheme, _, value = auth.partition(" ")
    if scheme.lower() == "bearer" and value and _same(value.strip(), secret):
        return True
    if scheme.lower() == "basic" and value:
        try:
            decoded = base64.b64decode(value.strip(), validate=True).decode()
        except (binascii.Error, UnicodeDecodeError):
            decoded = ""
        password = decoded.partition(":")[2]
        if password and _same(password, secret):
            return True

    if form:
        ts, tok, sig = (form.get(k, "") for k in ("timestamp", "token", "signature"))
        if (
            ts
            and tok
            and sig
            and _fresh(ts, now)
            and _same(sig, _hmac_hex(secret, (ts + tok).encode()))
        ):
            return True
    return False


# --------------------------------------------------------------------------- #
# Resend Receiving: the $0 option with no domain of your own
# --------------------------------------------------------------------------- #
# Resend receives mail for any address at the account's <id>.resend.app and
# sends a Svix-signed ``email.received`` webhook with metadata only; the email
# itself is fetched with the Resend API key the app already has for the digest
# (RESEND_API_KEY). INBOUND_SECRET is then the webhook's ``whsec_…`` secret.
RESEND_API = "https://api.resend.com"


def is_svix(headers: Mapping[str, str]) -> bool:
    h = {k.lower() for k in headers}
    return {"svix-id", "svix-timestamp", "svix-signature"} <= h


def svix_authorized(
    headers: Mapping[str, str], body: bytes, now: float | None = None
) -> bool:
    """A Svix signature (Resend webhooks): HMAC-SHA256 of
    ``"<svix-id>.<svix-timestamp>.<body>"`` keyed with the base64 part of the
    ``whsec_`` secret, base64 in ``svix-signature`` as ``v1,<sig>`` (several,
    space-separated). At most 5 minutes old."""
    secret = settings.inbound_secret.strip()
    if not secret.startswith("whsec_"):
        return False
    try:
        key = base64.b64decode(secret.removeprefix("whsec_"))
    except (binascii.Error, ValueError):
        return False
    h = {k.lower(): v for k, v in headers.items()}
    msg_id, ts = h.get("svix-id", ""), h.get("svix-timestamp", "")
    if not msg_id or not _fresh(ts, time.time() if now is None else now):
        return False
    signed = f"{msg_id}.{ts}.".encode() + body
    want = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
    for part in h.get("svix-signature", "").split():
        version, _, sig = part.partition(",")
        if version == "v1" and _same(sig, want):
            return True
    return False


def _mime_from_parts(data: Mapping) -> bytes:
    """A plain message built from Resend's parsed fields, when it gives no
    raw download (headers, subject, text)."""
    from email.message import EmailMessage as Mime

    m = Mime()
    headers = data.get("headers") if isinstance(data.get("headers"), dict) else {}
    m["From"] = str(data.get("from") or headers.get("from") or "")
    m["To"] = ", ".join(_as_list(data.get("to")))
    m["Subject"] = str(data.get("subject") or "")
    for name in ("date", "message-id"):
        if headers.get(name):
            m[name.title()] = str(headers[name])
    if data.get("message_id") and "Message-Id" not in m:
        m["Message-ID"] = str(data["message_id"])
    m.set_content(str(data.get("text") or ""))
    return m.as_bytes()


async def resend_payload(
    event: Mapping, client: httpx.AsyncClient | None = None
) -> Payload:
    """The email behind a Resend ``email.received`` webhook: fetched with the
    API key, its raw MIME downloaded (size-capped)."""
    data = event.get("data") if isinstance(event.get("data"), dict) else {}
    email_id = str(data.get("email_id") or "")
    if not email_id or not settings.resend_api_key:
        raise NotAnEmail("no email id, or no RESEND_API_KEY")
    recipients = _as_list(data.get("received_for")) + _as_list(data.get("to"))
    own = client is None
    client = client or httpx.AsyncClient(timeout=20)
    try:
        r = await client.get(
            f"{RESEND_API}/emails/receiving/{email_id}",
            headers={"Authorization": f"Bearer {settings.resend_api_key}"},
        )
        if r.status_code != 200:
            raise NotAnEmail(f"Resend answered {r.status_code}")
        full = r.json()
        raw_info = full.get("raw") if isinstance(full.get("raw"), dict) else None
        url = (raw_info or {}).get("download_url")
        raw = b""
        if url and urlsplit(url).scheme == "https":
            async with client.stream("GET", url) as dl:
                if dl.status_code == 200:
                    chunks = bytearray()
                    async for chunk in dl.aiter_bytes():
                        chunks += chunk
                        if len(chunks) > MAX_INBOUND_BYTES:
                            raise TooBig()
                    raw = bytes(chunks)
        if not raw:
            raw = _mime_from_parts(full)
    except httpx.HTTPError as e:
        raise NotAnEmail("could not fetch from Resend") from e
    finally:
        if own:
            await client.aclose()
    recipients += _as_list(full.get("received_for")) + _as_list(full.get("to"))
    return Payload(raw, recipients)


class TooBig(ValueError):
    """Over MAX_INBOUND_BYTES."""


# --------------------------------------------------------------------------- #
# What was sent: the raw message, and who it was for
# --------------------------------------------------------------------------- #
class NotAnEmail(ValueError):
    """The request held no email we can read."""


@dataclass
class Payload:
    raw: bytes
    # Envelope recipients first (the service knows who it delivered to).
    recipients: list[str] = field(default_factory=list)


def _as_list(value) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return _as_list(
            value.get("Email") or value.get("email") or value.get("address")
        )
    if isinstance(value, list | tuple):
        return [s for v in value for s in _as_list(v)]
    return []


_RAW_KEYS = ("raw", "RawEmail", "body-mime", "email", "mime")
_RCPT_KEYS = (
    "recipient",
    "recipients",
    "OriginalRecipient",
    "to",
    "To",
    "ToFull",
)


def _from_mapping(data: Mapping) -> Payload:
    raw = next((data[k] for k in _RAW_KEYS if isinstance(data.get(k), str)), None)
    if not raw:
        raise NotAnEmail("no raw message in the request")
    rcpts: list[str] = []
    envelope = data.get("envelope")
    if isinstance(envelope, str):  # SendGrid sends the envelope as JSON text
        try:
            envelope = json.loads(envelope)
        except ValueError:
            envelope = None
    if isinstance(envelope, dict):
        rcpts += _as_list(envelope.get("to"))
    for k in _RCPT_KEYS:
        rcpts += _as_list(data.get(k))
    return Payload(raw.encode("utf-8", "surrogateescape"), rcpts)


def read_payload(
    content_type: str,
    body: bytes,
    headers: Mapping[str, str],
    form: Mapping[str, str] | None = None,
) -> Payload:
    """The raw RFC 822 message and its recipients, from whatever shape the
    mail service posts. Raises :class:`NotAnEmail` when there is none."""
    ctype = (content_type or "").split(";")[0].strip().lower()
    h = {k.lower(): v for k, v in headers.items()}
    envelope = _as_list(h.get("x-envelope-to"))
    if form is not None:
        p = _from_mapping(form)
    elif ctype == "application/json":
        try:
            data = json.loads(body)
        except ValueError as e:
            raise NotAnEmail("bad JSON") from e
        if not isinstance(data, dict):
            raise NotAnEmail("bad JSON")
        p = _from_mapping(data)
    elif ctype == "application/x-www-form-urlencoded":
        p = _from_mapping(dict(parse_qsl(body.decode("utf-8", "replace"))))
    else:  # message/rfc822, text/plain, application/octet-stream, none
        p = Payload(body)
    p.recipients = envelope + p.recipients
    if not p.raw.strip():
        raise NotAnEmail("empty message")
    return p


# The message's own headers that can name our address (after the envelope).
_RCPT_HEADERS = (
    "Delivered-To",
    "X-Original-To",
    "X-Forwarded-To",
    "Envelope-To",
    "To",
    "Cc",
)


def recipients_of(msg: Message) -> list[str]:
    values = [str(v) for name in _RCPT_HEADERS for v in (msg.get_all(name) or [])]
    return [a for _, a in getaddresses(values) if a]


def header_recipients(raw: bytes) -> list[str]:
    """Recipients from the headers alone: the body isn't parsed, so an email
    to no one costs next to nothing."""
    try:
        head = BytesParser().parsebytes(raw, headersonly=True)
    except Exception:  # noqa: BLE001 — a broken header block names no one
        return []
    return recipients_of(head)


def first_token(candidates: Iterable[str]) -> str | None:
    for c in candidates:
        for _, addr in getaddresses([c]):
            if tok := token_from_address(addr):
                return tok
    return None


# --------------------------------------------------------------------------- #
# Unwrapping a forward
# --------------------------------------------------------------------------- #
# The line a mail app puts above a forwarded email:
#   Gmail     ---------- Forwarded message ---------
#   Yahoo     ----- Forwarded Message -----
#   Proton    ------- Forwarded Message -------
#   Apple     Begin forwarded message:
#   Outlook   ________________________________   (then From: … Sent: …)
#   Outlook   -----Original Message-----
_MARKER = re.compile(
    r"^[ \t>]*(?:-{2,}[ \t]*(?:Forwarded message|Original message)[ \t]*-{2,}"
    r"|Begin forwarded message:"
    r"|_{10,})[ \t]*$",
    re.I | re.M,
)
_FIELD = re.compile(
    r"^[ \t>*]*(From|Sent|Date|To|Cc|Bcc|Subject|Reply-To)[ \t*]*:[ \t*]*(.*?)[ \t*]*$",
    re.I,
)
_FWD_PREFIX = re.compile(r"^(?:\s*(?:fwd?|fw|tr|wg|rv|enc)\s*:\s*)+", re.I)
# A From: line in plain text with no marker above it (Outlook on the web, or
# a client that dropped the marker): only trusted on a "Fwd:" subject.
_BARE_FROM = re.compile(r"^[ \t>*]*From[ \t*]*:", re.I | re.M)


# How much of the text is searched for a forward wrapper, and how many
# wrapper candidates are tried (spec 070 review: no quadratic work).
UNWRAP_LIMIT = 200_000
_MAX_WRAPPERS = 25


@dataclass
class Original:
    """The forwarded email as it was first sent."""

    from_addr: str
    subject: str
    date: datetime | None
    body: str
    wrapped: bool


def strip_fwd(subject: str) -> str:
    return _FWD_PREFIX.sub("", subject or "").strip()


def _clean_from(value: str) -> str:
    """ "Acme Careers [mailto:jobs@acme.example]" → "Acme Careers <jobs@…>"."""
    value = clean_header(value)
    m = re.match(r"^(.*?)\s*\[mailto:([^\]]+)\]\s*$", value, re.I)
    if m:
        name, addr = m.group(1).strip().strip('"'), m.group(2).strip()
        return f"{name} <{addr}>" if name else addr
    m = re.match(r"^(.*?)\s*<\s*mailto:([^>]+)>\s*$", value, re.I)
    if m:
        name, addr = m.group(1).strip().strip('"'), m.group(2).strip()
        return f"{name} <{addr}>" if name else addr
    return value


_TZ = {
    "UTC": 0,
    "GMT": 0,
    "EST": -5,
    "EDT": -4,
    "CST": -6,
    "CDT": -5,
    "MST": -7,
    "MDT": -6,
    "PST": -8,
    "PDT": -7,
    "AKST": -9,
    "AKDT": -8,
    "HST": -10,
    "BST": 1,
    "CET": 1,
    "CEST": 2,
}
_WEEKDAY = re.compile(
    r"\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?\b\.?",
    re.I,
)
_FORMATS = (
    "%B %d %Y %I:%M %p",
    "%B %d %Y %I:%M:%S %p",
    "%b %d %Y %I:%M %p",
    "%b %d %Y %I:%M:%S %p",
    "%d %B %Y %I:%M %p",
    "%d %b %Y %I:%M %p",
    "%B %d %Y %H:%M",
    "%B %d %Y %H:%M:%S",
    "%b %d %Y %H:%M",
    "%b %d %Y %H:%M:%S",
    "%d %B %Y %H:%M",
    "%d %B %Y %H:%M:%S",
    "%d %b %Y %H:%M",
    "%d %b %Y %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y-%m-%d %H:%M:%S",
    "%m/%d/%Y %I:%M %p",
    "%m/%d/%Y %H:%M",
)


def parse_wrapper_date(value: str) -> datetime | None:
    """A forward header's date, in the many ways mail apps write it:
    "Mon, Dec 1, 2026 at 9:14 AM", "December 1, 2026 at 9:14:00 AM PST",
    "Monday, December 1, 2026 9:14 AM", "On Monday, December 1st, 2026 at
    9:14 AM", or RFC 5322. No time zone → read as UTC. None if unreadable."""
    value = (value or "").strip()
    if not value:
        return None
    # RFC 5322 only: that parser ignores "PM", so a 12-hour time isn't its.
    if not re.search(r"\b[ap]\.?m\b", value, re.I):
        try:
            d = parsedate_to_datetime(value)
            if d is not None:
                return d if d.tzinfo else d.replace(tzinfo=UTC)
        except (TypeError, ValueError, IndexError):
            pass
    text = re.sub(r"^\s*on\s+", "", value, flags=re.I)
    text = _WEEKDAY.sub(" ", text)
    text = re.sub(r"\bat\b", " ", text, flags=re.I)
    text = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", text)
    text = text.replace(",", " ").replace(" ", " ")
    offset = None
    m = re.search(r"\s(?:GMT|UTC)?([+-])(\d{1,2}):?(\d{2})?\s*$", text)
    if m:
        sign = -1 if m.group(1) == "-" else 1
        offset = sign * timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0))
        text = text[: m.start()]
    else:
        m = re.search(r"\s\(?([A-Z]{2,4})\)?\s*$", text)
        if m and m.group(1) in _TZ:
            offset = timedelta(hours=_TZ[m.group(1)])
            text = text[: m.start()]
    text = re.sub(r"\s+", " ", text).strip()
    for fmt in _FORMATS:
        try:
            d = datetime.strptime(text, fmt)
        except ValueError:
            continue
        return d.replace(tzinfo=timezone(offset) if offset is not None else UTC)
    return None


def _header_block(lines: list[str], start: int) -> tuple[dict[str, str], int] | None:
    """Read "From: / Date: / Subject: / To:" lines from ``start``; the fields
    and the index of the first body line, or None if it isn't such a block."""
    i = start
    while i < len(lines) and not lines[i].strip(" \t>"):
        i += 1  # blank lines under the marker
    fields: dict[str, str] = {}
    last = None
    wrapped = 0  # continuation lines of the current field
    end = min(len(lines), i + 20)
    while i < end:
        line = lines[i]
        if not line.strip(" \t>"):
            break  # the blank line between the block and the original text
        m = _FIELD.match(line)
        if m:
            last, wrapped = m.group(1).lower(), 0
            fields.setdefault(last, m.group(2))
        elif last in ("to", "cc", "bcc") and wrapped < 6:
            fields[last] += " " + line.strip()  # a long list, wrapped
            wrapped += 1
        elif last in ("subject", "from") and wrapped < 1:
            fields[last] += " " + line.strip()  # a long subject, wrapped
            wrapped += 1
        else:
            break
        i += 1
    if "from" not in fields or not ({"subject", "date", "sent"} & set(fields)):
        return None
    return fields, i


def _unquote(text: str) -> str:
    """Drop one level of "> " when every non-blank line has it."""
    lines = text.split("\n")
    body = [ln for ln in lines if ln.strip()]
    if body and all(ln.lstrip().startswith(">") for ln in body):
        return "\n".join(re.sub(r"^\s*> ?", "", ln) for ln in lines)
    return text


def unwrap(msg: EmailMessage) -> Original:
    """The original email inside a forward, else the email as it is (a
    forwarding rule usually resends it untouched)."""
    # Only the top is searched (a wrapper sits near it), and each line's
    # number is worked out once: a body of nothing but markers stays cheap.
    text = (msg.body or "")[:UNWRAP_LIMIT]
    lines = text.split("\n")
    line_starts = list(accumulate((len(ln) + 1 for ln in lines[:-1]), initial=0))

    def line_of(pos: int) -> int:
        return bisect_right(line_starts, pos) - 1

    starts: list[int] = []
    for m in _MARKER.finditer(text):
        starts.append(line_of(m.end()) + 1)
        if len(starts) >= _MAX_WRAPPERS:
            break
    if not starts and _FWD_PREFIX.match(msg.subject or ""):
        for m in _BARE_FROM.finditer(text):
            starts.append(line_of(m.start()))
            if len(starts) >= _MAX_WRAPPERS:
                break
    for start in starts:
        found = _header_block(lines, start)
        if found is None:
            continue
        fields, body_at = found
        date_text = fields.get("date") or fields.get("sent") or ""
        body = _unquote("\n".join(lines[body_at:])).strip()
        return Original(
            from_addr=_clean_from(fields["from"]),
            subject=clean_header(fields.get("subject", "")) or strip_fwd(msg.subject),
            date=parse_wrapper_date(date_text) or msg.date,
            body=body,
            wrapped=True,
        )
    body = msg.body or ""
    return Original(msg.from_addr, msg.subject, msg.date, body, wrapped=False)


def _newest(full: str) -> str:
    newest = newest_text(full)
    if sum(ch.isalnum() for ch in newest) < 20:
        return full
    return newest


def _attached_email(parsed: Message) -> Message | None:
    """Gmail's "Forward as attachment": the original rides as message/rfc822."""
    for part in parsed.walk():
        if part.get_content_type() == "message/rfc822":
            inner = part.get_payload()
            if isinstance(inner, list) and inner and isinstance(inner[0], Message):
                return inner[0]
    return None


# --------------------------------------------------------------------------- #
# A mail service asking to confirm the address (Gmail, Yahoo forwarding)
# --------------------------------------------------------------------------- #
_CONFIRM_SUBJECT = re.compile(
    r"forward\w*\b.{0,60}\b(?:confirm|verif)|(?:confirm|verif)\w*\b.{0,60}\bforward",
    re.I,
)
_CODE = re.compile(r"(?:confirmation|verification)\s+code\s*:?\s*([0-9]{4,20})", re.I)
_SUBJECT_CODE = re.compile(r"\(#\s*([0-9]{4,20})\)")
_URL = re.compile(r"https://[^\s<>\"')\]]+")
# Only Gmail's own confirm link is ever shown, and only from Gmail itself:
# exact hosts (no subdomains: sites.google.com, script.google.com and
# google.com/url redirects can host anything), https, the /mail/vf- path, and
# a sender at google.com. Anything else shows the code alone (spec 070 review).
_CONFIRM_LINK_HOSTS = frozenset({"mail-settings.google.com", "mail.google.com"})
_CONFIRM_LINK_PATH = re.compile(r"^/mail(?:/u/\d+)?/vf-")
_CONFIRM_SENDER_DOMAIN = "google.com"


def confirm_link_ok(url: str, sender: str) -> bool:
    """Gmail's own forwarding-confirm link, from Gmail itself."""
    parts = urlsplit(url)
    domain = parseaddr(sender or "")[1].rpartition("@")[2].lower()
    return (
        parts.scheme == "https"
        and (parts.hostname or "").lower() in _CONFIRM_LINK_HOSTS
        and parts.port is None
        and not parts.username
        and bool(_CONFIRM_LINK_PATH.match(parts.path))
        and domain == _CONFIRM_SENDER_DOMAIN
    )


@dataclass
class Confirmation:
    code: str | None
    link: str | None
    sender: str


def confirmation_of(msg: EmailMessage) -> Confirmation | None:
    """A "confirm this forwarding address" email, with its code and link."""
    if not _CONFIRM_SUBJECT.search(msg.subject or ""):
        return None
    text = msg.body or ""
    code = _CODE.search(text) or _SUBJECT_CODE.search(msg.subject or "")
    link = next(
        (u for u in _URL.findall(text) if confirm_link_ok(u, msg.from_addr)), None
    )
    if link is not None and len(link) > 500:
        link = None  # never a cut-off link
    if code is None and link is None:
        return None
    return Confirmation(code.group(1) if code else None, link, msg.from_addr[:255])


# --------------------------------------------------------------------------- #
# Reading the message
# --------------------------------------------------------------------------- #
@dataclass
class Read:
    """A received email, ready for the scan, plus who it was for."""

    msg: EmailMessage
    recipients: list[str]
    wrapped: bool
    confirmation: Confirmation | None = None


def _key(msg: EmailMessage, wrapped: bool) -> str:
    """The email's identity: the same email forwarded twice, or a service's
    retry, gets the same key. A forward's own Message-ID is new each time,
    so a wrapped email is known by its original sender, subject, date and
    text; an untouched one (a forwarding rule) by its Message-ID."""
    mid = (msg.message_id or "").strip().strip("<>").lower()
    if mid and not wrapped:
        basis = "mid\0" + mid
    else:
        basis = "\0".join(
            [
                parseaddr(msg.from_addr or "")[1].lower() or (msg.from_addr or ""),
                clean_header(strip_fwd(msg.subject)).lower(),
                msg.date.isoformat() if msg.date else "",
                " ".join((msg.body or "")[:4000].split()),
            ]
        )
    return "fwd:" + hashlib.sha256(basis.encode()).hexdigest()


def read_email(raw: bytes) -> Read:
    """Parse the raw message the way an IMAP-found one is parsed, then unwrap
    a forward. Raises :class:`NotAnEmail` for something that isn't one."""
    try:
        parsed = email.message_from_bytes(raw)
    except Exception as e:  # noqa: BLE001 — never let a bad message crash
        raise NotAnEmail("unreadable") from e
    if not any(parsed.get(h) for h in ("From", "Subject", "Date", "Message-ID")):
        raise NotAnEmail("no email headers")
    recipients = recipients_of(parsed)

    msg = _parse_message("forwarded", raw)
    if PARSE_FAILED in msg.read_issues:
        raise NotAnEmail("unreadable")
    confirmation = confirmation_of(msg)

    attached = _attached_email(parsed)
    wrapped = False
    if attached is not None and (
        _FWD_PREFIX.match(msg.subject or "")
        or sum(ch.isalnum() for ch in msg.body) < 500
    ):
        inner = _parse_message("forwarded", attached.as_bytes())
        if PARSE_FAILED not in inner.read_issues:
            inner.message_id = msg.message_id or inner.message_id
            msg, wrapped = inner, True

    if not wrapped:
        orig = unwrap(msg)
        if orig.wrapped:
            msg.from_addr = orig.from_addr[:255]
            msg.subject = orig.subject[:500]
            msg.date = orig.date
            msg.body = orig.body
            msg.newest_text = _newest(orig.body)
            msg.reply_to = ""  # the forwarder's, not the original sender's
            msg.list_mail = False  # the forward's own headers say nothing
            wrapped = True

    msg.body = msg.body[:SCAN_TEXT_LIMIT]
    msg.newest_text = msg.newest_text[:SCAN_TEXT_LIMIT]
    msg.key = _key(msg, wrapped)
    msg.uid = msg.key[4:44]
    msg.folder = FORWARDED_FOLDER
    msg.uidvalidity = None
    return Read(msg, recipients, wrapped, confirmation)


# --------------------------------------------------------------------------- #
# Receiving: the same path as an email found over IMAP
# --------------------------------------------------------------------------- #
class UnknownAddress(LookupError):
    """No user has this forwarding address (a typo, or a replaced one)."""


@dataclass
class Received:
    result: str
    stored: int = 0
    event_ids: list[uuid.UUID] = field(default_factory=list)


def _note(fwd: EmailForward, result: str) -> None:
    fwd.last_received_at = datetime.now(tz=UTC)
    fwd.last_result = result
    fwd.received_count = (fwd.received_count or 0) + 1


async def receive(db: AsyncSession, payload: Payload) -> Received:
    """Store one forwarded email like a scan stores an IMAP-found one. The
    caller commits. Raises :class:`NotAnEmail` or :class:`UnknownAddress`."""
    # Whose is it? From the envelope and the headers only: an email to no one
    # is refused before its body is read (spec 070 review).
    token = first_token([*payload.recipients, *header_recipients(payload.raw)])
    fwd = (
        await db.scalar(select(EmailForward).where(EmailForward.token == token))
        if token
        else None
    )
    if fwd is None:
        raise UnknownAddress(token or "")
    # Parsing a big message is CPU work: off the event loop.
    read = await asyncio.to_thread(read_email, payload.raw)

    if read.confirmation is not None and not read.wrapped:
        c = read.confirmation
        fwd.confirm_code, fwd.confirm_link = c.code, c.link
        fwd.confirm_from, fwd.confirm_at = c.sender, datetime.now(tz=UTC)
        _note(fwd, RESULT_CONFIRMATION)
        await db.flush()
        return Received(RESULT_CONFIRMATION)
    # A normal email came through: the address works, the code is done with.
    fwd.confirm_code = fwd.confirm_link = fwd.confirm_from = None
    fwd.confirm_at = None

    msg = read.msg
    if not (msg.body.strip() or msg.subject.strip()):
        _note(fwd, RESULT_NO_TEXT)
        await db.flush()
        return Received(RESULT_NO_TEXT)

    already = await db.scalar(
        select(DetectedEvent.id).where(
            DetectedEvent.email_forward_id == fwd.id,
            DetectedEvent.logical_key == msg.key,
            DetectedEvent.status != STATUS_SKIPPED,
        )
    )
    if already is not None:
        _note(fwd, RESULT_DUPLICATE)
        await db.flush()
        return Received(RESULT_DUPLICATE)

    detected = await detect_events(db, fwd, [msg])
    # Placed on a saved job where it now fits one, like after a check. Never
    # moved: anyone who knows the address can forge the "original" inside a
    # forward, so a forwarded update always waits for the user's OK
    # (``email_review.auto_apply`` skips them too).
    await job_links.promote_unsaved(db, fwd.user_id)
    shown = [
        *detected.created,
        *detected.review,
        *detected.unsaved,
        *detected.contacts,
        *detected.noted,
    ]
    stored = [*shown, *detected.hidden, *detected.looked_at]
    _note(fwd, RESULT_UPDATE if shown else RESULT_NOTHING)
    await db.flush()
    return Received(
        fwd.last_result or RESULT_NOTHING,
        stored=len(stored),
        event_ids=[r.id for r in stored],
    )
