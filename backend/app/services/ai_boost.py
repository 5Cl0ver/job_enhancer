"""Smart boost: the one door to the optional AI (spec 049 US9, FR-013..FR-019).

Every Smart boost helper (title ideas, a second look, answer drafts, bullet
rewords, a letter draft, a page's open questions) asks through ``ask`` and
nothing else. It
returns a validated answer or None, and None is always fine: the caller
shows its rules-only result and no error. In order, a call:

1. stops at once when the person's switch is off or no key is set (zero
   calls, nothing spent);
2. strips the person's name, email, phone, street address and links that
   name them out of the text (``strip_pii``);
3. answers from the 7-day cache when the same helper got the same stripped
   input before (no call, nothing spent);
4. spends one of the person's day for that helper and one of the app's day
   (``allowance.boost_take``; over either: None);
5. asks the configured models in order (``settings.nvidia_models``) with a
   short timeout each (and, when the caller gives one, a deadline for all
   of them together), going on to the next on retired (404/410), server errors,
   timeouts and junk; stopping on a rejected key or a rate limit;
6. keeps only a reply that is one JSON value matching the helper's schema.

Logs say which helper, model, how long and how it went: never the text.

``check_models`` is the daily model check: a tiny "say OK" to each model, so
a retired one is noticed (the old ``/v1/models`` ping said "fine" while the
model itself was gone), shown on the owner's health view and reported once
in Bugs & ideas.
"""

import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import settings
from app.models.ai_cache import AiCache
from app.models.application_profile import ApplicationProfile
from app.models.usage import AppSetting
from app.models.user import User
from app.services import ai_bucket, allowance
from app.services.ssn_guard import scrub_deep, scrub_out

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
TIMEOUT_S = 8.0
CACHE_DAYS = 7
HELPERS = {
    "titles": "boost_titles",
    "look": "boost_look",
    "answer": "boost_answer",
    # "Write it for me" (spec 086 B): an essay draft, counted as an answer draft.
    "essay": "boost_answer",
    "reword": "boost_reword",
    # A first cover letter draft (spec 061, US9): api/v1/cover_letters.
    "letter": "boost_letter",
    # One sealed pass over a page's open questions (071 C): fill_assist.
    "fill": "boost_fill",
    # The career profile's AI fallback (spec 084, D30): app/profile/suggest.
    # Not behind the person's switch (only a question's wording and choice
    # labels go out), so it calls ``post_chat`` itself, never ``ask``.
    "match": "boost_match",
    # Answer once (spec 086 A): which past question a new one means, from
    # the wordings only (never a value). Behind the person's Smart boost
    # (``ask``), counted as matching help.
    "answer_once": "boost_match",
    # Use AI on any question (spec 087 US8): a short answer or one of the
    # box's choices, counted as an answer draft.
    "ai_answer": "boost_answer",
    # Résumé entry help (spec 087 US9): which résumé part goes in which box
    # of a page (never a value), counted as fill help.
    "history_help": "boost_fill",
    # AI page mapping (spec 087 PR 6): what each box of an unseen form asks
    # for, from labels, kinds and choices only (never a value). Behind the
    # person's Smart boost, counted as matching help; cards only.
    "fill_map": "boost_match",
}
HEALTH_KEY = "ai_model_health"
OK, EOL, FAILING = "ok", "eol", "failing"
# 090 FR-201: a model that timed out is skipped for this long (per process),
# so a dead first model doesn't eat every call's deadline.
SLOW_FOR_S = 600.0
_SLOW: dict[str, float] = {}


# 091 FR-501: the model that last gave a good answer (this process).
_LAST_OK: list[str | None] = [None]
# 091 FR-501: helpers whose user is waiting on a short draft. A reasoning
# model answers them without thinking first (measured with the real key on
# made-up wordings: 1 to 4 s instead of 13 to 47 s).
NO_THINKING = frozenset({"ai_answer", "essay", "history_help"})


def mark_slow(model: str | None) -> None:
    if model:
        _SLOW[model] = time.monotonic() + SLOW_FOR_S


def _is_slow(model: str) -> bool:
    until = _SLOW.get(model)
    return until is not None and until > time.monotonic()


# Tests swap in a fake (httpx.MockTransport): no test ever reaches NVIDIA.
_transport: httpx.AsyncBaseTransport | None = None


# --------------------------------------------------------------------------- #
# Personal details out (FR-019)
# --------------------------------------------------------------------------- #

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# US Social Security numbers.
_SSN = re.compile(r"(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])")
_MONTHS = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
_DATE = (
    r"(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}"
    r"|\d{4}-\d{1,2}-\d{1,2}"
    r"|\d{1,2}(?:st|nd|rd|th)?\s+" + _MONTHS + r",?\s+\d{4}"
    r"|" + _MONTHS + r"\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})"
)
# A birth date only when it's said to be one ("DOB 04/12/1990", "born 4
# Dec 1990"): work dates ("Jan 2019 – Mar 2021") stay.
_BIRTH = re.compile(
    r"\b(?:d\.?o\.?b\.?|date\s+of\s+birth|birth\s*date|birthday|born(?:\s+on)?)"
    r"\s*[:\-]?\s*" + _DATE,
    re.I,
)
# International: a leading + and 8 to 15 digits in groups.
_PHONE_INTL = re.compile(r"(?<![\w+])\+\d{1,3}(?:[\s.\-]?\(?\d{1,5}\)?){1,6}(?!\w)")
# US style: (555) 123-4567, 555.123.4567, 555-123-4567.
_PHONE = re.compile(
    r"(?<![\w$])(?:1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)"
)
# "123 Main Street" in any case. Types that are also everyday words (way,
# place, court, circle, square, terrace) only after capitalized words, so
# "3 teams along the way" stays.
_STREET_TYPES = (
    r"street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|"
    r"highway|hwy|parkway|pkwy"
)
_UNIT = r"(?:,?\s*(?i:apt|apartment|suite|ste|unit|#)\.?\s*[\w-]+)?"
_STREET = re.compile(
    r"\b\d{1,6}[a-z]?\s+(?:[a-z][\w.'-]*\s+){1,4}(?:" + _STREET_TYPES + r")\b\.?",
    re.I,
)
_STREET_PROPER = re.compile(
    r"\b\d{1,6}[a-z]?\s+(?:[A-Z][\w.'-]*\s+){1,4}"
    r"(?i:way|place|pl|court|ct|circle|cir|terrace|ter|square|sq)\b\.?"
)
_STREET_UNIT = re.compile(r"\[address\]" + _UNIT)
# Number first, then the street word: "12 rue de la Paix", "4 calle Mayor".
_STREET_FIRST = re.compile(
    r"\b\d{1,5}[a-z]?,?\s+(?:(?i:rue|avenue|av|bd|boulevard|calle|avenida|carrer|"
    r"rua|chemin|plaza|rambla)|Via|Viale|Piazza|Corso)\b\.?(?:\s+[^\s,;\n]+){1,4}"
)
# Street word, then the number: "Hauptstrasse 5", "Via Roma 12", "calle Mayor 10".
_STREET_LAST = re.compile(
    r"\b[\wäöüß-]*(?i:straße|strasse|str\.|gasse|weg|allee|platz|damm)\s+"
    r"\d{1,5}[a-z]?\b"
    r"|\b(?:(?i:calle|avenida|carrer|rua|rue|chemin|rambla)|Via|Viale|Piazza|Corso)"
    r"(?:\s+[^\s,;\n\d]+){1,4}\s+\d{1,5}[a-z]?\b"
)
_PO_BOX = re.compile(r"\bP\.?\s?O\.?\s+Box\s+\d+\b", re.I)
_LINK = re.compile(r"(?:https?://|www\.)[^\s<>()\"']+", re.I)
# Profile sites: a link to one is a link to the person, with or without
# https:// ("linkedin.com/in/jo-ng").
_PERSONAL_SITES = (
    r"linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|"
    r"medium\.com/@|twitter\.com|x\.com/|facebook\.com|instagram\.com|"
    r"github\.io|bitbucket\.org"
)
_PERSONAL_HOSTS = re.compile(_PERSONAL_SITES, re.I)
_BARE_PROFILE = re.compile(
    r"(?<![\w.])(?:[\w-]+\.)?(?:" + _PERSONAL_SITES + r")[^\s<>()\"',;]*", re.I
)


def _name_parts(names: Iterable[str]) -> list[str]:
    """Each name whole and each part of 2+ letters ("Ng, Jo" → Ng, Jo)."""
    parts: set[str] = set()
    for name in names:
        name = (name or "").strip()
        if not name:
            continue
        parts.add(name)
        parts.update(p for p in re.split(r"[\s,.]+", name) if len(p) >= 2)
    return sorted(parts, key=len, reverse=True)


def strip_pii(text: str, names: Iterable[str] = (), private: Iterable[str] = ()) -> str:
    """``text`` without the person: no email, phone (US or international),
    Social Security number, birth date, street address (US or abroad, any
    case), profile link or link naming them, their ``names`` (whole and each
    part, as whole words) and any other ``private`` strings (their own
    address lines, links). Years, pay and counts stay."""
    out = text or ""
    values: set[str] = set()
    for p in private:
        p = (p or "").strip()
        if p:
            values.add(p)
            # A link of theirs is often written without its https://www.
            values.add(re.sub(r"^https?://(?:www\.)?", "", p, flags=re.I).rstrip("/"))
    for value in sorted((v for v in values if len(v) >= 4), key=len, reverse=True):
        out = re.sub(re.escape(value), "[private]", out, flags=re.I)
    parts = _name_parts(names)
    # In a link, only a name long enough not to be part of another word.
    in_links = [re.sub(r"[\s,.]+", "", p).lower() for p in parts if len(p) >= 4]

    def link(m: re.Match) -> str:
        url = m.group(0)
        low = url.lower()
        if _PERSONAL_HOSTS.search(low) or any(p in low for p in in_links):
            return "[link]"
        return url

    out = _LINK.sub(link, out)
    out = _BARE_PROFILE.sub("[link]", out)
    out = _EMAIL.sub("[email]", out)
    # every shape (spec 092), nine digits standing alone too (spec 093)
    out = scrub_out(_SSN.sub("[id]", out), "[id]")
    out = _BIRTH.sub("[birth date]", out)
    out = _PO_BOX.sub("[address]", out)
    for street in (_STREET_FIRST, _STREET_LAST, _STREET_PROPER, _STREET):
        out = street.sub("[address]", out)
    out = _STREET_UNIT.sub("[address]", out)
    out = _PHONE_INTL.sub(_intl_phone, out)
    out = _PHONE.sub("[phone]", out)
    for part in parts:
        if part.lower() in _WORD_NAMES:
            out = _strip_word_name(out, part)
        else:
            out = re.sub(rf"(?<!\w){re.escape(part)}(?!\w)", "[name]", out, flags=re.I)
    return out


# Name parts that are also everyday words ("Will", "May", "Grant"): taken
# out only written as a name — capitalised, not at the start of a sentence
# (the whole name is taken out anywhere, in any case).
_WORD_NAMES = frozenset(
    [
        "will",
        "may",
        "grant",
        "mark",
        "bill",
        "rose",
        "june",
        "april",
        "august",
        "faith",
        "hope",
        "joy",
        "art",
        "frank",
        "guy",
        "dawn",
        "ray",
        "page",
        "hunter",
        "mason",
        "chase",
        "case",
        "young",
        "long",
        "king",
        "hill",
        "wood",
        "stone",
        "lane",
        "park",
        "bell",
        "rich",
        "dean",
        "earl",
        "miles",
        "hall",
        "price",
        "power",
        "sterling",
        "gay",
        "summer",
        "autumn",
        "sky",
        "river",
        "ash",
        "drew",
        "pat",
        "sue",
        "gene",
        "lee",
        "major",
        "rob",
        "sam",
        "jack",
        "penny",
        "ruby",
        "pearl",
        "iris",
        "ivy",
        "lily",
        "daisy",
        "holly",
        "robin",
        "jay",
        "white",
        "black",
        "brown",
        "green",
        "gray",
        "grey",
        "baker",
        "cook",
        "smith",
        "miller",
        "carter",
        "porter",
        "turner",
    ]
)
_SENTENCE_START = re.compile(r"(?:^|[.!?:;\n•|]\s*|[-–—]\s+)$")


def _strip_word_name(text: str, part: str) -> str:
    title, upper = part[:1].upper() + part[1:].lower(), part.upper()
    pattern = rf"(?<!\w)(?:{re.escape(title)}|{re.escape(upper)})(?!\w)"

    def one(m: re.Match) -> str:
        before = m.string[: m.start()]
        return m.group(0) if _SENTENCE_START.search(before) else "[name]"

    return re.sub(pattern, one, text)


def _intl_phone(m: re.Match) -> str:
    digits = sum(c.isdigit() for c in m.group(0))
    return "[phone]" if 8 <= digits <= 15 else m.group(0)


async def _personal(db: AsyncSession, user: Any) -> tuple[list[str], list[str]]:
    """The person's names, and their other private strings (email, phone,
    address lines, links), from the account and the application profile.
    With the career profile store on, from the store (spec 083, R13): the
    profile email and the account's values too."""
    from app.profile import read as profile_read
    from app.profile import switch as profile_switch

    if await profile_switch.uses_store(db, user):
        return await profile_read.personal_details(db, user)
    names = [user.name or ""]
    private = [user.email or ""]
    profile = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    if profile is not None:
        names += [
            profile.first_name or "",
            profile.middle_name or "",
            profile.last_name or "",
            profile.preferred_name or "",
            profile.preferred_last_name or "",
        ]
        private += [
            profile.email or "",
            profile.phone or "",
            profile.address_line1 or "",
            profile.address_line2 or "",
            profile.linkedin_url or "",
            profile.github_url or "",
            profile.portfolio_url or "",
        ]
    return [n for n in names if n.strip()], [p for p in private if p.strip()]


async def personal_details(db: AsyncSession, user: Any) -> tuple[list[str], list[str]]:
    """``_personal`` for a caller that strips its text itself, before ``ask``
    does again (fill_assist shows the user the exact text that was sent)."""
    return await _personal(db, user)


# --------------------------------------------------------------------------- #
# Strict replies (FR-016)
# --------------------------------------------------------------------------- #

_THINK = re.compile(r"<think>.*?</think>", re.S | re.I)
_FENCE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.S | re.I)


def parse_reply(text: str, schema: type[T]) -> T | None:
    """The reply as ``schema``, or None. Strict: after dropping a reasoning
    block and a code fence, the whole reply must be one JSON value that the
    schema accepts. No digging a JSON-looking piece out of prose."""
    body = _THINK.sub("", text or "").strip()
    fenced = _FENCE.match(body)
    if fenced:
        body = fenced.group(1).strip()
    try:
        return schema.model_validate(json.loads(body))
    except (ValueError, ValidationError):
        return None


# --------------------------------------------------------------------------- #
# Calling NVIDIA
# --------------------------------------------------------------------------- #


class _NextModel(Exception):
    """This model can't answer now; the next one may."""

    def __init__(self, why: str, gone: bool = False, timed_out: bool = False):
        super().__init__(why)
        self.why, self.gone, self.timed_out = why, gone, timed_out


class _Stop(Exception):
    """No model will answer now (key rejected, rate limited, bad request).
    ``status`` is the HTTP status and ``retry_after`` the 429's
    ``Retry-After`` header, as sent (the AI fallback's breaker reads both)."""

    def __init__(
        self, why: str, status: int | None = None, retry_after: str | None = None
    ):
        super().__init__(why)
        self.status, self.retry_after = status, retry_after


TEMPERATURE = 0.2  # every helper's, unless it asks for its own


async def post_chat(
    model: str,
    messages: list[dict],
    max_tokens: int,
    timeout_s: float | None = None,
    *,
    response_format: dict | None = None,
    temperature: float | None = None,
    thinking: bool | None = None,
) -> str:
    """One model's reply text. Raises _NextModel or _Stop. Public for the
    career profile's AI fallback (spec 084, app/profile/suggest), which
    gives each model ``timeout_s`` of its own deadline; ``TIMEOUT_S`` (and
    a second more for the whole call) otherwise.

    ``response_format`` (a strict ``json_schema``) and ``temperature`` are
    sent only when a helper asks (spec 087, T104: answer once's checker asks
    for both); every other request is byte for byte what it was.

    ``thinking=False`` (091 FR-501: a short draft the user is waiting on)
    asks a reasoning model to answer without thinking first
    (``chat_template_kwargs``): seconds, not half a minute. A model that
    refuses the field (400 / 422) is asked once more without it."""
    limit = TIMEOUT_S if timeout_s is None else timeout_s
    whole = TIMEOUT_S + 1 if timeout_s is None else timeout_s
    # Spec 092, the last line before the wire: nothing shaped like a Social
    # Security number ever leaves for the AI, whichever helper built the
    # messages and whatever it took out itself. Always on.
    messages = scrub_deep(messages, "[id]", out=True)
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": TEMPERATURE if temperature is None else temperature,
    }
    if response_format is not None:
        body["response_format"] = response_format
    if thinking is False:
        body["chat_template_kwargs"] = {"enable_thinking": False}
    auth = {"Authorization": f"Bearer {settings.nvidia_api_key}"}
    try:
        async with asyncio.timeout(whole):
            async with httpx.AsyncClient(timeout=limit, transport=_transport) as client:
                r = await client.post(API_URL, headers=auth, json=body)
                if r.status_code in (400, 422) and "chat_template_kwargs" in body:
                    # This model doesn't take the field: the same question
                    # as it always went, inside the same limit.
                    body.pop("chat_template_kwargs")
                    r = await client.post(API_URL, headers=auth, json=body)
    except (TimeoutError, httpx.TimeoutException):
        raise _NextModel("timeout", timed_out=True) from None
    except httpx.HTTPError as exc:
        raise _NextModel(type(exc).__name__) from None
    if r.status_code in (404, 410):
        raise _NextModel(f"HTTP {r.status_code}", gone=True)
    if r.status_code >= 500:
        raise _NextModel(f"HTTP {r.status_code}")
    if r.status_code != 200:
        raise _Stop(
            f"HTTP {r.status_code}",
            status=r.status_code,
            retry_after=r.headers.get("Retry-After"),
        )
    try:
        choice = r.json()["choices"][0]
        content = choice["message"].get("content")
        finish = choice.get("finish_reason")
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise _NextModel("unreadable reply") from None
    # 090 FR-202: a reasoning model that spent every token thinking answers
    # nothing, cut off for length: the next model, never "junk, stop".
    if not str(content or "").strip() and finish == "length":
        raise _NextModel("cut off thinking")
    return str(content or "")


# --------------------------------------------------------------------------- #
# Cache
# --------------------------------------------------------------------------- #


def input_hash(helper: str, messages: list[dict], schema: type[BaseModel]) -> str:
    raw = json.dumps(
        [helper, messages, schema.model_json_schema()],
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(raw.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(UTC)


async def _cached(db: AsyncSession, helper: str, key: str) -> dict | None:
    row = await db.scalar(
        select(AiCache).where(
            AiCache.helper == helper,
            AiCache.input_hash == key,
            AiCache.expires_at > _now(),
        )
    )
    return row.output if row is not None else None


async def _keep(
    db: AsyncSession, helper: str, model: str, key: str, output: dict
) -> None:
    now = _now()
    try:
        async with db.begin_nested():
            await db.execute(
                delete(AiCache).where(
                    AiCache.helper == helper, AiCache.input_hash == key
                )
            )
            db.add(
                AiCache(
                    helper=helper,
                    model=model,
                    input_hash=key,
                    output=output,
                    created_at=now,
                    expires_at=now + timedelta(days=CACHE_DAYS),
                )
            )
        await db.commit()
    except IntegrityError:  # someone kept the same answer first: fine
        await db.rollback()


async def cache_get(helper: str, key: str) -> dict | None:
    """One kept answer of a caller's own cache (fill_assist keeps one per
    question), from Smart boost's own session. None when there is none or
    the database can't say: never raises."""
    try:
        async with _sessions()() as db:
            return await _cached(db, helper, key)
    except Exception:  # noqa: BLE001 — a cache never breaks the app
        logger.warning("Smart boost cache read failed for %s", helper)
        return None


async def cache_get_many(helper: str, keys: Sequence[str]) -> dict[str, dict]:
    """A caller's kept answers for many keys at once: ONE query, Smart
    boost's own session. {} when the database can't say: never raises."""
    wanted = [k for k in dict.fromkeys(keys) if k]
    if not wanted:
        return {}
    try:
        async with _sessions()() as db:
            rows = await db.scalars(
                select(AiCache).where(
                    AiCache.helper == helper,
                    AiCache.input_hash.in_(wanted),
                    AiCache.expires_at > _now(),
                )
            )
            return {r.input_hash: r.output for r in rows}
    except Exception:  # noqa: BLE001 — a cache never breaks the app
        logger.warning("Smart boost cache read failed for %s", helper)
        return {}


async def cache_put_many(helper: str, rows: dict[str, dict]) -> None:
    """Keep many answers for 7 days, in ONE session. Never raises."""
    if not rows:
        return
    try:
        async with _sessions()() as db:
            now = _now()
            await db.execute(
                delete(AiCache).where(
                    AiCache.helper == helper, AiCache.input_hash.in_(list(rows))
                )
            )
            for key, output in rows.items():
                db.add(
                    AiCache(
                        helper=helper,
                        model="-",
                        input_hash=key,
                        output=output,
                        created_at=now,
                        expires_at=now + timedelta(days=CACHE_DAYS),
                    )
                )
            await db.commit()
    except Exception:  # noqa: BLE001 — a cache never breaks the app
        logger.warning("Smart boost cache write failed for %s", helper)


async def cache_put(helper: str, key: str, output: dict, model: str = "") -> None:
    """Keep one answer for 7 days under a caller's own ``key``. Never raises."""
    try:
        async with _sessions()() as db:
            await _keep(db, helper, model or "-", key, output)
    except Exception:  # noqa: BLE001 — a cache never breaks the app
        logger.warning("Smart boost cache write failed for %s", helper)


async def purge_cache(session_factory: async_sessionmaker[AsyncSession]) -> int:
    """Answers past their 7 days go (scheduler, daily)."""
    async with session_factory() as db:
        result = await db.execute(delete(AiCache).where(AiCache.expires_at <= _now()))
        await db.commit()
        return result.rowcount or 0


# --------------------------------------------------------------------------- #
# The one call
# --------------------------------------------------------------------------- #


def _with_schema(messages: Sequence[dict], schema: type[BaseModel]) -> list[dict]:
    rule = (
        "Reply with JSON only, no other words, matching this JSON schema: "
        + json.dumps(schema.model_json_schema(), separators=(",", ":"))
    )
    out = [dict(m) for m in messages]
    if out and out[0].get("role") == "system":
        out[0]["content"] = f"{out[0]['content']}\n\n{rule}"
    else:
        out.insert(0, {"role": "system", "content": rule})
    return out


def is_on(user: User) -> bool:
    """Would a Smart boost call go out for this person at all?"""
    return bool(user.smart_boost) and bool(settings.nvidia_api_key.strip())


async def take_unit(user: User, helper: str) -> str | None:
    """One of the person's day for ``helper`` (and one of the app's), taken
    up front by a caller that makes more than one call for one thing (answer
    once: one a page, spec 087 FR-19); hand the period to ``ask(period=)``.
    None: over a cap, or the database can't say. Never raises."""
    try:
        async with _sessions()() as db:
            return await allowance.boost_take(db, user, HELPERS[helper])
    except Exception as exc:  # noqa: BLE001 — never breaks the app
        logger.warning(
            "Smart boost %s: allowance failed: %s", helper, type(exc).__name__
        )
        return None


async def refund_unit(user_id: Any, helper: str, period: str) -> None:
    """Give ``take_unit``'s call back (nothing was answered). Never raises."""
    try:
        async with _sessions()() as db:
            await allowance.boost_refund(db, user_id, HELPERS[helper], period)
    except Exception as exc:  # noqa: BLE001 — never breaks the app
        logger.warning("Smart boost %s: refund failed: %s", helper, type(exc).__name__)


def _sessions() -> async_sessionmaker[AsyncSession]:
    """Smart boost's own short sessions: its counters, cache and refunds
    commit there, never in the caller's session (whose unsaved work must
    not be committed or rolled back by a suggestion). Tests point it at
    their own database."""
    from app.database import AsyncSessionLocal

    return AsyncSessionLocal


async def ask(
    user: User,
    helper: str,
    messages: Sequence[dict],
    schema: type[T],
    *,
    max_tokens: int = 600,
    deadline_s: float | None = None,
    cache: bool = True,
    status: dict | None = None,
    retry_junk: bool = True,
    response_format: dict | None = None,
    temperature: float | None = None,
    period: str | None = None,
    model_timeout_s: float | None = None,
) -> T | None:
    """Ask one helper. ``messages`` are chat messages ({role, content}); the
    reply must match ``schema``. Returns the validated answer, or None when
    off, over a cap, every model failed or the reply was junk. Never
    raises (an unknown ``helper`` is a programming error and does). Works
    in its own database session: the caller's session is never touched.

    ``deadline_s``: the most the models may take together (each still has
    its own ``TIMEOUT_S``). ``cache=False``: no whole-reply cache (a caller
    that keeps its own, per question). ``status``, when given, is told why:
    ``status["why"]`` is "off", "cap", "timeout", "failed", "cache" or "ok",
    and ``status["sent"]`` the messages exactly as they went (personal
    details stripped). ``retry_junk=False``: a reply that isn't the schema
    (cut short, say) is not asked of the next model again (paid twice).

    ``response_format`` / ``temperature``: sent as given (``post_chat``).
    ``model_timeout_s``: each model's own limit instead of ``TIMEOUT_S``
    (page mapping, 087 PR 6: a whole page outline takes longer).
    ``period``: the caller already took this call's allowance
    (``take_unit``, one a page for answer once, spec 087 FR-19): nothing is
    taken or given back here. Every model tried takes a token of the shared
    bucket first (``ai_bucket``, at the helper's priority): none left, or
    its breaker open, is ``status["why"] = "busy"`` with nothing sent; a
    refused key or a rate limit opens that breaker for every helper."""
    kind = HELPERS[helper]
    why = status if status is not None else {}
    why["why"] = "off"
    if not is_on(user):
        return None
    # Read now: the caller's object is never loaded again from here.
    me = SimpleNamespace(id=user.id, role=user.role, name=user.name, email=user.email)
    started = time.monotonic()
    why["why"] = "failed"
    try:
        async with _sessions()() as db:
            # The switch as saved right now: off stops even a call that
            # started from an older copy of the account.
            if not await db.scalar(select(User.smart_boost).where(User.id == me.id)):
                why["why"] = "off"
                return None
            names, private = await _personal(db, me)
            clean = [
                {
                    "role": str(m.get("role") or "user"),
                    "content": strip_pii(str(m.get("content") or ""), names, private),
                }
                for m in _with_schema(messages, schema)
            ]
            why["sent"] = clean
            key = input_hash(helper, clean, schema)
            hit = await _cached(db, helper, key) if cache else None
            if hit is not None:
                answer = _validate(hit, schema)
                if answer is not None:
                    logger.info("Smart boost %s: cache hit", helper)
                    why["why"] = "cache"
                    return answer
            paid_before = period is not None
            if not paid_before:
                period = await allowance.boost_take(db, me, kind)
            if period is None:
                logger.info("Smart boost %s: over today's cap", helper)
                why["why"] = "cap"
                return None
            tried: dict[str, Any] = {}
            try:
                async with asyncio.timeout(deadline_s):
                    answer, model, timed_out = await _ask_models(
                        db,
                        helper,
                        clean,
                        schema,
                        max_tokens,
                        retry_junk,
                        response_format=response_format,
                        temperature=temperature,
                        tried=tried,
                        model_timeout_s=model_timeout_s,
                    )
            except TimeoutError:
                # Past the deadline: a model may still have answered (and
                # been paid), so nothing is given back. The model it was
                # waiting on is skipped for a while (090 FR-201), but only
                # when it had a fair go: the first one tried, or one that
                # used its whole own limit. A model the deadline starved
                # after another one's wait is not slow; marking it too left
                # every model "slow", and the dead first one was asked
                # first again on every call (the local real-key run).
                limit = TIMEOUT_S if model_timeout_s is None else model_timeout_s
                ran = time.monotonic() - tried.get("current_at", started)
                if tried.get("current_n", 1) <= 1 or ran >= limit:
                    mark_slow(tried.get("current"))
                logger.info("Smart boost %s: past its %ss deadline", helper, deadline_s)
                why["why"] = "timeout"
                return None
            if answer is None:
                # A timeout may still have been done and paid; a call the
                # caller paid for is the caller's to give back.
                if not timed_out and not paid_before:
                    await allowance.boost_refund(db, me.id, kind, period)
                busy = tried.get("busy") and not tried.get("sent")
                why["why"] = "timeout" if timed_out else "busy" if busy else "failed"
                return None
            if cache:
                await _keep(db, helper, model, key, answer.model_dump(mode="json"))
            logger.info(
                "Smart boost %s: model=%s ms=%d ok",
                helper,
                model,
                int((time.monotonic() - started) * 1000),
            )
            why["why"] = "ok"
            return answer
    except Exception as exc:  # noqa: BLE001 — Smart boost never breaks the app
        # The type's name only (spec 087, T105): a traceback or an error's
        # own text can carry what was being sent.
        logger.warning("Smart boost %s failed: %s", helper, type(exc).__name__)
        why["why"] = "failed"
        return None


def _validate(data: Any, schema: type[T]) -> T | None:
    try:
        return schema.model_validate(data)
    except ValidationError:
        return None


async def models_to_try(db: AsyncSession) -> list[str]:
    """The configured models in order, leaving out any the daily check found
    retired or failing, and any that timed out in the last ``SLOW_FOR_S``
    (090 FR-201). Never empty: when every one is left out, the ones not
    retired (or all, in case one came back)."""
    models = settings.nvidia_models
    health = await model_health(db)
    state = {m: (health.get(m) or {}).get("state") for m in models}
    not_gone = [m for m in models if state[m] != EOL]
    working = [m for m in not_gone if state[m] != FAILING]
    fast = [m for m in working if not _is_slow(m)]
    # Every one failing by the daily check: still never the one that just
    # timed out first (the local real-key run asked the dead one first).
    not_slow = [m for m in not_gone if not _is_slow(m)]
    if not fast and not not_slow:
        # 091 FR-501: every one timed out lately. The one that last gave a
        # good answer goes first, never the dead first one again.
        rest = working or not_gone or models
        last = _LAST_OK[0]
        return [last, *[m for m in rest if m != last]] if last in rest else rest
    return fast or working or not_slow or not_gone or models


async def models_in_order() -> list[str]:
    """``models_to_try`` from a session of its own, for the AI writing paths
    (ai_service). Falls back to the configured list if the database can't
    say."""
    try:
        async with _sessions()() as db:
            return await models_to_try(db)
    except Exception:  # noqa: BLE001 — never stop an AI call over this
        logger.warning("Couldn't read the AI model check; using the list")
        return settings.nvidia_models


async def _ask_models(
    db: AsyncSession,
    helper: str,
    messages: list[dict],
    schema: type[T],
    max_tokens: int,
    retry_junk: bool = True,
    *,
    response_format: dict | None = None,
    temperature: float | None = None,
    tried: dict | None = None,
    model_timeout_s: float | None = None,
) -> tuple[T | None, str, bool]:
    """(answer, model, any timeout): the first model with a good answer.
    Each model tried takes a token of the shared bucket first (none left:
    stop, ``tried["busy"]``); a refused key or a rate limit opens the
    shared breaker."""
    timed_out = False
    seen = tried if tried is not None else {}
    priority = ai_bucket.priority_of(helper)
    for model in await models_to_try(db):
        if not ai_bucket.take(priority):
            seen["busy"] = True
            logger.info("Smart boost %s: the shared AI bucket is empty, stop", helper)
            break
        seen["sent"] = True
        seen["current"] = model
        seen["current_n"] = seen.get("current_n", 0) + 1
        t0 = time.monotonic()
        seen["current_at"] = t0
        try:
            text = await post_chat(
                model,
                messages,
                max_tokens,
                model_timeout_s,
                response_format=response_format,
                temperature=temperature,
                thinking=False if helper in NO_THINKING else None,
            )
        except _NextModel as exc:
            timed_out = timed_out or exc.timed_out
            if exc.timed_out:
                mark_slow(model)
            logger.info("Smart boost %s: model=%s %s, next", helper, model, exc.why)
            continue
        except _Stop as exc:
            logger.info("Smart boost %s: model=%s %s, stop", helper, model, exc)
            ai_bucket.trip(exc.status, exc.retry_after)
            break
        answer = parse_reply(text, schema)
        if answer is not None:
            _LAST_OK[0] = model
            return answer, model, timed_out
        logger.info(
            "Smart boost %s: model=%s ms=%d junk reply, %s",
            helper,
            model,
            int((time.monotonic() - t0) * 1000),
            "next" if retry_junk else "stop",
        )
        if not retry_junk:
            break
    return None, "", timed_out


# --------------------------------------------------------------------------- #
# Model health (FR-018)
# --------------------------------------------------------------------------- #


async def model_health(db: AsyncSession) -> dict[str, dict]:
    """{model: {state, checked_at, detail}} from the last daily check."""
    row = await db.get(AppSetting, HEALTH_KEY)
    return dict(row.value) if row is not None and isinstance(row.value, dict) else {}


async def probe(model: str) -> tuple[str, str]:
    """(state, detail) for one model, by really asking it to say OK."""
    try:
        await post_chat(model, [{"role": "user", "content": "Say OK."}], 16)
    except _NextModel as exc:
        # A reasoning model spends 16 tokens thinking and is cut for length
        # with nothing said: it answered, so it is alive (the local real-key
        # run: it was marked failing every day, the one working model).
        if exc.why == "cut off thinking":
            return OK, "Answered (thinking)"
        return (EOL if exc.gone else FAILING), exc.why
    except _Stop as exc:
        return FAILING, str(exc)
    return OK, "Answered"


async def check_models(session_factory: async_sessionmaker[AsyncSession]) -> None:
    """Daily: each configured model asked to say OK; its state kept for the
    owner's health view; a model newly found retired is reported once in
    Bugs & ideas. Off while no key is set. Never raises."""
    from app.services import bug_reports

    if not settings.nvidia_api_key.strip():
        return
    try:
        results = {m: await probe(m) for m in settings.nvidia_models}
        async with session_factory() as db:
            before = await model_health(db)
            now = _now().isoformat()
            value = {
                m: {"state": state, "checked_at": now, "detail": detail}
                for m, (state, detail) in results.items()
            }
            row = await db.get(AppSetting, HEALTH_KEY)
            if row is None:
                db.add(AppSetting(key=HEALTH_KEY, value=value))
            else:
                row.value = value
            for model, (state, _detail) in results.items():
                if state == EOL and (before.get(model) or {}).get("state") != EOL:
                    await bug_reports.catch_safely(
                        db,
                        section="app",
                        kind="model_retired",
                        place=model,
                        message=(
                            f"{model} no longer answers (retired). Smart boost "
                            "uses the next model; change NVIDIA_MODELS."
                        ),
                    )
            await db.commit()
        logger.info(
            "Model check: %s",
            ", ".join(f"{m}={s}" for m, (s, _d) in results.items()),
        )
    except Exception:  # noqa: BLE001 — a scheduled check never raises
        logger.warning("Model check failed", exc_info=True)


async def model_statuses(db: AsyncSession) -> list[dict]:
    """The owner's health view: one line per configured model."""
    if not settings.nvidia_api_key.strip():
        return [
            {"name": f"AI model {m}", "status": "off", "detail": "Not set up"}
            for m in settings.nvidia_models
        ]
    health = await model_health(db)
    out = []
    for model in settings.nvidia_models:
        seen = health.get(model) or {}
        state = seen.get("state")
        if state == OK:
            status, detail = "healthy", "Answered the daily check"
        elif state == EOL:
            status, detail = "down", "Retired by NVIDIA: change NVIDIA_MODELS"
        elif state == FAILING:
            status = "degraded"
            detail = f"Didn't answer the daily check ({seen.get('detail')})"
        else:
            status, detail = "degraded", "Not checked yet"
        out.append({"name": f"AI model {model}", "status": status, "detail": detail})
    return out
