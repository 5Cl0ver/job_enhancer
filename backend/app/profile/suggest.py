"""The AI fallback (spec 084, research D30 to D32): what goes out, the
shared cache's key, and how it asks.

Only questions the rules left at ``fallback`` ever get here, and only when
``interfaces.may_suggest`` allows them (never a sensitive field, never a
question ``never_sent`` flags or whose words touch a sensitive field). What
goes out is the question's wording and its choice labels, nothing else: the
page's company becomes "the company"
(so the same question at two employers shares one cache entry, and the
employer isn't sent) and ``ai_boost.strip_pii`` takes out anything personal
a page put in a label. The model picks from the non-sensitive catalog
fields only, never a strict one (D50), or ``none``: custom fields are never
offered, because their labels are wordings the user saved (data-model
section 4).

The cache key (data-model 1.4) is the SHA-256 of ``catalog.VERSION``, the
cleaned wording and the sorted cleaned labels, so it is the same for every
user who meets the question. A sure answer is kept with who asked (a
hash): for anyone else a hit is only a suggestion (``ask``), since the
other questions of the call it came from could have steered it.

``NvidiaSuggester.suggest_many`` asks (research D31): the shared cache
first (a ``none`` answer too; a hit costs nothing), then up to 25 questions
a call. Each call takes one of a server-wide bucket of ``AI_MATCH_RPM``
requests a minute (given back when the person is capped, since nothing is
sent), one of the person's ``boost_match`` and one of the app's
``boost_app_day`` (the owner counted, never stopped), all inside a 5 second
deadline, of which each model but the last gets at most ``ATTEMPT_S``. A
call that brings no answer is given back only when none of its requests
can have been worked on (a timeout or a junk reply stays counted, as
``allowance.spending``). The person's details for ``strip_pii`` are read
in ai_boost's own session, never the caller's. A refused key (401, 403)
opens the breaker (its own ``AppSetting`` row, ``BREAKER_KEY``) for an
hour with one outage report; a rate limit (429) opens it for its
``Retry-After``, while the AI stays on and answers ``busy``; a server
error, a model timeout or a junk reply goes on to the next model.
None of it breaks a fill: each question comes back with why it has no
answer. Logs hold counts, never a word that was sent.
"""

import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import Iterable, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from types import SimpleNamespace
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import func, select

from app.models.usage import AppSetting, UsageCounter
from app.profile import catalog, matcher, store
from app.profile.clean import clean_question
from app.profile.interfaces import (
    AiStatus,
    FieldSuggester,
    Match,
    NullSuggester,
    Question,
    Suggestion,
    may_suggest,
    sensitive_words,
)
from app.services import ai_boost, ai_bucket, allowance
from app.services.ai_boost import strip_pii

logger = logging.getLogger(__name__)

MAX_ITEMS = 25  # questions in one model call (as fill_assist)
DEADLINE_S = 5.0  # the whole AI part of one resolve call
# One model's share of it: a hung first model leaves the next one time (the
# last model tried gets all that is left). Under MIN_ATTEMPT_S left, no
# model is tried.
ATTEMPT_S = 2.5
MIN_ATTEMPT_S = 0.25
HELPER = "match"  # ai_boost's cache helper; its allowance is boost_match
AUTH_HOLD_S = 3600  # a refused key: the breaker stays open an hour
RATE_HOLD_S = 60  # a rate limit without a usable Retry-After
OUTAGE_NAME = "NVIDIA question matching"
OUTAGE_DETAIL = "The key was refused (HTTP 401/403). AI matching is paused for an hour."
MAX_CHOICES = 20
CHOICE_CHARS = 80
THE_COMPANY = "the company"

SYSTEM = "You match job application questions to profile fields. Answer with JSON only."
REPLY = (
    'Reply as {"answers": [{"n": 1, "field": "<field key or none>", '
    '"sure": true}]}, one answer for each question n. Use none when no field '
    "fits."
)

# A company's legal ending, so "Acme, Inc." also stands for "Acme".
_LEGAL_END = re.compile(
    r"[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|"
    r"company|plc|gmbh|ag|sa|s\.a|bv|nv|pty|lp|llp)\.?$",
    re.I,
)


@lru_cache(maxsize=1)
def _allowed() -> tuple[str, ...]:
    strict = matcher.data().strict_fields
    return tuple(
        f.id
        for f in catalog.CATALOG.fields
        if not f.sensitive and (f.store or f.derive) and f.id not in strict
    )


def allowed_fields() -> list[str]:
    """The fields the model may pick: non-sensitive catalog fields that are
    stored or derived, in catalog order. Never a custom field, and never a
    strict field (D50: only a rule that accounts for every word answers
    "Are you based in the country?"; a look-alike such as "Are you based in
    Germany?" has another answer)."""
    return list(_allowed())


# Company names that are also everyday words: a page's "target salary",
# "a gap in employment" or "indeed" isn't the employer (review). With the
# vocabulary of every catalog field and the sensitive concepts, a name in
# here is replaced only where it plainly stands for the employer.
EVERYDAY_NAMES = frozenset(
    (
        "apple", "block", "box", "chase", "compass", "delta", "gap", "indeed",
        "meta", "oracle", "ring", "shell", "signal", "slack", "square",
        "stripe", "target", "unity", "visa", "zoom",
    )
)  # fmt: skip


@lru_cache(maxsize=1)
def _known_words() -> frozenset[str]:
    """Cleaned words the catalog's fields and the sensitive concepts use."""
    from app.profile.interfaces import SENSITIVE_CONCEPTS

    d = matcher.data()
    words: set[str] = set()
    for f in catalog.CATALOG.fields:
        words |= matcher._vocabulary(f.id, d)
    for concept in SENSITIVE_CONCEPTS:
        words.update(clean_question(concept).split())
    return frozenset(words)


def _everyday(name: str) -> bool:
    """A one-word company name that is also a word a question uses."""
    return name.lower() in EVERYDAY_NAMES or clean_question(name) in _known_words()


def _company_names(company: str | None) -> list[str]:
    """The page's company as written, and without its legal ending, longest
    first. Three letters or more: a shorter name ("AI", "HR") would replace
    the word, not the employer."""
    name = (company or "").strip()
    names = {name, _LEGAL_END.sub("", name).strip(" ,.")}
    return sorted((n for n in names if len(n) > 2), key=len, reverse=True)


_ADDRESS_BEFORE = re.compile(r"[@./:-]$")
_ADDRESS_AFTER = re.compile(r"^[.@/-]\w")


def _plainly_the_employer(m: re.Match) -> bool:
    """An everyday-word name stands for the employer only inside an address
    (a domain), or capitalised in the middle of a sentence of ordinary
    case ("Why Target?", not "What is your target salary?", "Target Start
    Date" or "TARGET")."""
    text, i, j = m.string, m.start(), m.end()
    if _ADDRESS_BEFORE.search(text[:i]) or _ADDRESS_AFTER.match(text[j:]):
        return True
    word = m.group(0)
    if not word[:1].isupper() or text.isupper():
        return False
    if re.search(r"(?:^|[.!?])\W*$", text[:i]):
        return False  # a sentence's first word
    before = re.search(r"([A-Za-z]+)\s+$", text[:i])
    if re.match(r"\s+[A-Z]", text[j:]) or (
        before
        and before.group(1)[0].isupper()
        and not re.search(r"(?:^|[.!?])\W*$", text[: before.start(1)])
    ):
        return False  # part of a longer name ("Kendall Square Rd")
    others = [w for w in re.findall(r"[A-Za-z]{3,}", text) if w.lower() != word.lower()]
    titled = sum(w[0].isupper() for w in others)
    return not (len(others) >= 2 and titled * 2 > len(others))


def _without_company(text: str, names: Sequence[str], *, loose: bool = True) -> str:
    """``names`` as whole words become "the company". With ``loose`` false,
    not where the name sits inside an address (after ``@``, ``.``, ``/``,
    ``:`` or ``-``, or before ``.x``, ``@``, ``/`` or ``-x``): an email or a
    link of the person's at the employer's domain must reach ``strip_pii``
    whole. A one-word name that is also an everyday word
    (``EVERYDAY_NAMES``, a word of the catalog's) is replaced only where it
    plainly stands for the employer (``_plainly_the_employer``)."""
    before, after = r"(?<!\w)", r"(?!\w)"
    if not loose:
        before, after = r"(?<![\w@./:-])", r"(?!\w|[.@/-]\w)"
    for name in names:
        words = name.split()
        pattern = before + r"\s+".join(re.escape(w) for w in words) + after
        if len(words) == 1 and _everyday(name):

            def swap(m: re.Match) -> str:
                return THE_COMPANY if _plainly_the_employer(m) else m.group(0)

            text = re.sub(pattern, swap, text, flags=re.I)
        else:
            text = re.sub(pattern, THE_COMPANY, text, flags=re.I)
    return text


def _labels(options: Iterable[str], chars: int | None = None) -> list[str]:
    """The first 20 labels that hold anything, stripped, each cut to
    ``chars`` when given."""
    out = (str(o or "").strip()[:chars].strip() for o in options)
    return [o for o in out if o][:MAX_CHOICES]


def prepare(
    wording: str,
    options: Sequence[str],
    *,
    company: str | None = None,
    names: Iterable[str] = (),
    private: Iterable[str] = (),
) -> tuple[str, list[str]]:
    """(wording, choices) as they may go out: ``strip_pii`` with the
    person's ``names`` and ``private`` strings first, so the person's own
    address, email, link or name comes out whole (review 3: "100 Boeing
    Way" must not become "100 the company Way"); then the page's
    ``company`` (and the company without its legal ending) becomes "the
    company", except a name that is one of the person's own (a "Dell" who
    applies to Dell); then the choices are cut to 20 of 80 characters. Each
    label is cleaned whole (the first 20 that hold anything) before it is
    cut, since a cut email or name is found by nothing."""
    names, private = list(names), list(private)
    mine = {part.lower() for n in names for part in (n, *n.split())}
    company_names = [n for n in _company_names(company) if n.lower() not in mine]

    def clean(text: str) -> str:
        return _without_company(strip_pii(text or "", names, private), company_names)

    return clean(wording).strip(), _labels(
        (clean(o) for o in _labels(options)), CHOICE_CHARS
    )


def build_messages(items: Sequence[tuple[str, Sequence[str]]]) -> list[dict]:
    """One system and one user message for up to 25 prepared questions
    (``prepare``: the choices go as they are). The system message lists the
    allowed fields as ``key: label`` lines; the user message is a JSON list
    of ``{"n", "q", "choices"}``. Nothing else: no site, company, user or
    answer. More than 25 items is a programming error (ValueError)."""
    if len(items) > MAX_ITEMS:
        raise ValueError(f"at most {MAX_ITEMS} questions a call, not {len(items)}")
    fields = "\n".join(f"{k}: {catalog.field(k).label}" for k in _allowed())
    system = f"{SYSTEM}\n\nFields:\n{fields}\n\n{REPLY}"
    questions = [
        {"n": n, "q": str(wording or ""), "choices": list(options)}
        for n, (wording, options) in enumerate(items, start=1)
    ]
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(questions, ensure_ascii=False)},
    ]


def cache_key(wording: str, options: Sequence[str]) -> str:
    """The shared cache's key for a prepared question (data-model 1.4):
    SHA-256 of ``catalog.VERSION``, the cleaned wording and the sorted
    cleaned choice labels, joined by a newline. The same for every user."""
    labels = sorted(c for c in (clean_question(o) for o in options) if c)
    raw = "\n".join([str(catalog.VERSION), clean_question(wording), *labels])
    return hashlib.sha256(raw.encode()).hexdigest()


def _asker(user_id) -> str:
    """Who asked, as kept beside a sure answer in the shared cache: a short
    hash of the account id, never the id itself."""
    return hashlib.sha256(f"match-asker\n{user_id}".encode()).hexdigest()[:16]


# --------------------------------------------------------------------------- #
# The server-wide bucket (one uvicorn process, so one bucket is the server)
# --------------------------------------------------------------------------- #


def _clock() -> float:
    return time.monotonic()


class _Bucket:
    """This helper's door to the one server-wide bucket every AI helper
    shares (``app.services.ai_bucket``, spec 087 FR-19): the matcher's
    fallback takes at ``suggest`` priority, under ``settings.ai_match_rpm``
    a minute (never 40). Its own breaker row stays its own (it is read
    before any take), so here the shared breaker is not consulted; a 401,
    403 or 429 seen here opens it for the other helpers too."""

    def reset(self) -> None:
        ai_bucket.reset()

    def take(self) -> bool:
        return ai_bucket.bucket.take("suggest", _clock(), breaker=False)

    def give_back(self) -> None:
        """A token taken for a request that was never sent."""
        ai_bucket.give_back()


_bucket = _Bucket()


# --------------------------------------------------------------------------- #
# The breaker (its own AppSetting row, so the daily model check, which
# rewrites ai_model_health, never reads or writes it: review)
# --------------------------------------------------------------------------- #

BREAKER_KEY = "profile_matcher_breaker"  # {until, why, noticed}


def _when(value) -> datetime | None:
    try:
        when = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return when if when.tzinfo is not None else when.replace(tzinfo=UTC)


async def _row(db) -> tuple[AppSetting | None, dict | None]:
    row = await db.get(AppSetting, BREAKER_KEY)
    if row is None:
        return None, None
    return row, dict(row.value) if isinstance(row.value, dict) else {}


async def entry(db) -> dict | None:
    """The breaker's row as kept (open, run out, or only ``noticed`` after
    the owner's reset); None when there is none."""
    return (await _row(db))[1]


def is_open(b: dict | None) -> dict | None:
    """``{until, why}`` while ``b`` (an ``entry``) holds the AI back."""
    if not isinstance(b, dict):
        return None
    until = _when(b.get("until"))
    if until is None or until <= datetime.now(UTC):
        return None
    return {"until": b.get("until"), "why": b.get("why")}


async def breaker(db) -> dict | None:
    """The open breaker as ``{until, why}``; None when there is none or its
    ``until`` has passed."""
    return is_open(await entry(db))


async def _write(db, row: AppSetting | None, value: dict) -> None:
    if row is None:
        db.add(AppSetting(key=BREAKER_KEY, value=value))
    else:
        row.value = value  # a new dict: the JSON column sees the change
    await db.flush()


def _retry_after(value: str | int | None) -> int:
    """A 429's ``Retry-After`` in seconds (at most an hour), or 60 when it
    has none or it isn't a number of seconds (an HTTP date, say)."""
    try:
        seconds = int(str(value).strip())
    except ValueError:
        return RATE_HOLD_S
    return min(seconds, AUTH_HOLD_S) if seconds > 0 else RATE_HOLD_S


async def trip(
    db, why: Literal["auth", "rate"], retry_after: str | int | None = None
) -> None:
    """Open the breaker: an hour for a refused key, with one outage report
    per outage (``noticed`` stays set until a good answer), and
    ``Retry-After`` or 60 seconds for a rate limit. Flushes; the caller
    commits."""
    from app.services import bug_reports

    row, before = await _row(db)
    noticed = bool((before or {}).get("noticed"))
    if why == "auth" and not noticed:
        try:
            async with db.begin_nested():
                await bug_reports.service_down(db, OUTAGE_NAME, OUTAGE_DETAIL)
            noticed = True
        except Exception:  # noqa: BLE001 — a report never keeps the breaker shut
            logger.warning("Couldn't report the AI matching outage", exc_info=True)
    hold = AUTH_HOLD_S if why == "auth" else _retry_after(retry_after)
    await _write(
        db,
        row,
        {
            "until": (datetime.now(UTC) + timedelta(seconds=hold)).isoformat(),
            "why": why,
            "noticed": noticed,
        },
    )


async def _recovered(db) -> None:
    """A good answer: the breaker's row goes, and the outage it reported is
    marked back up. Flushes; the caller commits."""
    from app.services import bug_reports

    row, b = await _row(db)
    if row is None:
        return
    await db.delete(row)
    await db.flush()
    if (b or {}).get("noticed"):
        await bug_reports.service_up(db, OUTAGE_NAME)


async def reset_breaker(db) -> None:
    """The owner's reset: the breaker closes now. An outage it reported
    stays ``noticed`` (not marked back up yet: the new key may be refused
    too, and that is the same outage), so the next good answer marks it
    back up. Flushes; the caller commits."""
    ai_bucket.bucket.close()
    row, b = await _row(db)
    if row is None:
        return
    if (b or {}).get("noticed"):
        await _write(db, row, {"noticed": True})
    else:
        await db.delete(row)
        await db.flush()


async def calls_today(db) -> int:
    """Today's AI matching calls, everyone's together (``boost_match``)."""
    kind = ai_boost.HELPERS[HELPER]
    total = await db.scalar(
        select(func.sum(UsageCounter.count)).where(
            UsageCounter.user_id.is_not(None),
            UsageCounter.kind == kind,
            UsageCounter.period == allowance.period_for(kind),
        )
    )
    return int(total or 0)


# --------------------------------------------------------------------------- #
# Asking
# --------------------------------------------------------------------------- #


class _Answer(BaseModel):
    n: int
    field: str | None = None
    sure: bool = False


class _Reply(BaseModel):
    answers: list[_Answer]


class _Done(Exception):
    """A call ended with no answer: its questions get ``status``, and with
    ``everything`` so does every question not answered yet."""

    def __init__(self, status: AiStatus, everything: bool = False):
        super().__init__(status)
        self.status, self.everything = status, everything


async def _own(work) -> None:
    """``work(db)`` in ai_boost's own short session, committed: never the
    caller's session. Never raises."""
    try:
        async with ai_boost._sessions()() as db:
            await work(db)
            await db.commit()
    except Exception:  # noqa: BLE001 — bookkeeping never breaks a fill
        logger.warning("AI matching bookkeeping failed", exc_info=True)


_UNREAD = object()  # the breaker's row not read yet


async def suggester(db, s: dict | None = None) -> FieldSuggester:
    """``NvidiaSuggester`` when a key is set, the matcher and its AI switch
    are on and the breaker is closed (``matcher_switch.ai_for``);
    ``NullSuggester`` otherwise. ``s``: the ``profile_matcher`` setting when
    the caller has read it. The breaker's row is read once, here, and handed
    to the suggester."""
    from app.profile import matcher_switch

    b = await entry(db)
    on = await matcher_switch.ai_for(db, s, breaker=is_open(b)) == "on"
    return NvidiaSuggester(entry=b) if on else NullSuggester()


class _Ledger:
    """What the batch in flight holds, so the overall deadline can settle
    it: the person's ``period`` while no answer came, a bucket token taken
    for a request not sent yet, a request out right now (``in_flight``),
    and whether a request went out and may have been worked on (a timeout
    or a junk reply: ``worked``). As ``allowance.spending``: a call is given
    back only when no request of it can have been worked on."""

    def __init__(self) -> None:
        self.period: str | None = None
        self.unsent = False
        self.in_flight = False
        self.worked = False


class NvidiaSuggester:
    """The AI fallback (research D30 to D32): the owner's key for every
    user, a question's wording and choice labels only. ``entry``: the
    breaker's row as ``suggester`` read it (read here when not given)."""

    def __init__(self, *, deadline_s: float = DEADLINE_S, entry=_UNREAD):
        self.deadline_s = deadline_s
        self.entry = entry

    async def suggest(self, wording: str, options: list[str], allowed: list[str]):
        """083's one-question shape. There is no person to count a call to,
        so it sends nothing; 084's callers use ``suggest_many``."""
        return None

    async def suggest_many(
        self,
        db,
        user,
        items: Sequence[tuple[str, Sequence[str]]],
        allowed: Sequence[str],
        *,
        company: str | None = None,
    ) -> list[Suggestion]:
        """One ``Suggestion`` per item, in order (``n`` from 1). ``items``
        are (wording, choice labels) of questions ``may_suggest`` allowed;
        ``company`` is the page's company (sent as "the company"). A field
        outside ``allowed`` (or outside ``allowed_fields``) reads as none.
        Never raises. ``db`` is only read (the person's details for
        ``strip_pii``); counters, cache and breaker are written in
        ai_boost's own sessions, never the caller's."""
        loop = asyncio.get_running_loop()
        end = loop.time() + self.deadline_s
        keep = set(allowed) & set(_allowed())
        out: dict[int, Suggestion] = {}
        counts = {"cache": 0, "asked": 0, "calls": 0}
        ledger = _Ledger()

        def give(n: int, field: str | None, sure, status: AiStatus) -> None:
            field = field if field in keep else None
            out[n] = Suggestion(n, field, bool(sure) and field is not None, status)

        def rest(status: AiStatus) -> None:
            for n in range(1, len(items) + 1):
                if n not in out:
                    out[n] = Suggestion(n, None, False, status)

        try:
            async with asyncio.timeout_at(end):
                await self._ask_all(
                    db, user, items, company, give, rest, counts, end, ledger
                )
        except TimeoutError:
            rest("timeout")
            await self._settle(user, ledger)
        except Exception:  # noqa: BLE001 - the AI fallback never breaks a fill
            logger.warning("AI matching failed", exc_info=True)
            rest("failed")
        rest("failed")  # nothing is left by then; never a short list
        # Counts only: never a word of a question or a reply.
        logger.info(
            "AI matching: questions=%d cache=%d asked=%d calls=%d",
            len(items),
            counts["cache"],
            counts["asked"],
            counts["calls"],
        )
        return [out[n] for n in range(1, len(items) + 1)]

    async def _settle(self, user, ledger: _Ledger) -> None:
        """The deadline came with a batch and no answer: a bucket token
        taken for a request never sent goes back, and so does the person's
        call when no request of it went out (one that went out may have
        been worked on; NVIDIA's minute counted it too)."""
        if ledger.unsent:
            ledger.unsent = False
            _bucket.give_back()
        if ledger.period is not None and not (ledger.in_flight or ledger.worked):
            period, ledger.period = ledger.period, None

            async def give_back(db) -> None:
                await allowance.boost_refund(
                    db, user.id, ai_boost.HELPERS[HELPER], period
                )

            await _own(give_back)

    async def _ask_all(
        self, db, user, items, company, give, rest, counts, end, ledger
    ) -> None:
        # Read now: the caller's object is never loaded again from here, and
        # the caller's session is never used (a failure or the deadline
        # there would leave resolve's session broken).
        me = SimpleNamespace(
            id=user.id,
            role=user.role,
            name=user.name,
            email=user.email,
            profile_store_since=getattr(user, "profile_store_since", None),
        )
        if self.entry is _UNREAD:
            self.entry = await self._read_entry()
        b = is_open(self.entry)
        if b is not None:
            # A refused key: off without trying; a rate limit: busy.
            rest("busy" if b.get("why") == "rate" else "off")
            return
        found: dict = {}

        async def details(own) -> None:
            found["d"] = await ai_boost.personal_details(own, me)

        await _own(details)
        if "d" not in found:
            # Nothing goes out unless the person can be taken out of it.
            rest("failed")
            return
        names, private = found["d"]
        by = _asker(me.id)
        pending: dict[str, list[int]] = {}  # cache key -> question numbers
        sent: dict[str, tuple[str, list[str]]] = {}
        for n, (wording, options) in enumerate(items, start=1):
            q, choices = prepare(
                wording, options, company=company, names=names, private=private
            )
            # The owner's rule again, on what would go out: never a
            # sensitive question's wording.
            if not clean_question(q) or sensitive_words(q, choices):
                give(n, None, False, "refused")
                continue
            key = cache_key(q, choices)
            pending.setdefault(key, []).append(n)
            sent.setdefault(key, (q, choices))
        for key, hit in (await ai_boost.cache_get_many(HELPER, list(pending))).items():
            # Another person's sure answer is only a suggestion: the other
            # questions of the call it came from could have steered it.
            sure = bool(hit.get("sure")) and hit.get("by") == by
            for n in pending.pop(key):
                counts["cache"] += 1
                give(n, hit.get("field_key"), sure, "cache")
        keys = list(pending)
        models = await ai_boost.models_in_order() if keys else []
        for i in range(0, len(keys), MAX_ITEMS):
            batch = keys[i : i + MAX_ITEMS]
            try:
                answers = await self._ask_batch(
                    me, [sent[k] for k in batch], models, counts, end, ledger
                )
            except _Done as done:
                if done.everything:
                    rest(done.status)
                    return
                for k in batch:
                    for n in pending[k]:
                        give(n, None, False, done.status)
                continue
            kept: dict[str, dict] = {}
            for j, k in enumerate(batch, start=1):
                a = answers.get(j)
                field = a.field if a is not None and a.field in _allowed() else None
                sure = a is not None and a.sure and field is not None
                if a is not None:  # a missing n is no answer: not kept
                    kept[k] = (
                        {"field_key": field, "sure": sure, "by": by}
                        if sure
                        else {"field_key": field, "sure": False}
                        if field
                        else {"field_key": None}
                    )
                for n in pending[k]:
                    counts["asked"] += 1
                    give(n, field, sure, "used")
            await ai_boost.cache_put_many(HELPER, kept)

    async def _read_entry(self) -> dict | None:
        """The breaker's row, read in ai_boost's own session."""
        found: dict = {}

        async def read(db) -> None:
            found["b"] = await entry(db)

        await _own(read)
        return found.get("b")

    async def _ask_batch(
        self,
        me,
        questions: list[tuple[str, list[str]]],
        models: list[str],
        counts,
        end: float,
        ledger: _Ledger,
    ) -> dict[int, _Answer]:
        """One call of up to 25 questions: {n: answer}. Raises ``_Done``. A
        cap or an empty bucket ends every later batch too (``everything``).
        Each model gets at most ``ATTEMPT_S`` of what is left of the
        deadline (the last one all of it), so a hung first model leaves the
        next one time to answer."""
        loop = asyncio.get_running_loop()
        if not _bucket.take():
            raise _Done("busy", everything=True)
        ledger.unsent = True
        period: dict = {}

        async def take(db) -> None:
            period["p"] = await allowance.boost_take(db, me, ai_boost.HELPERS[HELPER])

        await _own(take)
        if period.get("p") is None:
            ledger.unsent = False
            _bucket.give_back()  # nothing was sent
            raise _Done("cap", everything=True)
        ledger.period = period["p"]
        ledger.worked = ledger.in_flight = False

        async def refund() -> None:
            """Give the call back, unless a request of it went out and may
            have been worked on (a timeout or a junk reply): those stay
            counted, so the caps bound what NVIDIA is asked to do."""
            if ledger.worked:
                ledger.period = None
                return
            ledger.period = None

            async def give_back(db) -> None:
                await allowance.boost_refund(
                    db, me.id, ai_boost.HELPERS[HELPER], period["p"]
                )

            await _own(give_back)

        messages = build_messages(questions)
        max_tokens = 64 + 32 * len(questions)
        for i, model in enumerate(models):
            if i:
                if not _bucket.take():
                    await refund()
                    raise _Done("busy", everything=True)
                ledger.unsent = True
            left = end - loop.time()
            if left < MIN_ATTEMPT_S:
                ledger.unsent = False
                _bucket.give_back()  # not sent: no time left to wait for it
                await refund()
                raise _Done("timeout", everything=True)
            wait = left if i == len(models) - 1 else min(left, ATTEMPT_S)
            counts["calls"] += 1
            ledger.unsent, ledger.in_flight = False, True
            try:
                text = await ai_boost.post_chat(
                    model, messages, max_tokens, timeout_s=wait
                )
            except ai_boost._NextModel as exc:
                ledger.in_flight = False
                ledger.worked = ledger.worked or exc.timed_out
                logger.info("AI matching: model=%s %s, next", model, exc.why)
                continue
            except ai_boost._Stop as stop:
                ledger.in_flight = False
                logger.info("AI matching: model=%s %s, stop", model, stop)
                await refund()
                status, retry = stop.status, stop.retry_after
                ai_bucket.trip(status, retry)  # the other helpers stop too
                if status in (401, 403):
                    await _own(lambda db: trip(db, "auth"))
                    raise _Done("off", everything=True) from None
                if status == 429:
                    await _own(lambda db, retry=retry: trip(db, "rate", retry))
                    raise _Done("busy", everything=True) from None
                raise _Done("failed") from None
            ledger.in_flight = False
            reply = ai_boost.parse_reply(text, _Reply)
            if reply is None:
                ledger.worked = True  # it answered: the work was done
                logger.info("AI matching: model=%s junk reply, next", model)
                continue
            ledger.period = None  # answered: the call counts
            if self.entry is not None:
                # A breaker's row was there (run out, or kept after the
                # owner's reset): a good answer clears it, once.
                self.entry = None
                await _own(_recovered)
            answers: dict[int, _Answer] = {}
            for a in reply.answers:
                answers.setdefault(a.n, a)
            return answers
        # Every model failed: given back unless one timed out or answered
        # junk (review 3, as allowance.spending).
        await refund()
        raise _Done("failed")


# --------------------------------------------------------------------------- #
# Step 11 in resolve (data-model 2.3)
# --------------------------------------------------------------------------- #

SURE_SCORE = 0.80  # a sure AI answer: still only ask (087 FR-14)
UNSURE_SCORE = 0.60  # an unsure one: ask
# The call's own state when its questions came back differently: a reason
# a question was left wins over an answer, so the reply says why.
_CALL_STATES: tuple[AiStatus, ...] = (
    "timeout",
    "cap",
    "busy",
    "failed",
    "off",
    "used",
    "cache",
)


def refused(q: Question, m: Match, labels: frozenset[str] = frozenset()) -> bool:
    """Never sent (data-model section 4): ``may_suggest`` says no, the
    wording cleans to nothing, the box is a file box, or a sensitive field
    was among the matcher's candidates (``hint_sensitive``). Nor a wording
    that cleans like one of the person's custom field ``labels`` (cleaned):
    a label is the person's own words (SC-005)."""
    cleaned = clean_question(q.text)
    return (
        m.hint_sensitive
        or q.kind == "file"
        or not cleaned
        or cleaned in labels
        or not may_suggest(q.text, q.options, None)
    )


def _ai_match(q: Question, m: Match, s: Suggestion) -> Match:
    """The AI's answer as a match: always ``ask`` (a one-tap card), never
    ``fill`` and never ``check`` (spec 087 FR-14, D2: the AI said "sure,
    same" on 26% of hard negatives, so no AI answer fills or is filled to
    check, however sure). A sure answer keeps the higher score, so it is
    offered first. An answer the matcher's checks refuse
    (``matcher.ai_keeps``) leaves the question at ``fallback``. A field
    kept for no one (``reuse: never``, a statement the user makes) is
    ``never`` as step 10 makes it, and an unsure guess at one names no
    field (step 10's floor comes first)."""
    if s.field_key is None or not matcher.ai_keeps(q, s.field_key):
        return replace(m, ai=s.status)
    if catalog.field(s.field_key).reuse == "never":
        if not s.sure:
            return replace(m, ai=s.status)
        return Match(m.id, s.field_key, "ai", SURE_SCORE, decision="never", ai=s.status)
    # A whole list (skills, certifications) for a question that doesn't ask
    # for one is only an unsure offer (085-E round 2).
    sure = s.sure and matcher.list_asked(s.field_key, clean_question(q.text).split())
    return Match(
        m.id,
        s.field_key,
        "ai",
        SURE_SCORE if sure else UNSURE_SCORE,
        decision="ask",
        ai=s.status,
    )


async def fallback(
    db,
    user,
    questions: Sequence[Question],
    matches: Sequence[Match],
    *,
    company: str | None = None,
    s: dict | None = None,
) -> tuple[list[Match], AiStatus]:
    """Step 11: the questions the rules left at ``fallback`` go to the
    suggester, when the AI switch is on (``suggester``) and ``refused``
    doesn't keep them back. Every other match comes back as it was. Returns
    the matches and the call's AI state: ``off`` when nothing was asked."""
    out = list(matches)
    ai = await suggester(db, s)
    if not isinstance(ai, NvidiaSuggester):
        return out, "off"
    waiting = [i for i, m in enumerate(matches) if m.decision == "fallback"]
    if not waiting:
        return out, "off"
    labels = frozenset(
        clean_question(cf.label)
        for cf in await store.custom_fields(db, user.id, include_merged=True)
    )
    asked: list[int] = []
    for i in waiting:
        if refused(questions[i], matches[i], labels):
            out[i] = replace(matches[i], ai="refused")
        else:
            asked.append(i)
    if not asked:
        return out, "off"
    got = await ai.suggest_many(
        db,
        user,
        [(questions[i].text, list(questions[i].options)) for i in asked],
        allowed_fields(),
        company=company,
    )
    for i, g in zip(asked, got, strict=True):
        out[i] = _ai_match(questions[i], matches[i], g)
    states = {g.status for g in got}
    state = next((st for st in _CALL_STATES if st in states), "off")
    return out, state
