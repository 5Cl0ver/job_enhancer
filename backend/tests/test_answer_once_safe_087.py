"""Answer once made safe (spec 087 PR 1, T102 T104 T105 T107 T108 T109).

- The AI never fills: its pick is a card at most, and a local veto wins.
- Two phases: ``POST /v1/answers/answer-once`` is the rules only (no AI
  call, fast, even when the model is slow); ``…/answer-once/ai`` adds the
  AI's cards within the page's 8 s.
- One daily-cap unit a page, at most two AI calls a page.
- The checker asks for a strict JSON schema at temperature 0; every other
  helper's request is what it was.
- A Smart boost failure logs the error's type name only.
- Guard: "Family Name" is the user's, residence and visa words are private,
  how-heard stays with its own company.

Every test fakes NVIDIA (``ai_boost._transport``): nothing reaches the
network.
"""

import asyncio
import json
import logging
import re
import time
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import answer_once as api
from app.config import settings
from app.models.usage import UsageCounter
from app.profile import answer_once as svc
from app.profile import answer_once_guard as guard
from app.profile import switch, write
from app.services import ai_boost

URL = "/v1/answers/answer-once"
AI_URL = "/v1/answers/answer-once/ai"
SITE_A = "jobs.alpha-hire.example"

_Q = re.compile(r"^(q\d+): <data>(.*?)</data>", re.M)
_P = re.compile(r"^\s+(w[0-9a-f]{6}): <data>(.*?)</data>", re.M)


class Brain:
    """A fake model that picks, per question, the past question
    ``think(new, past)`` names; records each request's JSON body."""

    def __init__(self, delay: float = 0.0):
        self.calls: list[dict] = []
        self.delay = delay
        self.think = lambda new, past: None

    async def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append(body)
        if self.delay:
            await asyncio.sleep(self.delay)
        user = next(m for m in body["messages"] if m["role"] == "user")["content"]
        answers = []
        for part in re.split(r"(?m)^(?=q\d+: )", user):
            m = _Q.search(part)
            if not m:
                continue
            got = self.think(m.group(2), _P.findall(part))
            if got is not None:
                answers.append({"q": m.group(1), **got})
        msg = {"role": "assistant", "content": json.dumps({"answers": answers})}
        return httpx.Response(200, json={"choices": [{"message": msg}]})


def sure_pick(word: str, **kw):
    def think(new, past):
        hit = next((h for h, w in past if word.lower() in w.lower()), None)
        return {
            "pick": hit,
            "polarity": kw.get("polarity", "same"),
            "sure": kw.get("sure", True),
            "topic_sensitive": kw.get("sensitive", False),
        }

    return think


def pick_first(new, past):
    return {
        "pick": past[0][0] if past else None,
        "polarity": "same",
        "sure": True,
        "topic_sensitive": False,
    }


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    api._limiter.reset()
    svc._PAST_CACHE.clear()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "admin_email", "user@test.dev")


@pytest.fixture
def brain(engine, monkeypatch) -> Brain:
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    b = Brain()
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(b.handler))
    return b


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


async def teach(db, user, wording, value, *, kind="radio", options=("Yes", "No")):
    (res,) = await write.save_form_answers(
        db,
        user.id,
        [
            write.FormAnswer(
                wording=wording,
                kind=kind,
                value=value,
                options=list(options) if options else None,
            )
        ],
        site=SITE_A,
    )
    assert res.error is None, res
    await db.commit()
    return res.field_key


def box(id, question, kind="radio", options=("Yes", "No")):
    return {"id": id, "question": question, "kind": kind, "options": list(options)}


async def post(client, url, *boxes, **body) -> dict:
    r = await client.post(url, json={"boxes": list(boxes), **body})
    assert r.status_code == 200, r.text
    return r.json()


# ── T102: the AI never fills ─────────────────────────────────────────────
TAUGHT = [
    "Are you comfortable working Pacific Time hours?",
    "Are you open to working weekends when needed?",
    "Are you comfortable presenting to large groups?",
    "Are you willing to relocate?",
    "Do you hold a Series 7 license?",
]
ASKED = [
    "Can you work PST business hours?",
    "Can you occasionally work Saturdays or Sundays?",
    "Do you enjoy public speaking in front of big audiences?",
    "Are you willing to relocate if needed?",
    "Do you currently have your Series 7?",
    "Are you willing to travel?",
]


@pytest.mark.parametrize("think", [pick_first, sure_pick("relocate")])
async def test_with_the_ai_on_answer_once_only_gives_cards(
    client, on, db_session, brain, think
):
    for w in TAUGHT:
        await teach(db_session, on, w, "Yes")
    brain.think = think
    body = await post(client, AI_URL, *[box(f"b{n}", q) for n, q in enumerate(ASKED)])
    assert brain.calls, "the AI was asked"
    assert body["boxes"]
    for r in body["boxes"]:
        assert r["decision"] in {"card", "none"}, r
    # The AI did raise cards (it isn't simply off).
    assert any(r["decision"] == "card" and r["source"] == "ai" for r in body["boxes"])


async def test_a_sure_same_pick_is_a_card_from_the_ai(client, on, db_session, brain):
    await teach(
        db_session, on, "Are you comfortable working Pacific Time hours?", "Yes"
    )
    brain.think = sure_pick("Pacific")
    (r,) = (await post(client, AI_URL, box("b1", "Can you work PST business hours?")))[
        "boxes"
    ]
    assert (r["decision"], r["source"]) == ("card", "ai")
    assert r["value"] == "Yes" and r["from"]["site"] == SITE_A


async def test_a_local_veto_beats_the_ais_sure_pick(client, on, db_session, brain):
    """Relocate vs travel (verb): the model calls them the same; nothing."""
    await teach(db_session, on, "Are you willing to relocate?", "Yes")
    brain.think = sure_pick("relocate")
    (r,) = (await post(client, AI_URL, box("b1", "Are you willing to travel?")))[
        "boxes"
    ]
    assert r["decision"] == "none" and "verb" in r["why"]


def test_decide_never_fills():
    """Every combination of an AI verdict gives a card or nothing."""
    p = svc.Past(
        handle="w000001",
        wording="Are you open to remote roles?",
        cleaned="open remote roles",
        choices=("Yes", "No"),
        ftype="choice",
        field_key="custom.remote",
        scope="global",
        company_key=None,
        saved_job_id=None,
        site=SITE_A,
        answered_at=datetime.now(UTC),
        short_answer="yes",
    )
    b = svc.Box("b1", "Are you open to remote roles?", "radio", ("Yes", "No"))
    s = svc.Shortlisted(p, 1.0)
    for sure in (True, False):
        for polarity in ("same", "opposite", "unclear"):
            for sens in (True, False):
                v = svc.Verdict(
                    q="q1",
                    pick=p.handle,
                    polarity=polarity,
                    sure=sure,
                    topic_sensitive=sens,
                )
                assert svc.decide(b, s, v)[0] in {"card", "none"}
    assert svc.decide(b, s, None)[0] == "card"


# ── T108: two phases ─────────────────────────────────────────────────────
async def test_phase_one_is_fast_with_a_slow_ai_and_phase_two_brings_cards(
    client, on, db_session, brain
):
    await teach(
        db_session, on, "Are you comfortable working Pacific Time hours?", "Yes"
    )
    await teach(db_session, on, "Are you open to remote roles?", "Yes")
    brain.think = sure_pick("Pacific")
    brain.delay = 3.0
    q = box("b1", "Can you work PST business hours?")
    t0 = time.monotonic()
    first = await post(client, URL, q)
    took = time.monotonic() - t0
    assert took < 1.0, took
    assert brain.calls == []  # no AI in phase 1
    assert first["ai"] == "later"
    assert all(r["decision"] != "fill" for r in first["boxes"])
    second = await post(client, AI_URL, q)
    (r,) = second["boxes"]
    assert (r["decision"], r["source"]) == ("card", "ai")
    assert len(brain.calls) == 1


async def test_phase_one_reads_the_values_once_for_50_boxes_and_300_past(
    on, db_session, engine
):
    """SC-6 / FR-18 (review of #265): 50 boxes × 300 past answers, every box
    a card. The values were read one field at a time (two queries and the
    whole profile loaded again per card: 103 queries, ~0.6 s on in-memory
    SQLite, far over 1 s on the 0.1-CPU server); now one read for the page."""
    from sqlalchemy import event

    topics = [f"Have you used the tool zq{n}x in your projects?" for n in range(300)]
    for i in range(0, 300, 50):
        res = await write.save_form_answers(
            db_session,
            on.id,
            [
                write.FormAnswer(
                    wording=w, kind="radio", value="Yes", options=["Yes", "No"]
                )
                for w in topics[i : i + 50]
            ],
            site=SITE_A,
        )
        assert all(r.error is None for r in res)
        await db_session.commit()
    boxes = [
        svc.Box(
            f"b{n}",
            f"Have you used the tool zq{n}x in projects?",
            "radio",
            ("Yes", "No"),
        )
        for n in range(50)
    ]
    await svc.run_rules(db_session, on, boxes)  # the past questions, cached
    queries = []
    listen = lambda *a, **k: queries.append(1)  # noqa: E731
    event.listen(engine.sync_engine, "before_cursor_execute", listen)
    try:
        t0 = time.monotonic()
        out = await svc.run_rules(db_session, on, boxes)
        took = time.monotonic() - t0
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", listen)
    assert out.past == 300
    assert sum(r.decision == "card" for r in out.boxes) == 50
    assert len(queries) <= 10, len(queries)
    assert took < 1.0, took  # FR-18; the query count is the exact proof


async def test_phase_one_says_off_without_smart_boost(client, on, db_session, brain):
    on.smart_boost = False
    await db_session.commit()
    await teach(db_session, on, "Are you open to remote roles?", "Yes")
    body = await post(client, URL, box("b1", "Are you open to remote roles at all?"))
    assert body["ai"] == "off"
    assert body["boxes"][0]["decision"] == "card"


async def test_the_page_deadline_leaves_the_rules_result(
    client, on, db_session, brain, monkeypatch
):
    monkeypatch.setattr(svc, "AI_DEADLINE_S", 0.3)
    await teach(db_session, on, "Are you open to remote roles?", "Yes")
    brain.think = pick_first
    brain.delay = 2.0
    t0 = time.monotonic()
    body = await post(client, AI_URL, box("b1", "Are you open to remote roles at all?"))
    assert time.monotonic() - t0 < 1.8
    assert body["ai"] == "timeout"
    (r,) = body["boxes"]
    assert (r["decision"], r["source"]) == ("card", "rules")


# ── T107: one cap unit a page, at most two calls ─────────────────────────
async def _boost_match(db, user) -> int:
    rows = await db.scalars(
        select(UsageCounter.count).where(
            UsageCounter.user_id == user.id, UsageCounter.kind == "boost_match"
        )
    )
    return sum(rows)


async def test_a_page_costs_one_unit_and_at_most_two_calls(
    client, on, db_session, brain
):
    words = [
        "forklift",
        "spreadsheets",
        "weekends",
        "nights",
        "remote",
        "travel",
        "presenting",
        "mentoring",
        "budgets",
        "vendors",
        "audits",
        "hiring",
        "roadmaps",
        "on-call",
        "customers",
        "contracts",
        "safety",
        "inventory",
        "shipping",
        "training",
        "reports",
        "meetings",
    ]
    for w in words:
        await teach(db_session, on, f"Are you comfortable with {w} duties?", "Yes")
    brain.think = pick_first
    boxes = [box(f"b{n}", f"Do you like doing {w} work?") for n, w in enumerate(words)]
    await post(client, AI_URL, *boxes)
    assert 1 <= len(brain.calls) <= svc.MAX_AI_CALLS
    asked = sum(
        len(
            _Q.findall(next(m for m in c["messages"] if m["role"] == "user")["content"])
        )
        for c in brain.calls
    )
    assert asked <= svc.MAX_AI_QUESTIONS
    assert await _boost_match(db_session, on) == 1


async def test_a_page_with_every_call_failing_gives_its_unit_back(
    client, on, db_session, engine, monkeypatch
):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    monkeypatch.setattr(
        ai_boost,
        "_transport",
        httpx.MockTransport(lambda r: httpx.Response(500, json={})),
    )
    await teach(db_session, on, "Are you open to remote roles?", "Yes")
    body = await post(client, AI_URL, box("b1", "Are you open to remote roles at all?"))
    assert body["ai"] == "failed"
    assert await _boost_match(db_session, on) == 0


# ── T104: a strict schema and temperature 0, only when asked ─────────────
async def test_the_checker_asks_for_a_strict_schema_at_temperature_zero(
    client, on, db_session, brain
):
    await teach(
        db_session, on, "Are you comfortable working Pacific Time hours?", "Yes"
    )
    brain.think = sure_pick("Pacific")
    await post(client, AI_URL, box("b1", "Can you work PST business hours?"))
    (call,) = brain.calls
    assert call["temperature"] == 0
    rf = call["response_format"]
    assert rf["type"] == "json_schema"
    assert rf["json_schema"]["schema"]["required"] == ["answers"]


async def test_other_helpers_send_what_they_sent_before(monkeypatch):
    """The essay and the matcher's fallback: model, messages, max_tokens and
    temperature 0.2, nothing more (byte for byte as before 087)."""
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        msg = {"role": "assistant", "content": "{}"}
        return httpx.Response(200, json={"choices": [{"message": msg}]})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    msgs = [{"role": "user", "content": "x"}]
    await ai_boost.post_chat("vendor/model", msgs, 16)
    await ai_boost.post_chat("vendor/model", msgs, 16, timeout_s=2.0)
    for body in seen:
        assert body == {
            "model": "vendor/model",
            "messages": msgs,
            "max_tokens": 16,
            "temperature": 0.2,
        }


# ── T105: a failure logs its type name only ──────────────────────────────
async def test_a_smart_boost_failure_logs_the_type_name_only(
    db_session, test_user, monkeypatch, engine, caplog
):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    test_user.smart_boost = True
    await db_session.commit()

    async def boom(db, user):
        raise ValueError("SECRET-WORDING-7731 about the person")

    monkeypatch.setattr(ai_boost, "_personal", boom)
    caplog.set_level(logging.INFO, logger="app.services.ai_boost")
    out = await ai_boost.ask(
        test_user, "titles", [{"role": "user", "content": "hi"}], svc.Reply
    )
    assert out is None
    recs = [r for r in caplog.records if r.name == "app.services.ai_boost"]
    assert recs
    for r in recs:
        assert r.exc_info is None and r.exc_text is None
        assert "SECRET-WORDING" not in r.getMessage()
    assert any("ValueError" in r.getMessage() for r in recs)


# ── T109: the guard ──────────────────────────────────────────────────────
@pytest.mark.parametrize(
    "text",
    [
        "Family Name",
        "Family name (as on your ID)",
        "What is your family name?",
    ],
)
def test_family_name_is_the_users_own(text):
    assert guard.subject(text) == frozenset()


def test_a_relative_is_still_someone_else():
    assert guard.subject("Do you have a family member working here?") == {"relative"}


@pytest.mark.parametrize(
    "text",
    [
        "Are you a Singapore Citizen or PR?",
        "Are you a Singapore PR?",
        "Are you a permanent resident?",
        "Do you hold permanent residency in Canada?",
        "Do you have a valid work permit?",
        "Do you hold an Employment Pass?",
        "Do you have an EAD?",
        "Are you on OPT?",
        "Will you need CPT for this internship?",
        "Are you currently on an H-4 EAD?",
        "Do you hold an F-1 or J-1 visa?",
        "What is your current work status?",
    ],
)
def test_residence_and_visa_words_are_private(text):
    assert guard.sensitive(text)
    assert svc.private_wording(text)


@pytest.mark.parametrize(
    "text",
    [
        "Would you like to opt in to text messages?",
        "Can we opt-out of email updates?",
        "Have you worked in PR or communications?",
        "Are you open to remote roles?",
    ],
)
def test_everyday_words_stay_open(text):
    assert not guard.sensitive(text)


async def test_how_heard_stays_with_its_own_company(client, on, db_session, brain):
    cf = await write.create_custom_field(
        db_session,
        on.id,
        "How did you hear about this job?",
        type="choice",
        reuse="job",
        options=["LinkedIn", "Referral"],
        created_from="form",
    )
    await write.set_answer(
        db_session,
        on.id,
        cf.key,
        "LinkedIn",
        source="form",
        company_key="acme corp",
        wording="How did you hear about this job?",
        site=SITE_A,
        options=["LinkedIn", "Referral"],
        widget="radio",
    )
    await db_session.commit()
    brain.think = pick_first
    q = box("b1", "How did you hear about us?", options=("LinkedIn", "Referral"))
    (r,) = (await post(client, AI_URL, q, company="Globex"))["boxes"]
    assert r["decision"] == "none" and brain.calls == []
