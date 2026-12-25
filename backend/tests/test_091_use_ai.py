"""Spec 091 US5 (T601, T602): Use AI always ends, and fast.

A fake NVIDIA (httpx.MockTransport) answers; no test reaches the network.
Made-up wordings only.
"""

from __future__ import annotations

import json

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import Settings, settings
from app.services import ai_answer, ai_boost
from app.services import essay_draft as ed


@pytest.fixture
def two_models(engine, monkeypatch):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/one,vendor/two")
    monkeypatch.setattr(settings, "nvidia_model", "")
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(ai_boost, "_SLOW", {})
    monkeypatch.setattr(ai_boost, "_LAST_OK", [None])


def _ok(text="Hello"):
    msg = {"role": "assistant", "content": json.dumps({"text": text})}
    return httpx.Response(
        200, json={"choices": [{"message": msg, "finish_reason": "stop"}]}
    )


# ── T601 (FR-501): thinking off for the helpers a person waits on ─────────
@pytest.mark.asyncio
@pytest.mark.parametrize("helper", ["ai_answer", "essay", "history_help"])
async def test_waited_on_helpers_ask_without_thinking(
    db_session, two_models, monkeypatch, helper
):
    bodies: list[dict] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return _ok()

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    answer, model, _late = await ai_boost._ask_models(
        db_session,
        helper,
        [{"role": "user", "content": "q"}],
        ai_answer.AnswerReply,
        200,
    )
    assert answer is not None and model == "vendor/one"
    assert bodies[0]["chat_template_kwargs"] == {"enable_thinking": False}


@pytest.mark.asyncio
async def test_other_helpers_are_sent_as_before(db_session, two_models, monkeypatch):
    bodies: list[dict] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return _ok()

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    other = next(h for h in ai_boost.HELPERS if h not in ai_boost.NO_THINKING)
    await ai_boost._ask_models(
        db_session,
        other,
        [{"role": "user", "content": "q"}],
        ai_answer.AnswerReply,
        200,
    )
    assert "chat_template_kwargs" not in bodies[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("refusal", [400, 422])
async def test_a_model_that_refuses_the_field_is_asked_without_it(
    two_models, monkeypatch, refusal
):
    bodies: list[dict] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        bodies.append(body)
        if "chat_template_kwargs" in body:
            return httpx.Response(refusal, json={"detail": "unknown field"})
        return _ok()

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    text = await ai_boost.post_chat(
        "vendor/one", [{"role": "user", "content": "q"}], 100, thinking=False
    )
    assert json.loads(text) == {"text": "Hello"}
    assert len(bodies) == 2 and "chat_template_kwargs" not in bodies[1]


def test_default_models_drop_the_one_that_never_answers():
    raw = Settings.model_fields["nvidia_models_raw"].default
    models = [m.strip() for m in raw.split(",")]
    assert models == [
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
        "qwen/qwen4-35b-a3b",
    ]


@pytest.mark.asyncio
async def test_when_all_are_slow_the_last_that_answered_goes_first(
    db_session, two_models
):
    ai_boost.mark_slow("vendor/one")
    ai_boost.mark_slow("vendor/two")
    assert await ai_boost.models_to_try(db_session) == ["vendor/one", "vendor/two"]
    ai_boost._LAST_OK[0] = "vendor/two"
    assert await ai_boost.models_to_try(db_session) == ["vendor/two", "vendor/one"]


@pytest.mark.asyncio
async def test_a_good_answer_is_remembered_as_the_last_ok(
    db_session, two_models, monkeypatch
):
    async def handler(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["model"] == "vendor/one":
            return httpx.Response(503)
        return _ok()

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    await ai_boost._ask_models(
        db_session,
        "ai_answer",
        [{"role": "user", "content": "q"}],
        ai_answer.AnswerReply,
        200,
    )
    assert ai_boost._LAST_OK[0] == "vendor/two"


# ── T602 (FR-502): the deadline chain ────────────────────────────────────
def test_deadline_chain():
    assert (ai_answer.MODEL_TIMEOUT_S, ai_answer.DEADLINE_S) == (8.0, 15.0)
    assert (ed.MODEL_TIMEOUT_S, ed.DEADLINE_S) == (15.0, 20.0)
    # The app gives up before Job Catcher does (25 s), which gives up before
    # the panel does (30 s): every layer has something to show.
    assert ai_answer.DEADLINE_S < 25 and ed.DEADLINE_S < 25


@pytest.mark.asyncio
async def test_essay_tries_share_one_budget(monkeypatch):
    """The second try gets what the first left, never a fresh deadline."""
    seen: list[float] = []
    clock = [100.0]
    monkeypatch.setattr(ed.time, "monotonic", lambda: clock[0])

    class Reply:
        def __init__(self, draft):
            self.draft = draft

    replies = [Reply("I worked at Acme Corp."), Reply("I built React services.")]

    async def ask(msgs, deadline_s):
        seen.append(deadline_s)
        clock[0] += 6.0
        return replies.pop(0), "ok"

    msgs = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]
    allow = ["I built React services for a made-up shop."]
    out = await ed.write(ask, msgs, allow, company="Northwind")
    assert out.status == ed.OK
    assert seen == [ed.DEADLINE_S, ed.DEADLINE_S - 6.0]


@pytest.mark.asyncio
async def test_essay_gives_up_when_the_budget_is_spent(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(ed.time, "monotonic", lambda: clock[0])
    calls = []

    class Reply:
        draft = "I worked at Acme Corp."

    async def ask(msgs, deadline_s):
        calls.append(deadline_s)
        clock[0] += ed.DEADLINE_S - 1.0
        return Reply(), "ok"

    msgs = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]
    out = await ed.write(ask, msgs, ["nothing about that employer"], company="N")
    assert (out.status, out.why) == (ed.AI_FAILED, "timeout")
    assert len(calls) == 1
