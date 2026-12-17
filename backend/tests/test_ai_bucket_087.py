"""One shared AI rate bucket (spec 087 FR-19, D9, T106).

Every AI helper takes a token before a request: map first, then the
answer-once checker, then everything else (the matcher's fallback and the
other Smart boost helpers). Never 40 a minute. A refused key (403) or a rate
limit (429) opens one breaker for all of them.
"""

import httpx
import pytest
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.profile import suggest
from app.services import ai_boost, ai_bucket


class Reply(BaseModel):
    ok: bool = True


def test_never_forty_a_minute(monkeypatch):
    monkeypatch.setattr(settings, "ai_match_rpm", 500)
    ai_bucket.reset()
    t = 1000.0
    taken = sum(ai_bucket.take("map", now=t) for _ in range(100))
    assert taken < 40


def test_priority_map_then_checker_then_suggest(monkeypatch):
    monkeypatch.setattr(settings, "ai_match_rpm", 30)
    ai_bucket.reset()
    t = 1000.0
    got = {"suggest": 0, "checker": 0, "map": 0}
    for p in ("suggest", "checker", "map"):
        while ai_bucket.take(p, now=t):
            got[p] += 1
    # suggest leaves 6 of 30, the checker 3, map takes the last.
    assert got == {"suggest": 24, "checker": 3, "map": 3}
    # A minute later the bucket is full again.
    assert ai_bucket.take("suggest", now=t + 60)


def test_a_small_rate_holds_nothing_back(monkeypatch):
    monkeypatch.setattr(settings, "ai_match_rpm", 2)
    ai_bucket.reset()
    assert ai_bucket.take("suggest", now=1.0) and ai_bucket.take("suggest", now=1.0)
    assert not ai_bucket.take("map", now=1.0)


@pytest.mark.parametrize("status,hold", [(403, 3600), (401, 3600), (429, 60)])
def test_the_breaker_opens_on_a_refused_key_or_a_rate_limit(status, hold):
    ai_bucket.reset()
    assert ai_bucket.bucket.trip(status, now=100.0)
    for p in ai_bucket.PRIORITIES:
        assert not ai_bucket.bucket.take(p, now=100.0 + hold - 1)
    assert ai_bucket.bucket.take("suggest", now=100.0 + hold + 1)


def test_a_429_keeps_its_retry_after():
    ai_bucket.reset()
    ai_bucket.bucket.trip(429, "120", now=0.0)
    assert ai_bucket.bucket.open(now=119.0) == "rate"
    assert ai_bucket.bucket.open(now=121.0) is None


def test_a_server_error_opens_nothing():
    ai_bucket.reset()
    assert not ai_bucket.bucket.trip(500, now=0.0)
    assert ai_bucket.bucket.open(now=1.0) is None


def test_helpers_take_their_priority():
    assert ai_bucket.priority_of("fill_map") == "map"
    assert ai_bucket.priority_of("answer_once") == "checker"
    for helper in ("match", "essay", "titles", "letter", "fill", "answer"):
        assert ai_bucket.priority_of(helper) == "suggest"


def test_the_matchers_fallback_shares_the_bucket(monkeypatch):
    monkeypatch.setattr(settings, "ai_match_rpm", 2)
    ai_bucket.reset()
    assert ai_bucket.take("checker") and ai_bucket.take("checker")
    assert not suggest._bucket.take()


@pytest.fixture
def boosted(engine, monkeypatch, test_user):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    test_user.smart_boost = True
    return test_user


def _reply(request):
    msg = {"role": "assistant", "content": '{"ok": true}'}
    return httpx.Response(200, json={"choices": [{"message": msg}]})


async def test_smart_boost_takes_a_token_and_stops_when_none_is_left(
    boosted, db_session, monkeypatch
):
    await db_session.commit()
    calls = []

    def handler(request):
        calls.append(1)
        return _reply(request)

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    monkeypatch.setattr(settings, "ai_match_rpm", 1)
    ai_bucket.reset()
    status: dict = {}
    msgs = [{"role": "user", "content": "one"}]
    assert await ai_boost.ask(boosted, "titles", msgs, Reply, status=status)
    msgs = [{"role": "user", "content": "two"}]
    assert await ai_boost.ask(boosted, "titles", msgs, Reply, status=status) is None
    assert status["why"] == "busy" and len(calls) == 1


@pytest.mark.parametrize("status_code", [403, 429])
async def test_a_refusal_from_one_helper_stops_the_others(
    boosted, db_session, monkeypatch, status_code
):
    await db_session.commit()
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(status_code, json={})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    msgs = [{"role": "user", "content": "x"}]
    assert await ai_boost.ask(boosted, "essay", msgs, Reply) is None
    assert ai_bucket.is_open()
    status: dict = {}
    msgs = [{"role": "user", "content": "y"}]
    assert (
        await ai_boost.ask(boosted, "answer_once", msgs, Reply, status=status) is None
    )
    assert status["why"] == "busy" and len(calls) == 1
