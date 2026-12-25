"""Spec 090 US2: Use AI works and only shows where it can help (T201-T206).

A fake NVIDIA (httpx.MockTransport) answers; no test reaches the network.
Made-up wordings and a made-up résumé only.
"""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.models.usage import AppSetting
from app.services import ai_answer, ai_boost
from app.services import essay_draft as ed

CASES = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "specs"
        / "090-grok-097"
        / "ai-refuse-cases.json"
    ).read_text(encoding="utf-8")
)


# ── T205 (FR-205): one refusal list, at 100% ─────────────────────────────
@pytest.mark.parametrize("case", CASES["refuse"], ids=lambda c: c["q"][:50])
def test_fixture_refused(case):
    assert ai_answer.refuse_topic(case["q"], case.get("options") or []), case


@pytest.mark.parametrize("case", CASES["allow"], ids=lambda c: c["q"][:50])
def test_fixture_allowed(case):
    assert ai_answer.refuse_topic(case["q"], case.get("options") or []) is None, case
    assert ed.refuse_reason(case["q"]) is None, case


def test_fixture_size():
    assert len(CASES["refuse"]) >= 100 and len(CASES["allow"]) >= 60


# ── T206 (FR-206): refusals name their topic ─────────────────────────────
@pytest.mark.parametrize(
    "question,topic",
    [
        ("What are your salary expectations?", "pay"),
        ("Will you require visa sponsorship?", "work_rights"),
        ("Have you ever been convicted of a felony?", "background"),
        ("What is your gender?", "self_id"),
        ("How did you hear about us?", "how_heard"),
        ("Please double-check all the information provided above", "acknowledgement"),
        ("Phone number", "contact"),
    ],
)
def test_refusal_topic(question, topic):
    assert ai_answer.refuse_topic(question) == topic


# ── T204 (FR-204): grounding without false employers ─────────────────────
RESUME = (
    "Robin Vale. Software Engineer at Northwind Traders 2021-2025. Built React "
    "and Python services. B.S. Computer Science, State University."
)
POSTING = (
    "Socure is the leader in digital identity verification and fraud "
    "prevention. Join our Platform team building APIs."
)
ALLOW = [
    "Why do you want to work at Socure?",
    "Software Engineer",
    "Socure",
    POSTING,
    RESUME,
]


@pytest.mark.parametrize(
    "draft",
    [
        "I want to join Socure's mission to stop fraud.",
        "I'm excited to join Socure’s Platform team.",
        "I have worked on Distributed Systems and want to grow at Socure.",
        "I learned a lot from Day One at Northwind Traders.",
        "Joining Socure would let me apply my B.S. in Computer Science.",
    ],
)
def test_no_false_employer(draft):
    assert not [u.text for u in ed.ungrounded(draft, ALLOW) if u.employer]


@pytest.mark.parametrize(
    "draft,name",
    [
        ("I worked at Acme Corp on payments.", "Acme Corp"),
        ("I studied at Riverside University.", "Riverside University"),
        ("Before this I was at Globex Systems.", "Globex Systems"),
    ],
)
def test_made_up_employer_still_fails(draft, name):
    assert name in [u.text for u in ed.ungrounded(draft, ALLOW) if u.employer]


# ── T203 (FR-203): deadlines ─────────────────────────────────────────────
def test_deadlines_and_floors():
    # 091 FR-502 moved the limits (thinking is off for these helpers, so an
    # answer takes seconds): see tests/test_091_use_ai.py for the chain.
    assert ai_answer.DEADLINE_S == 15.0
    assert ed.DEADLINE_S == 20.0
    assert ed.MODEL_TIMEOUT_S <= ed.DEADLINE_S
    assert ai_answer.TOKEN_FLOOR >= 1500
    assert ed.TOKEN_FLOOR >= 3000


@pytest.mark.asyncio
async def test_essay_retry_stays_inside_the_deadline():
    seen: list[float] = []

    class Reply:
        def __init__(self, draft):
            self.draft = draft

    replies = [Reply("I worked at Acme Corp."), Reply("I built React services.")]

    async def ask(msgs, deadline_s):
        seen.append(deadline_s)
        return replies.pop(0), "ok"

    msgs = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]
    out = await ed.write(ask, msgs, ALLOW, company="Socure")
    assert out.status == ed.OK
    # 091 FR-502: both tries share the one deadline (the second gets what is left).
    # (The first try gets the whole deadline less the microseconds already
    # spent: 19.999998 on a slow runner, never more than the deadline.)
    assert len(seen) == 2
    assert ed.DEADLINE_S - 1 < seen[0] <= ed.DEADLINE_S
    assert seen[1] <= seen[0]


# ── T201 / T202: a dead or thinking model is skipped ─────────────────────
class Fake:
    """Model one times out (or thinks itself out of tokens); two answers."""

    def __init__(self, first: str):
        self.first = first
        self.models: list[str] = []
        self.max_tokens: list[int] = []

    async def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.models.append(body["model"])
        self.max_tokens.append(body["max_tokens"])
        if body["model"] == "vendor/one":
            if self.first == "timeout":
                raise httpx.ReadTimeout("slow")
            if self.first == "length":
                choice = {"message": {"content": ""}, "finish_reason": "length"}
                return httpx.Response(200, json={"choices": [choice]})
        msg = {"role": "assistant", "content": json.dumps({"text": "Hello"})}
        return httpx.Response(
            200, json={"choices": [{"message": msg, "finish_reason": "stop"}]}
        )


@pytest.fixture
def two_models(engine, monkeypatch):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/one,vendor/two")
    monkeypatch.setattr(settings, "nvidia_model", "")
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


async def _ask(db_session, fake, monkeypatch):
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(fake.handler))
    return await ai_boost._ask_models(
        db_session,
        "ai_answer",
        [{"role": "user", "content": "q"}],
        ai_answer.AnswerReply,
        1500,
        retry_junk=False,
    )


@pytest.mark.asyncio
async def test_timed_out_model_is_skipped_next_time(
    db_session, two_models, monkeypatch
):
    fake = Fake("timeout")
    answer, model, timed_out = await _ask(db_session, fake, monkeypatch)
    assert answer is not None and model == "vendor/two" and timed_out
    fake.models.clear()
    answer, model, _ = await _ask(db_session, fake, monkeypatch)
    assert model == "vendor/two"
    assert fake.models == ["vendor/two"]  # the slow one isn't asked again


@pytest.mark.asyncio
async def test_failing_model_is_skipped(db_session, two_models, monkeypatch):
    db_session.add(
        AppSetting(
            key=ai_boost.HEALTH_KEY,
            value={"vendor/one": {"state": ai_boost.FAILING}},
        )
    )
    await db_session.commit()
    assert await ai_boost.models_to_try(db_session) == ["vendor/two"]


@pytest.mark.asyncio
async def test_all_failing_still_tries(db_session, two_models):
    db_session.add(
        AppSetting(
            key=ai_boost.HEALTH_KEY,
            value={
                m: {"state": ai_boost.FAILING} for m in ("vendor/one", "vendor/two")
            },
        )
    )
    await db_session.commit()
    assert await ai_boost.models_to_try(db_session) == ["vendor/one", "vendor/two"]


@pytest.mark.asyncio
async def test_empty_reply_cut_for_length_goes_to_next_model(
    db_session, two_models, monkeypatch
):
    fake = Fake("length")
    answer, model, _ = await _ask(db_session, fake, monkeypatch)
    assert answer is not None and model == "vendor/two"
    assert fake.models == ["vendor/one", "vendor/two"]


def test_essay_deadline_fits_job_catchers_wait():
    """The app answers before Job Catcher stops waiting (a margin for the
    network), so a slow draft is a draft, never a silent abort."""
    import re
    from pathlib import Path

    js = (
        Path(__file__).resolve().parents[2]
        / "extension"
        / "src"
        / "background"
        / "essayDraft.js"
    ).read_text(encoding="utf-8")
    wait_ms = int(re.search(r"DEADLINE_MS = ([\d_]+)", js).group(1).replace("_", ""))
    assert wait_ms / 1000 >= ed.DEADLINE_S + 2


# ── The local real-key run: a starved model is not "slow" ────────────────
class Hanging:
    """Model one never answers inside its own limit; model two answers in
    0.2 s, more than the deadline leaves it after model one's wait."""

    def __init__(self):
        self.models: list[str] = []

    async def handler(self, request: httpx.Request) -> httpx.Response:
        import asyncio

        model = json.loads(request.content)["model"]
        self.models.append(model)
        await asyncio.sleep(5 if model == "vendor/one" else 0.2)
        msg = {"role": "assistant", "content": json.dumps({"text": "Hello"})}
        return httpx.Response(
            200, json={"choices": [{"message": msg, "finish_reason": "stop"}]}
        )


@pytest.mark.asyncio
async def test_model_starved_by_the_deadline_is_tried_first_next_time(
    db_session, test_user, two_models, monkeypatch
):
    """Model one times out on its own limit (slow, skipped for a while).
    Model two then gets only what the deadline leaves and is cut off: it was
    never slow, so the next call asks it first, not model one again (the
    local run asked the dead model first on every essay)."""
    test_user.smart_boost = True
    await db_session.commit()
    fake = Hanging()
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(fake.handler))

    async def go():
        status: dict = {}
        out = await ai_boost.ask(
            test_user,
            "ai_answer",
            [{"role": "user", "content": "q"}],
            ai_answer.AnswerReply,
            cache=False,
            deadline_s=0.4,
            model_timeout_s=0.3,
            status=status,
        )
        return out, status["why"]

    out, why = await go()
    assert out is None and why == "timeout"
    assert fake.models == ["vendor/one", "vendor/two"]
    fake.models.clear()
    out, why = await go()
    assert fake.models[0] == "vendor/two"
    assert out is not None and why == "ok"


# ── The local real-key run: the health check and a thinking model ────────
@pytest.mark.asyncio
async def test_health_probe_counts_a_thinking_model_as_alive(two_models, monkeypatch):
    """ "Say OK." in 16 tokens: a reasoning model spends them all thinking
    (empty, cut for length). It answered, so it is ok, never "failing"
    (which left the one working model skipped every day)."""

    async def handler(request: httpx.Request) -> httpx.Response:
        choice = {"message": {"content": ""}, "finish_reason": "length"}
        return httpx.Response(200, json={"choices": [choice]})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    state, _detail = await ai_boost.probe("vendor/two")
    assert state == ai_boost.OK


@pytest.mark.asyncio
async def test_all_failing_still_skips_the_slow_one(db_session, two_models):
    """Every model failing by the daily check: still never the one that
    just timed out first."""
    db_session.add(
        AppSetting(
            key=ai_boost.HEALTH_KEY,
            value={
                m: {"state": ai_boost.FAILING} for m in ("vendor/one", "vendor/two")
            },
        )
    )
    await db_session.commit()
    ai_boost.mark_slow("vendor/one")
    assert (await ai_boost.models_to_try(db_session))[0] == "vendor/two"


# ── 090 review: codes, IDs, logins and contact details still never go ────
@pytest.mark.parametrize(
    "q",
    [
        "Enter your employee ID",
        "Account username",
        "What is your phone number?",
        "Badge number",
        "Employee number at your last company",
        "What package are you looking for?",
        "Card details",
        "Promo code",
        "Referral code",
        "Tax residency",
    ],
)
def test_ids_and_codes_are_still_refused(q):
    from app.services import ai_answer as aa
    from app.services import essay_draft as ed

    assert ed.refuse_topic(q)
    assert aa.refuse_topic(q)


@pytest.mark.parametrize(
    "q",
    [
        "What does good code review look like to you?",
        "Describe the scale of systems you have worked on (number of users, requests).",
        "What is your email marketing experience?",
        "What account management experience do you have?",
    ],
)
def test_everyday_words_still_get_a_draft(q):
    from app.services import essay_draft as ed

    assert ed.refuse_topic(q) is None
