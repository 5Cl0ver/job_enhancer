"""The AI fallback (spec 084, research D30 to D32): the plumbing it rides on
(T016: ``ai_boost`` helper ``match`` and ``post_chat``, ``AI_MATCH_RPM``,
the ``boost_match`` allowance) and what it sends (T017).

Every test talks to a fake HTTP transport (``ai_boost._transport``):
nothing ever reaches NVIDIA. Invented accounts only.
"""

import hashlib
import json

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.config import Settings, settings
from app.models.usage import UsageCounter
from app.profile import catalog, suggest
from app.profile.clean import clean_question
from app.services import ai_boost, allowance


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
    assert "boost_match" in allowance.BOOST_KINDS
    assert "boost_match" in allowance.DAILY_KINDS
    assert allowance.DEFAULTS["boost_match"] == 40


def test_boost_match_is_not_a_smart_boost_switch_helper():
    """Nothing about the person is sent, so the person's Smart boost switch
    does not gate it (D30): Me → My AI keeps its seven helpers."""
    assert "boost_match" not in allowance.SMART_BOOST_KINDS
    assert set(allowance.SMART_BOOST_KINDS) == set(allowance.BOOST_KINDS) - {
        "boost_match"
    }


def test_boost_match_has_a_plain_name():
    over = allowance.AllowanceExceeded("boost_match", 40)
    assert "Matching help for new questions" in over.message


async def test_post_chat_is_the_public_post(fake):
    assert ai_boost._post is ai_boost.post_chat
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
    allowed = suggest.allowed_fields()
    want = [
        f.id
        for f in catalog.CATALOG.fields
        if not f.sensitive and (f.store or f.derive)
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
    (item,) = _items(suggest.build_messages([("Pick one", long)]))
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


def test_the_company_goes_first_then_strip_pii():
    """A company that holds the user's own name is still "the company", not
    "[name] Consulting": the replacement runs before ``strip_pii``."""
    q, _ = suggest.prepare(
        "Why Jo Ng Consulting? Email jo.ng@example.com if unsure, Jo.",
        [],
        company="Jo Ng Consulting",
        names=["Jo Ng"],
        private=["jo.ng@example.com"],
    )
    assert q.startswith("Why the company?")
    assert "jo.ng@example.com" not in q and "Jo" not in q
    assert "[name]" in q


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
