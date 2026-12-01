"""Smart boost: the one door to the optional AI (spec 049 US9, FR-013..FR-019).

Every Smart boost helper (title ideas, a second look, answer drafts, bullet
rewords) asks through ``ask`` and nothing else. It returns a validated
answer or None, and None is always fine: the caller shows its rules-only
result and no error. In order, a call:

1. stops at once when the person's switch is off or no key is set (zero
   calls, nothing spent);
2. strips the person's name, email, phone, street address and links that
   name them out of the text (``strip_pii``);
3. answers from the 7-day cache when the same helper got the same stripped
   input before (no call, nothing spent);
4. spends one of the person's day for that helper and one of the app's day
   (``allowance.boost_take``; over either: None);
5. asks the configured models in order (``settings.nvidia_models``) with a
   short timeout, going on to the next on retired (404/410), server errors,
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
from contextlib import suppress
from datetime import UTC, datetime, timedelta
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
from app.services import allowance

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

API_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
TIMEOUT_S = 8.0
CACHE_DAYS = 7
HELPERS = {
    "titles": "boost_titles",
    "look": "boost_look",
    "answer": "boost_answer",
    "reword": "boost_reword",
}
HEALTH_KEY = "ai_model_health"
OK, EOL, FAILING = "ok", "eol", "failing"

# Tests swap in a fake (httpx.MockTransport): no test ever reaches NVIDIA.
_transport: httpx.AsyncBaseTransport | None = None


# --------------------------------------------------------------------------- #
# Personal details out (FR-019)
# --------------------------------------------------------------------------- #

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(
    r"(?<![\w$])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)"
)
_STREET_TYPES = (
    "street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|"
    "way|place|pl|terrace|ter|circle|cir|highway|hwy|parkway|pkwy|square|sq"
)
_STREET = re.compile(
    r"\b\d{1,6}\s+(?:[A-Z][\w.'-]*\s+){1,4}(?i:" + _STREET_TYPES + r")\b\.?"
    r"(?:,?\s*(?i:apt|apartment|suite|ste|unit|#)\.?\s*[\w-]+)?"
)
_PO_BOX = re.compile(r"\bP\.?\s?O\.?\s+Box\s+\d+\b", re.I)
_LINK = re.compile(r"(?:https?://|www\.)[^\s<>()\"']+", re.I)
# Profile sites: a link to one is a link to the person.
_PERSONAL_HOSTS = re.compile(
    r"linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|"
    r"medium\.com/@|twitter\.com|x\.com/|facebook\.com|instagram\.com",
    re.I,
)


def _name_parts(names: Iterable[str]) -> list[str]:
    parts: set[str] = set()
    for name in names:
        name = (name or "").strip()
        if not name:
            continue
        parts.add(name)
        parts.update(p for p in re.split(r"[\s,]+", name) if len(p) >= 3)
    return sorted(parts, key=len, reverse=True)


def strip_pii(text: str, names: Iterable[str] = (), private: Iterable[str] = ()) -> str:
    """``text`` with no email, phone, street address, profile link or link
    naming the person, the person's ``names`` (whole and each part) and any
    other ``private`` strings (their own address lines, links)."""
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
    lowered = [p.lower() for p in parts]

    def link(m: re.Match) -> str:
        url = m.group(0)
        low = url.lower()
        if _PERSONAL_HOSTS.search(low) or any(
            re.sub(r"\s+", "", p) in low for p in lowered
        ):
            return "[link]"
        return url

    out = _LINK.sub(link, out)
    out = _EMAIL.sub("[email]", out)
    out = _PO_BOX.sub("[address]", out)
    out = _STREET.sub("[address]", out)
    out = _PHONE.sub("[phone]", out)
    for part in parts:
        out = re.sub(rf"(?<!\w){re.escape(part)}(?!\w)", "[name]", out, flags=re.I)
    return out


async def _personal(db: AsyncSession, user: User) -> tuple[list[str], list[str]]:
    """The person's names, and their other private strings (email, phone,
    address lines, links), from the account and the application profile."""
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
    """No model will answer now (key rejected, rate limited, bad request)."""


async def _post(model: str, messages: list[dict], max_tokens: int) -> str:
    """One model's reply text. Raises _NextModel or _Stop."""
    try:
        async with asyncio.timeout(TIMEOUT_S + 1):
            async with httpx.AsyncClient(
                timeout=TIMEOUT_S, transport=_transport
            ) as client:
                r = await client.post(
                    API_URL,
                    headers={"Authorization": f"Bearer {settings.nvidia_api_key}"},
                    json={
                        "model": model,
                        "messages": messages,
                        "max_tokens": max_tokens,
                        "temperature": 0.2,
                    },
                )
    except (TimeoutError, httpx.TimeoutException):
        raise _NextModel("timeout", timed_out=True) from None
    except httpx.HTTPError as exc:
        raise _NextModel(type(exc).__name__) from None
    if r.status_code in (404, 410):
        raise _NextModel(f"HTTP {r.status_code}", gone=True)
    if r.status_code >= 500:
        raise _NextModel(f"HTTP {r.status_code}")
    if r.status_code != 200:
        raise _Stop(f"HTTP {r.status_code}")
    try:
        content = r.json()["choices"][0]["message"].get("content")
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise _NextModel("unreadable reply") from None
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


async def ask(
    db: AsyncSession,
    user: User,
    helper: str,
    messages: Sequence[dict],
    schema: type[T],
    *,
    max_tokens: int = 600,
) -> T | None:
    """Ask one helper. ``messages`` are chat messages ({role, content}); the
    reply must match ``schema``. Returns the validated answer, or None when
    off, over a cap, every model failed or the reply was junk. Never
    raises (an unknown ``helper`` is a programming error and does)."""
    kind = HELPERS[helper]
    if not is_on(user):
        return None
    user_id = user.id
    started = time.monotonic()
    try:
        names, private = await _personal(db, user)
        clean = [
            {
                "role": str(m.get("role") or "user"),
                "content": strip_pii(str(m.get("content") or ""), names, private),
            }
            for m in _with_schema(messages, schema)
        ]
        key = input_hash(helper, clean, schema)
        hit = await _cached(db, helper, key)
        if hit is not None:
            answer = _validate(hit, schema)
            if answer is not None:
                logger.info("Smart boost %s: cache hit", helper)
                return answer
        period = await allowance.boost_take(db, user, kind)
        if period is None:
            logger.info("Smart boost %s: over today's cap", helper)
            return None
        answer, model, timed_out = await _ask_models(
            db, helper, clean, schema, max_tokens
        )
        if answer is None:
            if not timed_out:  # a timeout may still have been done and paid
                await allowance.boost_refund(db, user_id, kind, period)
            return None
        await _keep(db, helper, model, key, answer.model_dump(mode="json"))
        logger.info(
            "Smart boost %s: model=%s ms=%d ok",
            helper,
            model,
            int((time.monotonic() - started) * 1000),
        )
        return answer
    except Exception:  # noqa: BLE001 — Smart boost never breaks the app
        logger.warning("Smart boost %s failed", helper, exc_info=True)
        with suppress(Exception):
            await db.rollback()
        return None


def _validate(data: Any, schema: type[T]) -> T | None:
    try:
        return schema.model_validate(data)
    except ValidationError:
        return None


async def models_to_try(db: AsyncSession) -> list[str]:
    """The configured models in order, leaving out any the daily check found
    retired (unless every one is: then all, in case it came back)."""
    models = settings.nvidia_models
    health = await model_health(db)
    alive = [m for m in models if (health.get(m) or {}).get("state") != EOL]
    return alive or models


async def _ask_models(
    db: AsyncSession,
    helper: str,
    messages: list[dict],
    schema: type[T],
    max_tokens: int,
) -> tuple[T | None, str, bool]:
    """(answer, model, any timeout): the first model with a good answer."""
    timed_out = False
    for model in await models_to_try(db):
        t0 = time.monotonic()
        try:
            text = await _post(model, messages, max_tokens)
        except _NextModel as exc:
            timed_out = timed_out or exc.timed_out
            logger.info("Smart boost %s: model=%s %s, next", helper, model, exc.why)
            continue
        except _Stop as exc:
            logger.info("Smart boost %s: model=%s %s, stop", helper, model, exc)
            break
        answer = parse_reply(text, schema)
        if answer is not None:
            return answer, model, timed_out
        logger.info(
            "Smart boost %s: model=%s ms=%d junk reply, next",
            helper,
            model,
            int((time.monotonic() - t0) * 1000),
        )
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
        await _post(model, [{"role": "user", "content": "Say OK."}], 16)
    except _NextModel as exc:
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
