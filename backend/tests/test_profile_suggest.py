"""The AI fallback (spec 084, research D30 to D32): the plumbing it rides on
(T016: ``ai_boost`` helper ``match`` and ``post_chat``, ``AI_MATCH_RPM``,
the ``boost_match`` allowance) and what it sends (T017).

Every test talks to a fake HTTP transport (``ai_boost._transport``):
nothing ever reaches NVIDIA. Invented accounts only.
"""

import json

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.config import Settings, settings
from app.models.usage import UsageCounter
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
