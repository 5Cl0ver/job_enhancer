"""The AI fallback (spec 084, research D30 to D32): the plumbing it rides on
(T016: ``ai_boost`` helper ``match`` and ``post_chat``, ``AI_MATCH_RPM``,
the ``boost_match`` allowance), what it sends (T017) and how it asks: the
shared cache, the limits, the deadline and the breaker (T018, research D31).

Every test talks to a fake HTTP transport (``ai_boost._transport``):
nothing ever reaches NVIDIA. Invented accounts only.
"""

import asyncio
import hashlib
import json
import time
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import Settings, settings
from app.models.usage import AppSetting, UsageCounter
from app.profile import catalog, matcher, matcher_switch, suggest
from app.profile.clean import clean_question
from app.profile.interfaces import NullSuggester
from app.services import ai_boost, allowance, bug_reports


def _reply(content: str, status: int = 200) -> httpx.Response:
    if status != 200:
        return httpx.Response(status, json={"error": "x"})
    return httpx.Response(
        200, json={"choices": [{"message": {"role": "assistant", "content": content}}]}
    )


class FakeNvidia:
    """Answers every request with one scripted reply; records each body."""

    def __init__(self, content: str = "{}", status: int = 200):
        self.content, self.status = content, status
        self.calls: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(json.loads(request.content))
        return _reply(self.content, self.status)


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


@pytest.fixture
def fake(monkeypatch):
    def make(content: str = "{}", status: int = 200) -> FakeNvidia:
        f = FakeNvidia(content, status)
        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(f))
        return f

    return make


async def _count(db, user_id, kind) -> int:
    return (
        await db.scalar(
            select(UsageCounter.count).where(
                UsageCounter.user_id.is_(None)
                if user_id is None
                else UsageCounter.user_id == user_id,
                UsageCounter.kind == kind,
            )
        )
        or 0
    )


# --------------------------------------------------------------------------- #
# T016: the helper, the public post, the rate setting, the allowance kind
# --------------------------------------------------------------------------- #


def test_match_helper_spends_boost_match():
    assert ai_boost.HELPERS["match"] == "boost_match"
    assert allowance.MATCH_KINDS == ("boost_match",)
    assert "boost_match" in allowance.DAILY_KINDS
    assert allowance.DEFAULTS["boost_match"] == 40
    assert allowance.kinds_on()["boost_match"] is False


def test_boost_match_is_not_a_smart_boost_switch_helper():
    """Nothing about the person is sent, so the person's Smart boost switch
    does not gate it (D30): Me → My AI keeps its seven helpers, and
    ``BOOST_KINDS`` is main's (review)."""
    assert "boost_match" not in allowance.BOOST_KINDS
    assert allowance.BOOST_KINDS == (
        "boost_titles",
        "boost_look",
        "boost_answer",
        "boost_reword",
        "boost_suggest",
        "boost_letter",
        "boost_fill",
    )


def test_boost_match_has_a_plain_name():
    over = allowance.AllowanceExceeded("boost_match", 40)
    assert "Matching help for new questions" in over.message


async def test_post_chat_is_the_public_post(fake):
    assert not hasattr(ai_boost, "_post")
    f = fake("hello")
    msgs = [{"role": "user", "content": "Say OK."}]
    assert await ai_boost.post_chat("vendor/model", msgs, 16) == "hello"
    assert f.calls[0]["model"] == "vendor/model"
    assert f.calls[0]["messages"] == msgs
    assert f.calls[0]["max_tokens"] == 16


@pytest.mark.parametrize("status", [401, 403, 429])
async def test_post_chat_stops_on_a_refused_key_or_a_rate_limit(fake, status):
    fake(status=status)
    with pytest.raises(ai_boost._Stop):
        await ai_boost.post_chat("vendor/model", [{"role": "user", "content": "x"}], 8)


def _settings(**env) -> Settings:
    return Settings(
        _env_file=None,
        database_url="sqlite+aiosqlite://",
        supabase_url="https://example.supabase.co",
        nvidia_api_key="",
        **env,
    )


def test_ai_match_rpm_defaults_to_30(monkeypatch):
    monkeypatch.delenv("AI_MATCH_RPM", raising=False)
    assert _settings().ai_match_rpm == 30


def test_ai_match_rpm_is_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("AI_MATCH_RPM", "12")
    assert _settings().ai_match_rpm == 12


@pytest.mark.parametrize("bad", ["0", "-3", "many"])
def test_ai_match_rpm_must_be_a_positive_number(monkeypatch, bad):
    monkeypatch.setenv("AI_MATCH_RPM", bad)
    with pytest.raises(ValidationError):
        _settings()


async def test_boost_match_counts_the_person_and_the_app(db_session, test_user):
    await allowance.save_limits(db_session, {"boost_match": 2})
    taken = [
        await allowance.boost_take(db_session, test_user, "boost_match")
        for _ in range(3)
    ]
    assert [t is not None for t in taken] == [True, True, False]
    assert await _count(db_session, test_user.id, "boost_match") == 2
    assert await _count(db_session, None, allowance.BOOST_APP) == 2
    await allowance.boost_refund(db_session, test_user.id, "boost_match", taken[0])
    assert await _count(db_session, test_user.id, "boost_match") == 1
    assert await _count(db_session, None, allowance.BOOST_APP) == 1


async def test_boost_match_owner_is_counted_never_stopped(db_session, admin_user):
    await allowance.save_limits(db_session, {"boost_match": 1})
    for _ in range(3):
        assert await allowance.boost_take(db_session, admin_user, "boost_match")
    assert await _count(db_session, admin_user.id, "boost_match") == 3


async def test_boost_match_stops_at_the_apps_day(db_session, admin_user):
    await allowance.save_limits(db_session, {"boost_app_day": 1})
    assert await allowance.boost_take(db_session, admin_user, "boost_match")
    assert await allowance.boost_take(db_session, admin_user, "boost_match") is None
    assert await _count(db_session, admin_user.id, "boost_match") == 1


async def test_owner_can_set_the_boost_match_limit(admin_client):
    r = await admin_client.put("/v1/admin/allowances", json={"boost_match": 25})
    assert r.status_code == 200, r.text
    assert r.json()["boost_match"] == 25


async def test_my_ai_card_is_unchanged(client):
    """The Smart boost reply (Me → My AI) does not list ``match``."""
    body = (await client.get("/v1/me/smart-boost")).json()
    assert "match" not in body["caps_left"] and "match" not in body["caps"]


# --------------------------------------------------------------------------- #
# T017: what goes out (data-model section 4) and the cache key (1.4)
# --------------------------------------------------------------------------- #

SENSITIVE = [f for f in catalog.CATALOG.fields if f.sensitive]


def _system(messages: list[dict]) -> str:
    assert [m["role"] for m in messages] == ["system", "user"]
    return messages[0]["content"]


def _items(messages: list[dict]) -> list[dict]:
    return json.loads(messages[1]["content"])


def test_allowed_fields_are_the_non_sensitive_catalog_fields():
    """Never a strict field either (D50: only a rule that reads every word
    may answer one; review)."""
    allowed = suggest.allowed_fields()
    strict = matcher.data().strict_fields
    want = [
        f.id
        for f in catalog.CATALOG.fields
        if not f.sensitive and (f.store or f.derive) and f.id not in strict
    ]
    assert allowed == want
    assert len(allowed) == len(set(allowed)) > 60
    for key in allowed:
        f = catalog.field(key)
        assert f is not None and not f.sensitive
        assert not catalog.is_custom(key)
    for f in SENSITIVE:
        assert f.id not in allowed


def test_the_system_message_offers_only_the_allowed_fields():
    system = _system(suggest.build_messages([("What is your favourite colour?", [])]))
    assert system.startswith(
        "You match job application questions to profile fields. Answer with JSON only."
    )
    lines = system.splitlines()
    offered = {
        ln.split(": ", 1)[0] for ln in lines if ln.split(": ", 1)[0] in catalog.FIELDS
    }
    assert offered == set(suggest.allowed_fields())
    for key in suggest.allowed_fields():
        assert f"{key}: {catalog.field(key).label}" in lines
    assert "Use none when no field fits." in system


def test_no_sensitive_field_and_no_custom_field_is_ever_offered():
    sent = json.dumps(suggest.build_messages([("Tell us about yourself", ["A", "B"])]))
    for f in SENSITIVE:
        assert f"{f.id}:" not in sent
    # Custom fields are the user's own saved wordings: no part of the
    # message can name one (they aren't an input to build_messages at all).
    assert catalog.CUSTOM_PREFIX not in sent


def test_the_user_message_holds_only_n_q_and_choices():
    msgs = suggest.build_messages(
        [("Desired start date", []), ("How did you hear about us?", ["Friend", "Ad"])]
    )
    assert _items(msgs) == [
        {"n": 1, "q": "Desired start date", "choices": []},
        {"n": 2, "q": "How did you hear about us?", "choices": ["Friend", "Ad"]},
    ]


def test_choices_are_cut_to_20_of_80_characters():
    long = ["x" * 120] + [f"Choice {i}" for i in range(40)]
    (item,) = _items(suggest.build_messages([suggest.prepare("Pick one", long)]))
    assert len(item["choices"]) == 20
    assert item["choices"][0] == "x" * 80
    assert all(len(c) <= 80 for c in item["choices"])


def test_at_most_25_questions_a_message():
    suggest.build_messages([(f"Question {i}", []) for i in range(25)])
    with pytest.raises(ValueError):
        suggest.build_messages([(f"Question {i}", []) for i in range(26)])


def test_the_company_becomes_the_company():
    q, opts = suggest.prepare(
        "Why do you want to work at Acme Corp?",
        ["I love ACME CORP's products", "Other"],
        company="Acme Corp",
    )
    assert q == "Why do you want to work at the company?"
    assert opts == ["I love the company's products", "Other"]


def test_the_company_without_its_legal_ending_is_replaced_too():
    q, _ = suggest.prepare(
        "Have you worked for Acme before? Acme, Inc. is an equal...",
        [],
        company="Acme, Inc.",
    )
    assert "acme" not in q.lower()
    assert q.count("the company") == 2


def test_a_company_inside_another_word_stays():
    q, _ = suggest.prepare("Describe your Bytedance experience", [], company="Byte")
    assert q == "Describe your Bytedance experience"


def test_the_person_goes_first_then_the_company():
    """The person comes out first (review 3), so a company that holds the
    person's name reads "[name] Consulting": no part of the name goes."""
    q, _ = suggest.prepare(
        "Why Jo Ng Consulting? Email jo.ng@example.com if unsure, Jo.",
        [],
        company="Jo Ng Consulting",
        names=["Jo Ng"],
        private=["jo.ng@example.com"],
    )
    assert q.startswith("Why [name] Consulting?")
    assert "jo.ng@example.com" not in q and "Jo" not in q
    assert "[name]" in q


@pytest.mark.parametrize(
    "text, private",
    [
        ("Send my offer to fabianr@acme.com?", "fabianr@acme.com"),
        (
            "Is https://acme.com/careers/fabianr-portfolio your portfolio?",
            "https://acme.com/careers/fabianr-portfolio",
        ),
        ("Is x@proton.me your email?", "x@proton.me"),
    ],
)
def test_a_private_value_holding_the_company_is_still_stripped(text, private):
    """The company is replaced around ``strip_pii``, never inside the
    person's own email or link: "fabianr@the company.com" would send the
    rest of it (review)."""
    company = "Proton" if "proton" in text else "Acme"
    q, opts = suggest.prepare(
        text,
        [f"Yes, {private}", "No"],
        company=company,
        names=["Fabian Rodriguez"],
        private=[private],
    )
    sent = json.dumps([q, opts]).lower()
    assert "fabianr" not in sent and "x@" not in sent
    assert company.lower() not in sent
    assert "[private]" in q


def test_an_employers_own_link_loses_the_company_too():
    q, _ = suggest.prepare(
        "Have you read https://acme.com/values before applying?", [], company="Acme"
    )
    assert "acme" not in q.lower() and "the company" in q


def test_a_choice_is_cleaned_whole_before_it_is_cut():
    """A long label that ends in the person's email: cutting first would
    leave a piece no pattern knows ("fabianrodz@gma") (review)."""
    email = "fabianrodz@gmail.com"
    label = "Send updates to my email address on file, " + "x" * 30 + " " + email
    assert len(label) > suggest.CHOICE_CHARS
    _, opts = suggest.prepare("How should we reach you?", [label, "Phone"], private=[])
    assert "fabian" not in json.dumps(opts)
    _, opts = suggest.prepare(
        "Who are you?",
        ["y" * 75 + " Fabian Rodriguez", "Someone else"],
        names=["Fabian Rodriguez"],
    )
    assert "fabi" not in opts[0].lower() and all(len(o) <= 80 for o in opts)


def test_strip_pii_runs_on_the_wording_and_the_choices():
    q, opts = suggest.prepare(
        "Is 555-123-4567 still the best number for Dana Ruiz?",
        ["Yes, dana@example.com", "No"],
        names=["Dana Ruiz"],
    )
    assert "555" not in q and "Dana" not in q and "Ruiz" not in q
    assert "dana@example.com" not in json.dumps(opts)


def test_no_company_means_the_wording_is_only_stripped():
    assert suggest.prepare("Years of experience", ["0-1", "2-5"]) == (
        "Years of experience",
        ["0-1", "2-5"],
    )


def test_cache_key_is_sha256_of_version_wording_and_sorted_labels():
    wording, options = "How did you hear about us?", ["Referral", "Job board"]
    raw = "\n".join(
        [
            str(catalog.VERSION),
            clean_question(wording),
            *sorted(clean_question(o) for o in options),
        ]
    )
    want = hashlib.sha256(raw.encode()).hexdigest()
    assert suggest.cache_key(wording, options) == want


def test_cache_key_ignores_choice_order_and_what_cleaning_drops():
    a = suggest.cache_key("How did you hear about us?", ["Referral", "Job board"])
    b = suggest.cache_key("  how did you HEAR about us  ", ["Job board", "Referral"])
    assert a == b


def test_cache_key_differs_with_the_choices_the_wording_or_the_catalog(monkeypatch):
    base = suggest.cache_key("Are you willing to travel?", ["Yes", "No"])
    assert base != suggest.cache_key(
        "Are you willing to travel?", ["Yes", "No", "Some"]
    )
    assert base != suggest.cache_key("Are you willing to relocate?", ["Yes", "No"])
    monkeypatch.setattr(catalog, "VERSION", catalog.VERSION + 1)
    assert base != suggest.cache_key("Are you willing to travel?", ["Yes", "No"])


def test_one_question_at_two_employers_shares_one_cache_key():
    one = suggest.prepare("Why do you want to work at Acme?", [], company="Acme")
    two = suggest.prepare("Why do you want to work at Globex?", [], company="Globex")
    assert one == two
    assert suggest.cache_key(*one) == suggest.cache_key(*two)


async def test_only_the_built_messages_reach_the_wire(fake):
    """Through the fake transport: the request holds the two messages and the
    model's settings, and no company, name or email."""
    f = fake('{"answers": []}')
    item = suggest.prepare(
        "Why Acme? Reach me at sam.lee@example.com",
        ["Acme's mission", "Other"],
        company="Acme",
        names=["Sam Lee"],
    )
    msgs = suggest.build_messages([item])
    await ai_boost.post_chat("vendor/model", msgs, 200)
    (body,) = f.calls
    assert set(body) == {"model", "messages", "max_tokens", "temperature"}
    assert body["messages"] == msgs
    wire = json.dumps(body)
    for gone in ("Acme", "sam.lee@example.com", "Sam", "Lee"):
        assert gone not in wire


# --------------------------------------------------------------------------- #
# T018: NvidiaSuggester.suggest_many, every row of research D31
# --------------------------------------------------------------------------- #

M1, M2 = "vendor/first", "vendor/second"
FIELD_A, FIELD_B = suggest.allowed_fields()[:2]


class Script:
    """A fake NVIDIA that answers each request with the next step of a
    script, or with ``default`` once the script runs out. A step is a status
    code, a ``(status, headers)`` pair, a reply text, or a callable taking
    the questions sent and giving the reply text. Records every body."""

    def __init__(self, *steps, default=None, sleep: float = 0.0):
        self.steps, self.default, self.sleep = list(steps), default, sleep
        self.calls: list[dict] = []

    @property
    def models(self) -> list[str]:
        return [c["model"] for c in self.calls]

    @staticmethod
    def questions(body: dict) -> list[dict]:
        return json.loads(body["messages"][1]["content"])

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append(body)
        if self.sleep:
            await asyncio.sleep(self.sleep)
        step = self.steps.pop(0) if self.steps else self.default
        if callable(step):
            step = step(self.questions(body))
        if isinstance(step, tuple):
            return httpx.Response(step[0], headers=step[1], json={"error": "x"})
        if isinstance(step, int):
            return _reply("", step)
        return _reply(step)


def answer(field_for_q=lambda q: FIELD_A, sure: bool = True):
    """A good reply: one answer per question sent."""

    def make(questions: list[dict]) -> str:
        return json.dumps(
            {
                "answers": [
                    {"n": q["n"], "field": field_for_q(q["q"]), "sure": sure}
                    for q in questions
                ]
            }
        )

    return make


@pytest.fixture
def script(monkeypatch):
    def make(*steps, default=None, sleep: float = 0.0) -> Script:
        s = Script(*steps, default=default, sleep=sleep)
        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(s))
        return s

    return make


@pytest.fixture
def ai_on(monkeypatch, engine):
    """Two models, the shared sessions on the test database, a full bucket
    and a clock for it that a test moves by hand."""
    monkeypatch.setattr(settings, "nvidia_models_raw", f"{M1},{M2}")
    monkeypatch.setattr(settings, "nvidia_model", "")
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    clock = {"t": 1000.0}
    monkeypatch.setattr(suggest, "_clock", lambda: clock["t"])
    suggest._bucket.reset()
    yield clock
    suggest._bucket.reset()


async def _switch(db, mode="on", ai="on"):
    await matcher_switch.set_setting(db, mode=mode, ai=ai)
    await db.commit()


async def _ask(db, user, items, allowed=None, **kw) -> list:
    return await suggest.NvidiaSuggester(**kw).suggest_many(
        db, user, items, allowed or suggest.allowed_fields()
    )


async def _breaker_row(db) -> AppSetting | None:
    """The breaker's row as it is now (written in ai_boost's own
    sessions)."""
    return await db.scalar(
        select(AppSetting)
        .where(AppSetting.key == suggest.BREAKER_KEY)
        .execution_options(populate_existing=True)
    )


async def _breaker_value(db) -> dict | None:
    row = await _breaker_row(db)
    return dict(row.value) if row else None


async def _expire_breaker(db) -> None:
    row = await _breaker_row(db)
    past = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
    row.value = {**row.value, "until": past}
    await db.commit()


def _seconds_from_now(iso: str) -> float:
    return (datetime.fromisoformat(iso) - datetime.now(UTC)).total_seconds()


async def test_no_key_gives_the_null_suggester(db_session, test_user, ai_on, script):
    await _switch(db_session)
    settings.nvidia_api_key = ""
    s = await suggest.suggester(db_session)
    assert isinstance(s, NullSuggester)
    f = script(default=answer())
    out = await s.suggest_many(db_session, test_user, [("Q", [])], ["x"])
    assert [o.status for o in out] == ["off"] and f.calls == []


@pytest.mark.parametrize(("mode", "ai"), [("on", "off"), ("off", "on")])
async def test_the_switch_off_gives_the_null_suggester(db_session, ai_on, mode, ai):
    await _switch(db_session, mode=mode, ai=ai)
    assert isinstance(await suggest.suggester(db_session), NullSuggester)


async def test_key_and_switch_on_give_the_nvidia_suggester(db_session, ai_on):
    await _switch(db_session)
    assert isinstance(await suggest.suggester(db_session), suggest.NvidiaSuggester)


async def test_a_reply_maps_to_each_question(db_session, test_user, ai_on, script):
    """A known field is kept with its ``sure``; ``none``, a field outside the
    allowed list and a missing ``n`` all read as no field."""
    sensitive = SENSITIVE[0].id

    def reply(questions):
        return json.dumps(
            {
                "answers": [
                    {"n": 1, "field": FIELD_A, "sure": True},
                    {"n": 2, "field": FIELD_B, "sure": False},
                    {"n": 3, "field": "none", "sure": True},
                    {"n": 4, "field": sensitive, "sure": True},
                ]
            }
        )

    f = script(reply)
    items = [(f"Question {i}", []) for i in range(1, 6)]
    out = await _ask(db_session, test_user, items)
    assert [(o.n, o.field_key, o.sure, o.status) for o in out] == [
        (1, FIELD_A, True, "used"),
        (2, FIELD_B, False, "used"),
        (3, None, False, "used"),
        (4, None, False, "used"),
        (5, None, False, "used"),
    ]
    assert len(f.calls) == 1 and f.models == [M1]
    assert await _count(db_session, test_user.id, "boost_match") == 1
    assert await _count(db_session, None, allowance.BOOST_APP) == 1
    # A missing n is not an answer: not kept, so it is asked again later.
    kept = await ai_boost.cache_get_many(
        "match", [suggest.cache_key(w, o) for w, o in items]
    )
    assert len(kept) == 4


async def test_the_callers_allowed_list_narrows_the_answer(
    db_session, test_user, ai_on, script
):
    script(answer(lambda q: FIELD_B))
    (out,) = await _ask(db_session, test_user, [("Q", [])], allowed=[FIELD_A])
    assert out.field_key is None


async def test_the_page_company_never_goes_out(db_session, test_user, ai_on, script):
    f = script(answer())
    await suggest.NvidiaSuggester().suggest_many(
        db_session,
        test_user,
        [("Why do you want to work at Acme?", ["Acme's mission", "Other"])],
        suggest.allowed_fields(),
        company="Acme",
    )
    wire = json.dumps(f.calls)
    assert "Acme" not in wire and "the company" in wire


async def test_the_shared_cache_serves_every_user_none_answers_too(
    db_session, test_user, admin_user, ai_on, script
):
    items = [("How did you hear about us?", ["Friend", "Ad"]), ("Favourite?", [])]
    f = script(answer(lambda q: FIELD_A if q.startswith("How") else "none"))
    first = await _ask(db_session, test_user, items)
    assert [(o.field_key, o.status) for o in first] == [
        (FIELD_A, "used"),
        (None, "used"),
    ]
    # Another person, the same questions (choices in another order): no
    # call, nothing spent, the none kept too. Another person's sure answer
    # is only a suggestion (``ask``): the other questions of the batch it
    # came from could have steered it (review).
    again = await _ask(
        db_session,
        admin_user,
        [("how did you hear about us", ["Ad", "Friend"]), items[1]],
    )
    assert [(o.field_key, o.sure, o.status) for o in again] == [
        (FIELD_A, False, "cache"),
        (None, False, "cache"),
    ]
    assert len(f.calls) == 1
    assert await _count(db_session, admin_user.id, "boost_match") == 0
    # The person who asked keeps their own sure answer.
    mine = await _ask(db_session, test_user, items[:1])
    assert [(o.field_key, o.sure, o.status) for o in mine] == [(FIELD_A, True, "cache")]
    kept = await ai_boost.cache_get_many(
        "match", [suggest.cache_key(*items[0]), suggest.cache_key(*items[1])]
    )
    by = suggest._asker(test_user.id)
    assert by != suggest._asker(admin_user.id) and str(test_user.id) not in by
    assert kept == {
        suggest.cache_key(*items[0]): {"field_key": FIELD_A, "sure": True, "by": by},
        suggest.cache_key(*items[1]): {"field_key": None},
    }


async def test_a_question_twice_in_one_call_is_asked_once(
    db_session, test_user, ai_on, script
):
    f = script(answer())
    out = await _ask(
        db_session, test_user, [("Same?", []), ("same", []), ("Other", [])]
    )
    assert [o.field_key for o in out] == [FIELD_A] * 3
    assert [q["q"] for q in Script.questions(f.calls[0])] == ["Same?", "Other"]


async def test_junk_is_not_cached(db_session, test_user, ai_on, script):
    f = script("not json", '{"answers": "nope"}')
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (None, "failed")
    assert f.models == [M1, M2]
    assert await ai_boost.cache_get_many("match", [suggest.cache_key("Q", [])]) == {}
    # The models answered (junk): the work was done, so the call stays
    # counted (review 3, as allowance.spending).
    assert await _count(db_session, test_user.id, "boost_match") == 1
    script(answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "used"


async def test_the_5_second_deadline(db_session, test_user, ai_on, script):
    assert suggest.DEADLINE_S == 5.0
    script(default=answer(), sleep=6.0)
    started = time.monotonic()
    out = await _ask(db_session, test_user, [("Q1", []), ("Q2", [])], deadline_s=1.0)
    assert time.monotonic() - started < 4.0
    assert [(o.field_key, o.status) for o in out] == [(None, "timeout")] * 2
    # Not cached; the request went out, so it stays counted (the model may
    # have done the work: review 3, as allowance.spending).
    assert await ai_boost.cache_get_many("match", [suggest.cache_key("Q1", [])]) == {}
    assert await _count(db_session, test_user.id, "boost_match") == 1


async def test_a_model_timeout_tries_the_next_model(
    db_session, test_user, ai_on, monkeypatch
):
    def slow_first(request):
        body = json.loads(request.content)
        if body["model"] == M1:
            raise httpx.ReadTimeout("slow")
        return _reply(answer()(Script.questions(body)))

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(slow_first))
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (FIELD_A, "used")


async def test_the_server_wide_bucket(
    db_session, test_user, admin_user, ai_on, script, monkeypatch
):
    monkeypatch.setattr(settings, "ai_match_rpm", 2)
    f = script(default=answer())
    for q in ("Q1", "Q2"):
        assert (await _ask(db_session, test_user, [(q, [])]))[0].status == "used"
    # Past the bucket (for anyone): busy, no call, nothing spent.
    (out,) = await _ask(db_session, admin_user, [("Q3", [])])
    assert (out.field_key, out.status) == (None, "busy")
    assert len(f.calls) == 2
    assert await _count(db_session, admin_user.id, "boost_match") == 0
    # A cache hit still answers, at no cost.
    (hit,) = await _ask(db_session, admin_user, [("Q1", [])])
    assert hit.status == "cache"
    # Half a minute later, one request's worth is back.
    ai_on["t"] += 30
    assert (await _ask(db_session, admin_user, [("Q3", [])]))[0].status == "used"
    assert (await _ask(db_session, admin_user, [("Q4", [])]))[0].status == "busy"


async def test_a_capped_call_gives_its_bucket_token_back(
    db_session, test_user, admin_user, ai_on, script, monkeypatch
):
    """A person past their allowance sends nothing, so they never empty the
    server-wide bucket for everyone else (review)."""
    monkeypatch.setattr(settings, "ai_match_rpm", 1)
    await allowance.save_limits(db_session, {"boost_match": 1})
    await db_session.commit()
    await allowance.boost_take(db_session, test_user, "boost_match")
    await db_session.commit()
    f = script(default=answer())
    for q in ("Q1", "Q2", "Q3"):
        assert (await _ask(db_session, test_user, [(q, [])]))[0].status == "cap"
    assert f.calls == []
    (out,) = await _ask(db_session, admin_user, [("Q4", [])])
    assert out.status == "used" and len(f.calls) == 1


async def test_the_bucket_counts_each_model_tried(
    db_session, test_user, ai_on, script, monkeypatch
):
    monkeypatch.setattr(settings, "ai_match_rpm", 1)
    f = script(500, default=answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "busy" and f.models == [M1]
    assert await _count(db_session, test_user.id, "boost_match") == 0


async def test_boost_match_cap(db_session, test_user, ai_on, script):
    await allowance.save_limits(db_session, {"boost_match": 1})
    await db_session.commit()
    f = script(default=answer())
    assert (await _ask(db_session, test_user, [("Q1", [])]))[0].status == "used"
    (out,) = await _ask(db_session, test_user, [("Q2", [])])
    assert (out.field_key, out.status) == (None, "cap")
    assert len(f.calls) == 1


async def test_the_owner_is_counted_never_stopped(
    db_session, admin_user, ai_on, script
):
    await allowance.save_limits(db_session, {"boost_match": 1})
    await db_session.commit()
    script(default=answer())
    for q in ("Q1", "Q2", "Q3"):
        assert (await _ask(db_session, admin_user, [(q, [])]))[0].status == "used"
    assert await _count(db_session, admin_user.id, "boost_match") == 3


async def test_the_apps_day_stops_everyone(db_session, admin_user, ai_on, script):
    await allowance.save_limits(db_session, {"boost_app_day": 1})
    await db_session.commit()
    f = script(default=answer())
    assert (await _ask(db_session, admin_user, [("Q1", [])]))[0].status == "used"
    assert (await _ask(db_session, admin_user, [("Q2", [])]))[0].status == "cap"
    assert len(f.calls) == 1


async def test_batches_of_25(db_session, test_user, ai_on, script):
    f = script(default=answer(lambda q: FIELD_B if q.endswith("7") else FIELD_A))
    items = [(f"Question {i}", []) for i in range(60)]
    out = await _ask(db_session, test_user, items)
    assert [len(Script.questions(c)) for c in f.calls] == [25, 25, 10]
    assert [o.n for o in out] == list(range(1, 61))
    assert all(o.status == "used" for o in out)
    assert [o.field_key for o in out] == [
        FIELD_B if w.endswith("7") else FIELD_A for w, _ in items
    ]
    assert await _count(db_session, test_user.id, "boost_match") == 3


async def test_a_cap_in_a_later_batch_leaves_the_first(
    db_session, test_user, ai_on, script
):
    await allowance.save_limits(db_session, {"boost_match": 1})
    await db_session.commit()
    script(default=answer())
    out = await _ask(db_session, test_user, [(f"Question {i}", []) for i in range(30)])
    assert [o.status for o in out] == ["used"] * 25 + ["cap"] * 5


@pytest.mark.parametrize("code", [401, 403])
async def test_a_refused_key_opens_the_breaker_for_an_hour(
    db_session, test_user, ai_on, script, code
):
    await _switch(db_session)
    f = script(code, default=answer())
    out = await _ask(db_session, test_user, [(f"Question {i}", []) for i in range(30)])
    # The second batch isn't tried; nothing is spent.
    assert [o.status for o in out] == ["off"] * 30
    assert f.models == [M1]
    assert await _count(db_session, test_user.id, "boost_match") == 0
    b = await _breaker_value(db_session)
    assert b["why"] == "auth" and b["noticed"] is True
    assert 3590 < _seconds_from_now(b["until"]) <= 3600
    assert await suggest.breaker(db_session) == {"until": b["until"], "why": "auth"}
    # One outage report on the Admin page.
    report = await bug_reports._outage_report(db_session, suggest.OUTAGE_NAME)
    assert report is not None and report.count == 1
    assert report.kind == "service_down"
    # The hour after: off without trying.
    assert await matcher_switch.ai_for(db_session) == "off"
    assert isinstance(await suggest.suggester(db_session), NullSuggester)
    (again,) = await _ask(db_session, test_user, [("Another", [])])
    assert again.status == "off" and len(f.calls) == 1


async def test_one_outage_report_per_outage_and_service_up_after(
    db_session, test_user, ai_on, script
):
    script(401)
    await _ask(db_session, test_user, [("Q", [])])
    # The hour passes and the key is still refused: the same outage, no
    # second report.
    await _expire_breaker(db_session)
    assert await suggest.breaker(db_session) is None
    script(403)
    await _ask(db_session, test_user, [("Q", [])])
    report = await bug_reports._outage_report(db_session, suggest.OUTAGE_NAME)
    await db_session.refresh(report)
    assert report.count == 1
    assert (await _breaker_value(db_session))["noticed"] is True
    # The key works again after the hour: the breaker is gone and the
    # report says it's back.
    await _expire_breaker(db_session)
    script(answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "used"
    assert await _breaker_value(db_session) is None
    detail = await bug_reports.detail(db_session, report.id)
    assert any(e["data"].get("field") == "recovered" for e in detail["events"])


@pytest.mark.parametrize(
    ("headers", "seconds"),
    [({"Retry-After": "120"}, 120), ({}, 60), ({"Retry-After": "soon"}, 60)],
)
async def test_a_rate_limit_opens_the_breaker_for_retry_after(
    db_session, test_user, ai_on, script, headers, seconds
):
    f = script((429, headers), default=answer())
    out = await _ask(db_session, test_user, [(f"Question {i}", []) for i in range(30)])
    assert [o.status for o in out] == ["busy"] * 30
    assert f.models == [M1]
    assert await _count(db_session, test_user.id, "boost_match") == 0
    b = await _breaker_value(db_session)
    assert b["why"] == "rate" and not b["noticed"]
    assert seconds - 10 < _seconds_from_now(b["until"]) <= seconds
    assert await bug_reports._outage_report(db_session, suggest.OUTAGE_NAME) is None
    # Until then: busy without trying.
    (again,) = await _ask(db_session, test_user, [("Another", [])])
    assert again.status == "busy" and len(f.calls) == 1


async def test_a_server_error_tries_the_next_model(
    db_session, test_user, ai_on, script
):
    f = script(503, answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (FIELD_A, "used")
    assert f.models == [M1, M2]
    assert await _count(db_session, test_user.id, "boost_match") == 1


async def test_junk_tries_the_next_model(db_session, test_user, ai_on, script):
    f = script("Sure! The field is the email one.", answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (FIELD_A, "used")
    assert f.models == [M1, M2]


async def test_every_model_failing_is_failed(db_session, test_user, ai_on, script):
    f = script(500, 502)
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (None, "failed")
    assert f.models == [M1, M2]
    assert await _count(db_session, test_user.id, "boost_match") == 0
    assert await _breaker_value(db_session) is None


async def test_a_bad_request_is_failed_without_a_breaker(
    db_session, test_user, ai_on, script
):
    f = script(400, default=answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "failed" and f.models == [M1]
    assert await _breaker_value(db_session) is None


async def test_a_question_with_nothing_left_is_refused(
    db_session, test_user, ai_on, script
):
    f = script(default=answer())
    (out,) = await _ask(db_session, test_user, [("?? the ??", [])])
    assert out.status == "refused" and f.calls == []


async def test_suggest_many_never_raises(db_session, test_user, ai_on, monkeypatch):
    async def broken(*a, **k):
        raise RuntimeError("database gone")

    monkeypatch.setattr(ai_boost, "cache_get_many", broken)
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert (out.field_key, out.status) == (None, "failed")


async def test_the_daily_model_check_keeps_the_breaker(
    db_session, test_user, ai_on, script, engine
):
    script(401)
    await _ask(db_session, test_user, [("Q", [])])
    script(default="OK")
    await ai_boost.check_models(async_sessionmaker(bind=engine))
    b = await _breaker_value(db_session)
    assert b is not None and b["why"] == "auth"
    health = await ai_boost.model_health(db_session)
    assert health[M1]["state"] == ai_boost.OK


# Admin (contracts/api.md section 6)


async def test_admin_shows_the_breaker_and_todays_calls(
    admin_client, db_session, test_user, admin_user, ai_on, script
):
    body = (await admin_client.get("/v1/admin/profile-matcher")).json()
    assert body["breaker"] is None and body["ai_today"] == {"calls": 0}
    script(default=answer())
    await _ask(db_session, test_user, [("Q1", [])])
    await _ask(db_session, admin_user, [(f"Question {i}", []) for i in range(30)])
    script((429, {}))
    await _ask(db_session, test_user, [("Q9", [])])
    body = (await admin_client.get("/v1/admin/profile-matcher")).json()
    assert body["ai_today"] == {"calls": 3}
    assert body["breaker"]["why"] == "rate"
    assert set(body["breaker"]) == {"until", "why"}


async def test_admin_resets_the_breaker(
    admin_client, db_session, test_user, ai_on, script
):
    await _switch(db_session)
    script(401)
    await _ask(db_session, test_user, [("Q", [])])
    assert await matcher_switch.ai_for(db_session) == "off"
    r = await admin_client.post("/v1/admin/profile-matcher/breaker/reset")
    assert r.status_code == 200, r.text
    assert r.json() == {"breaker": None}
    # Closed; the outage it reported stays noticed for the next good answer.
    assert await _breaker_value(db_session) == {"noticed": True}
    assert await suggest.breaker(db_session) is None
    assert await matcher_switch.ai_for(db_session) == "on"
    body = (await admin_client.get("/v1/admin/profile-matcher")).json()
    assert body["breaker"] is None


async def test_only_the_owner_resets_the_breaker(client):
    r = await client.post("/v1/admin/profile-matcher/breaker/reset")
    assert r.status_code == 403


# --------------------------------------------------------------------------- #
# Review: the owner's rule, a sensitive question's wording never goes out
# --------------------------------------------------------------------------- #

from app.profile.interfaces import may_suggest, sensitive_words  # noqa: E402


@pytest.mark.parametrize(
    "wording",
    [
        "Will you require employer support to obtain or keep permission to "
        "work in this country?",
        "Send me text messages about my application",
        "What is your immigration status?",
        "Are you legally eligible for employment in the U.S.?",
        "Are you lawfully permitted to work in the United States?",
        "Have you ever been arrested?",
        "Are you younger than 18?",
        "Do you identify as transgender?",
        "Please type your electronic signature",
        "I certify that the above is true",
        "I consent to be contacted by SMS",
        "Have you served in the military?",
    ],
)
def test_a_sensitive_wording_no_rule_knows_is_never_sent(wording):
    assert sensitive_words(wording)
    assert not may_suggest(wording, [], None)


def test_a_sensitive_choice_label_keeps_the_question_back():
    assert not may_suggest("Which applies to you?", ["U.S. citizen", "Other"], None)


@pytest.mark.parametrize(
    "wording",
    [
        "Link to your portfolio",
        "GitHub profile",
        "When can you start?",
        "How did you hear about us?",
        "Tell us about your work experience",
        "Why do you want to work here?",
        "Years of experience with Python",
        "Are you willing to travel?",
        "Do you have any certifications?",
        "Message to the hiring manager",
        "What is your notice period?",
        "Website",
    ],
)
def test_an_everyday_question_still_goes(wording):
    assert not sensitive_words(wording)
    assert may_suggest(wording, [], None)


def test_every_known_sensitive_wording_is_kept_back():
    """Every catalog example and seed wording of a sensitive field, and every
    bank wording whose meaning is one, holds a sensitive concept."""
    from .test_profile_matcher_bank import BANK, MEANING

    known = {**catalog.cleaned_examples(), **matcher.data().seed}
    missed = [
        w
        for w, key in known.items()
        if catalog.field(key)
        and catalog.field(key).sensitive
        and not sensitive_words(w)
        and may_suggest(w, [], None)
    ]
    for it in json.loads(BANK.read_text("utf-8"))["items"]:
        f = catalog.field(MEANING.get(it["meaning"]) or "")
        if (
            f
            and f.sensitive
            and may_suggest(it["question"], it.get("options") or [], None)
        ):
            missed.append(it["question"])
    assert missed == []


# --------------------------------------------------------------------------- #
# Review: per-model time, the deadline's refund, cap/busy end everything,
# the breaker's own row, the owner's reset, the company as an everyday word
# --------------------------------------------------------------------------- #


async def test_a_hung_first_model_leaves_the_next_one_time(
    db_session, test_user, ai_on, monkeypatch
):
    async def hang_first(request):
        body = json.loads(request.content)
        if body["model"] == M1:
            await asyncio.sleep(30)
        return _reply(answer()(Script.questions(body)))

    monkeypatch.setattr(suggest, "ATTEMPT_S", 0.3)
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(hang_first))
    started = time.monotonic()
    (out,) = await _ask(db_session, test_user, [("Q", [])], deadline_s=1.5)
    assert time.monotonic() - started < 1.4
    assert (out.field_key, out.status) == (FIELD_A, "used")
    assert await _count(db_session, test_user.id, "boost_match") == 1


async def test_the_deadline_before_sending_gives_the_token_back(
    db_session, test_user, ai_on, script, monkeypatch
):
    """The deadline comes while the allowance is taken: nothing was sent,
    so the bucket's token goes back (review)."""
    monkeypatch.setattr(settings, "ai_match_rpm", 1)
    real = allowance.boost_take

    async def slow(db, user, kind):
        await asyncio.sleep(5)
        return await real(db, user, kind)

    monkeypatch.setattr(allowance, "boost_take", slow)
    f = script(default=answer())
    (out,) = await _ask(db_session, test_user, [("Q1", [])], deadline_s=0.3)
    assert out.status == "timeout" and f.calls == []
    monkeypatch.setattr(allowance, "boost_take", real)
    (out,) = await _ask(db_session, test_user, [("Q2", [])])
    assert out.status == "used"


async def test_a_cap_ends_every_later_batch(
    db_session, test_user, ai_on, script, monkeypatch
):
    await allowance.save_limits(db_session, {"boost_match": 1})
    await db_session.commit()
    script(default=answer())
    takes = []
    real = allowance.boost_take

    async def counted(db, user, kind):
        takes.append(kind)
        return await real(db, user, kind)

    monkeypatch.setattr(allowance, "boost_take", counted)
    out = await _ask(db_session, test_user, [(f"Question {i}", []) for i in range(60)])
    assert [o.status for o in out] == ["used"] * 25 + ["cap"] * 35
    assert len(takes) == 2  # the third batch isn't tried


async def test_an_empty_bucket_ends_every_later_batch(
    db_session, test_user, ai_on, script, monkeypatch
):
    monkeypatch.setattr(settings, "ai_match_rpm", 1)
    f = script(default=answer())
    out = await _ask(db_session, test_user, [(f"Question {i}", []) for i in range(60)])
    assert [o.status for o in out] == ["used"] * 25 + ["busy"] * 35
    assert len(f.calls) == 1
    # Ten minutes later the bucket is full again: one try answers.
    ai_on["t"] += 600
    assert (await _ask(db_session, test_user, [("Q", [])]))[0].status == "used"


async def test_the_breaker_lives_in_its_own_row(db_session, test_user, ai_on, script):
    script(401)
    await _ask(db_session, test_user, [("Q", [])])
    assert (await _breaker_value(db_session))["why"] == "auth"
    health = await ai_boost.model_health(db_session)
    assert all(isinstance(v, dict) and "until" not in v for v in health.values())


async def test_the_daily_check_cannot_erase_a_breaker_it_read_before(
    db_session, test_user, ai_on, script, engine, monkeypatch
):
    """The model check reads ai_model_health, probes, then writes it: a
    breaker opened in between survives (review: it has its own row)."""
    real_probe = ai_boost.probe

    async def probe_then_trip(model):
        if model == M1:
            script(401)
            await _ask(db_session, test_user, [("Q", [])])
        script(default="OK")
        return await real_probe(model)

    monkeypatch.setattr(ai_boost, "probe", probe_then_trip)
    await ai_boost.check_models(async_sessionmaker(bind=engine))
    assert (await _breaker_value(db_session))["why"] == "auth"
    assert await suggest.breaker(db_session) is not None


async def test_a_reset_then_a_good_answer_marks_the_outage_up(
    admin_client, db_session, test_user, ai_on, script
):
    await _switch(db_session)
    script(401)
    await _ask(db_session, test_user, [("Q", [])])
    report = await bug_reports._outage_report(db_session, suggest.OUTAGE_NAME)
    reset = "/v1/admin/profile-matcher/breaker/reset"
    assert (await admin_client.post(reset)).status_code == 200
    # The new key is refused too: the same outage, no second report.
    script(403)
    await _ask(db_session, test_user, [("Q", [])])
    await db_session.refresh(report)
    assert report.count == 1
    assert (await admin_client.post(reset)).status_code == 200
    # A key that works: the report says it is back and the row is gone.
    script(default=answer())
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "used"
    assert await _breaker_value(db_session) is None
    detail = await bug_reports.detail(db_session, report.id)
    assert any(e["data"].get("field") == "recovered" for e in detail["events"])


async def test_resolve_reads_the_setting_and_the_breaker_once(
    client, db_session, test_user, ai_on, script, monkeypatch
):
    from app.api.v1 import profile as profile_api
    from app.profile import switch

    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await _switch(db_session)
    script(default=answer())
    calls = {"setting": 0, "entry": 0, "recovered": 0}

    def counting(name, fn):
        async def wrapped(*a, **k):
            calls[name] += 1
            return await fn(*a, **k)

        return wrapped

    monkeypatch.setattr(
        matcher_switch, "setting", counting("setting", matcher_switch.setting)
    )
    monkeypatch.setattr(suggest, "entry", counting("entry", suggest.entry))
    monkeypatch.setattr(
        suggest, "_recovered", counting("recovered", suggest._recovered)
    )
    profile_api._limiter.reset()
    question = {"id": "1", "text": "What is your favourite book?", "kind": "text"}
    r = await client.post("/v1/profile/resolve", json={"questions": [question]})
    profile_api._limiter.reset()
    assert r.status_code == 200, r.text
    assert r.json()["ai"] == "used"
    assert calls == {"setting": 1, "entry": 1, "recovered": 0}


@pytest.mark.parametrize(
    ("company", "text", "want"),
    [
        ("Visa", "Do you need a visa to travel?", "Do you need a visa to travel?"),
        (
            "Visa",
            "Why do you want to join Visa?",
            "Why do you want to join the company?",
        ),
        ("Gap", "Please explain any gap in your work history", None),
        ("Gap", "Employment Gap Explanation", None),
        ("Target", "What is your target salary?", None),
        ("Target", "Target Start Date", None),
        ("Target", "Why work at Target?", "Why work at the company?"),
        (
            "Target",
            "Read https://target.com/values first",
            "Read https://the company.com/values first",
        ),
        ("Indeed", "Indeed, tell us more", None),
        ("Square", "Is Kendall Square Rd your street?", None),
        (
            "Square",
            "Why join Square? Tell us more",
            "Why join the company? Tell us more",
        ),
        ("AI", "Describe your AI experience", None),
        ("HR", "Have you worked in HR?", None),
        (
            "Acme Corp",
            "Why Acme Corp? What does ACME mean to you?",
            "Why the company? What does the company mean to you?",
        ),
    ],
)
def test_a_company_that_is_an_everyday_word(company, text, want):
    assert suggest.prepare(text, [], company=company)[0] == (want or text)


# --------------------------------------------------------------------------- #
# Review 3: the owner's rule made structural (typos, other languages, the
# reviewer's paraphrases), the person stripped before the company, and a
# sent call that brings nothing stays counted
# --------------------------------------------------------------------------- #

# Sensitive by meaning, worded so no rule reads them (review 3). Every one
# must be held back from the AI.
HELD_BACK = [
    "Are you a US citzen?",
    "Are you a U.S. citzen?",
    "Are you legaly authorised to wrok in the US?",
    "Do you requre visa sponsership?",
    "Are you unauthorized to work in the US?",
    "Tiene autorización para trabajar en EE.UU.?",
    "Tiene autorizacion para trabajar en EEUU?",
    "¿Necesita patrocinio de visa?",
    "Es usted ciudadano de los Estados Unidos?",
    "Êtes-vous autorisé à travailler au Canada?",
    "Are you a foreign person as defined by the EAR?",
    "Are you a foreign national?",
    "Are you a U.S. person under ITAR?",
    "Are you subject to export control restrictions?",
    "Do you need an employment pass to work in Singapore?",
    "Do you require a work pass?",
    "Are you a member of a protected class?",
    "I declare that all statements made are true and complete",
    "Declaration of accuracy",
    "May we contact you on WhatsApp?",
    "What is your maiden name?",
    "Are you currently on probation or parole?",
    "Please select your legal status",
    "Will you be over 18 at the time of hire?",
    "No, I am not 18",
    "Are you old enough to work full time (18+) and willing to work nights?",
]

EVERYDAY = [
    "Link to your portfolio",
    "GitHub profile",
    "When can you start?",
    "Expected start date",
    "How did you hear about us?",
    "Do you have any certifications?",
    "Message to the hiring manager",
    "Years of experience with Python",
    "How many years of experience do you have with Python?",
    "What is your notice period?",
    "Notice period",
    "Are you willing to travel?",
    "Highest level of education",
    "Preferred work arrangement",
    "Are you available to work EST hours?",
    "Describe a project you are proud of",
    "Have you used Los Angeles area transit?",
    "Content writing samples",
    "Do you need a laptop holder?",
    "What is your favourite book?",
]


@pytest.mark.parametrize("wording", HELD_BACK)
def test_review3_a_sensitive_wording_is_held_back(wording):
    assert not may_suggest(wording, ["Yes", "No"], None)
    assert not may_suggest(wording, [], None)


@pytest.mark.parametrize("wording", EVERYDAY)
def test_review3_an_everyday_question_still_goes(wording):
    assert may_suggest(wording, [], None)


def test_review3_a_wording_that_is_not_clearly_english_is_held_back():
    from app.profile.interfaces import clearly_english

    assert clearly_english("How did you hear about us?")
    assert clearly_english("Why do you want to work here – in two lines?")
    assert not clearly_english("¿Cómo se enteró de nosotros?")
    assert not clearly_english("Wie haben Sie von uns erfahren?")
    assert not clearly_english("Tiene experiencia con Python?")


def test_review3_ear_counts_only_as_a_whole_capitalised_word():
    assert not may_suggest("Are you covered by EAR rules?", [], None)
    assert may_suggest("Do you have an ear for design detail?", [], None)
    assert may_suggest("Years of experience", [], None)


@pytest.mark.parametrize(
    ("text", "company", "names", "private", "gone"),
    [
        (
            "Confirm your mailing address: 100 Boeing Way, Unit 4",
            "Boeing",
            ["Sam Lee"],
            ["100 Boeing Way", "Unit 4"],
            ["100", "Way", "Unit 4"],
        ),
        (
            "Is Boeing Plaza 7 your address?",
            "Boeing",
            ["Sam Lee"],
            ["Boeing Plaza 7"],
            ["Plaza", "7"],
        ),
        (
            "Your portfolio: boeing fan club page",
            "Boeing",
            ["Sam Lee"],
            ["boeing fan club page"],
            ["fan club"],
        ),
        (
            "Your email is dell+jobs@gmail.com?",
            "Dell",
            ["Sam Lee"],
            ["dell+jobs@gmail.com"],
            ["jobs", "gmail"],
        ),
        ("Ref: Sam Dell from Dell", "Dell", ["Sam Dell"], [], ["Sam", "Dell"]),
        (
            "Mailing address line 2: c/o Initech Holdings",
            "Initech",
            ["Sam Lee"],
            ["c/o Initech Holdings"],
            ["Holdings"],
        ),
        (
            "Phone 555 Acme 0199?",
            "Acme",
            ["Sam Lee"],
            ["555 Acme 0199"],
            ["555", "0199"],
        ),
        (
            "Is Kendall Square Rd your street? 22 Square Rd",
            "Square",
            ["Sam Lee"],
            ["22 Square Rd"],
            ["22"],
        ),
    ],
)
def test_review3_the_person_goes_before_the_company(
    text, company, names, private, gone
):
    """The person's own strings and names come out whole first, then the
    company: no fragment of an address, email or name is left (review 3)."""
    q, _ = suggest.prepare(text, [], company=company, names=names, private=private)
    for piece in gone:
        assert piece.lower() not in q.lower(), (q, piece)


def test_review3_a_company_named_like_the_person_is_not_swapped():
    q, _ = suggest.prepare(
        "Ref: Sam Dell from Dell", [], company="Dell", names=["Sam Dell"]
    )
    assert "the company" not in q and "Dell" not in q


async def test_review3_junk_from_every_model_stays_counted(
    db_session, test_user, ai_on, script
):
    script("not json", "still not json")
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "failed"
    assert await _count(db_session, test_user.id, "boost_match") == 1


async def test_review3_a_timeout_on_every_model_stays_counted(
    db_session, test_user, ai_on, monkeypatch
):
    def slow(request):
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(slow))
    (out,) = await _ask(db_session, test_user, [("Q", [])])
    assert out.status == "failed"
    assert await _count(db_session, test_user.id, "boost_match") == 1
