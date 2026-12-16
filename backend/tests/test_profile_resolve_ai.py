"""The AI fallback inside ``POST /v1/profile/resolve`` (spec 084, T019;
data-model 2.3 step 11, research D30 to D32).

Only questions the rules left at ``fallback`` are asked, only when
``may_suggest`` allows them and the AI switch is on. A sure answer gives
``check``, an unsure one ``ask``, never ``fill``. Step 2's fit check, step 8's
subject drop and the negation guard apply to the AI's answer too; every other
question's decision is the matcher's, unchanged.

Every test talks to a fake transport (``ai_boost._transport``): no test
reaches NVIDIA.
"""

import json
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import profile as profile_api
from app.config import settings
from app.profile import catalog, matcher, matcher_switch, suggest, switch, write
from app.profile.clean import clean_question
from app.profile.interfaces import Match, Question
from app.services import ai_boost

URL = "/v1/profile/resolve"
M1, M2 = "model/one", "model/two"


class Fake:
    """Answers each request from ``pick(q) -> (field, sure)``, or with a
    status code; records every body."""

    def __init__(self, pick=lambda q: ("avail.relocate", True), status=200):
        self.pick, self.status = pick, status
        self.calls: list[dict] = []

    def sent(self) -> list[dict]:
        out = []
        for body in self.calls:
            out += json.loads(body["messages"][1]["content"])
        return out

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append(body)
        if self.status != 200:
            return httpx.Response(self.status, json={"error": "x"})
        answers = []
        for q in json.loads(body["messages"][1]["content"]):
            field, sure = self.pick(q["q"])
            answers.append({"n": q["n"], "field": field or "none", "sure": sure})
        content = json.dumps({"answers": answers})
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": content}}]},
        )


@pytest.fixture(autouse=True)
def fresh_limit():
    profile_api._limiter.reset()
    yield
    profile_api._limiter.reset()


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture
def fake(monkeypatch):
    def make(**kw) -> Fake:
        f = Fake(**kw)
        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(f))
        return f

    # Until a test makes its own: any request fails the test.
    def refuse(request):
        raise AssertionError(f"resolve reached the network: {request.url}")

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(refuse))
    return make


@pytest.fixture
async def ai_on(monkeypatch, engine, db_session, on):
    """A key, two models, ai_boost's sessions on the test database, a full
    bucket, and the switch: mode on, AI on."""
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "nvidia_models_raw", f"{M1},{M2}")
    monkeypatch.setattr(settings, "nvidia_model", "")
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    suggest._bucket.reset()
    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    await db_session.commit()
    yield on
    suggest._bucket.reset()


async def _resolve(client, *questions, **body) -> dict:
    r = await client.post(URL, json={"questions": list(questions), **body})
    assert r.status_code == 200, r.text
    return r.json()


def _q(i, text, kind="radio", options=("Yes", "No"), **kw) -> dict:
    return {"id": str(i), "text": text, "kind": kind, "options": list(options), **kw}


MOVE = _q("m", "Could you move to Denver?")
SHOE = _q("s", "Shoe size", kind="select", options=("8", "9"))


# ── sure, unsure, none ─────────────────────────────────────────────────────


async def test_a_sure_answer_is_check_with_the_answer(client, ai_on, fake, db_session):
    await write.set_answer(db_session, ai_on.id, "avail.relocate", True, source="you")
    await db_session.commit()
    f = fake(pick=lambda q: ("avail.relocate", True))
    body = await _resolve(client, MOVE)
    (m,) = body["matches"]
    assert {k: m[k] for k in m if k != "answer"} == {
        "id": "m",
        "field_key": "avail.relocate",
        "layer": "ai",
        "score": 0.8,
        "decision": "check",
        "transform": None,
        "runner_up": None,
        "ai": "used",
    }
    assert m["answer"]["value"] is True
    assert body["ai"] == "used"
    assert len(f.calls) == 1


async def test_an_unsure_answer_is_ask_without_an_answer(
    client, ai_on, fake, db_session
):
    await write.set_answer(db_session, ai_on.id, "avail.relocate", True, source="you")
    await db_session.commit()
    fake(pick=lambda q: ("avail.relocate", False))
    (m,) = (await _resolve(client, MOVE))["matches"]
    assert (m["field_key"], m["layer"], m["score"], m["decision"]) == (
        "avail.relocate",
        "ai",
        0.6,
        "ask",
    )
    assert m["answer"] is None


async def test_none_stays_fallback(client, ai_on, fake):
    fake(pick=lambda q: (None, True))
    body = await _resolve(client, SHOE)
    (m,) = body["matches"]
    assert (m["field_key"], m["layer"], m["decision"], m["ai"]) == (
        None,
        None,
        "fallback",
        "used",
    )
    assert body["ai"] == "used"


async def test_the_ai_never_fills(client, ai_on, fake):
    """Whatever the model says, an AI match is check or ask (D32)."""
    fake(pick=lambda q: ("contact.first_name", True))
    qs = [
        _q(1, "Name you'd like on your badge", kind="text", options=()),
        _q(2, "Which team would you like to join?", kind="text", options=()),
    ]
    for m in (await _resolve(client, *qs))["matches"]:
        assert m["layer"] == "ai" and m["decision"] == "check"


async def test_a_second_call_is_served_from_the_cache(client, ai_on, fake):
    f = fake(pick=lambda q: ("avail.relocate", True))
    await _resolve(client, MOVE)
    body = await _resolve(client, MOVE)
    assert len(f.calls) == 1
    assert body["ai"] == "cache" and body["matches"][0]["ai"] == "cache"
    assert body["matches"][0]["decision"] == "check"


# ── the AI's answer passes the matcher's checks ────────────────────────────


@pytest.mark.parametrize(
    "text",
    [
        "Would your partner be able to move to Denver with you?",
        "Is anyone in your household willing to move to Denver?",
    ],
)
async def test_the_subject_drop_applies_to_the_ai(client, ai_on, fake, text):
    """A strict field is never the AI's answer to a question about someone
    else (data-model 2.3 step 8)."""
    f = fake(pick=lambda q: ("avail.relocate", True))
    (m,) = (await _resolve(client, _q("p", text)))["matches"]
    assert len(f.calls) == 1  # it was asked
    assert (m["field_key"], m["decision"], m["ai"]) == (None, "fallback", "used")


async def test_a_misfit_ai_answer_is_dropped(client, ai_on, fake):
    """Step 2's fit check: an email is no Yes/No radio's answer."""
    fake(pick=lambda q: ("contact.email", True))
    (m,) = (await _resolve(client, MOVE))["matches"]
    assert (m["field_key"], m["decision"]) == (None, "fallback")


@pytest.mark.parametrize(
    "text", ["Are you unwilling to move to Denver?", "Would you never move to Denver?"]
)
async def test_the_ai_never_crosses_a_negation(client, ai_on, fake, text):
    """A yes/no answer for a wording that reads the field's opposite would
    fill the wrong answer (D28): dropped, as a link of it would be."""
    fake(pick=lambda q: ("avail.relocate", True))
    (m,) = (await _resolve(client, _q("n", text)))["matches"]
    assert (m["field_key"], m["decision"]) == (None, "fallback")


# ── who is asked ───────────────────────────────────────────────────────────


async def test_only_fallback_questions_are_asked_and_the_rest_unchanged(
    client, ai_on, fake, db_session, monkeypatch
):
    questions = [
        _q("fill", "First name", kind="text", options=()),
        _q("never", "I certify that the above is true", kind="checkbox", options=()),
        _q("file", "Resume", kind="file", options=()),
        _q("sens", "Tell us about your gender identity", kind="text", options=()),
        _q("pron", "Your preferred pronouns", kind="text", options=()),
        _q("spouse", "Would your spouse move to Denver for this role?"),
        SHOE,
        MOVE,
    ]
    # With the AI off: the matcher alone.
    await matcher_switch.set_setting(db_session, ai="off")
    await db_session.commit()
    off = {m["id"]: m for m in (await _resolve(client, *questions))["matches"]}
    await matcher_switch.set_setting(db_session, ai="on")
    await db_session.commit()
    f = fake(pick=lambda q: (None, False))
    on = {m["id"]: m for m in (await _resolve(client, *questions))["matches"]}
    assert [q["q"] for q in f.sent()] == ["Shoe size", "Could you move to Denver?"]
    for qid in ("fill", "never", "file"):
        assert on[qid] == off[qid]
    # Sensitive or never-sent questions are refused, still at fallback.
    for qid in ("sens", "pron", "spouse"):
        assert on[qid] == {**off[qid], "ai": "refused"}
    for qid in ("s", "m"):
        assert on[qid] == {**off[qid], "ai": "used"}


async def test_no_question_at_fallback_sends_nothing(client, ai_on, fake):
    fake()  # would answer, but nothing is asked
    body = await _resolve(client, _q(1, "First name", kind="text", options=()))
    assert body["ai"] == "off"
    assert body["matches"][0]["ai"] is None


async def test_the_caller_can_say_no(client, ai_on, fake):
    f = fake()
    body = await _resolve(client, MOVE, ai=False)
    assert body["ai"] == "off" and body["matches"][0]["ai"] is None
    assert f.calls == []


@pytest.mark.parametrize("setting", [{"ai": "off"}, {"mode": "off"}])
async def test_nothing_is_sent_while_a_switch_is_off(
    client, ai_on, fake, db_session, setting
):
    await matcher_switch.set_setting(db_session, **setting)
    await db_session.commit()
    f = fake()
    body = await _resolve(client, MOVE)
    assert body["ai"] == "off" and body["matches"][0]["ai"] is None
    assert body["matches"][0]["decision"] == "fallback"
    assert f.calls == []


async def test_nothing_is_sent_without_a_key(client, ai_on, fake, monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "")
    f = fake()
    body = await _resolve(client, MOVE)
    assert body["ai"] == "off" and f.calls == []


async def test_a_failing_service_leaves_the_question_and_says_why(client, ai_on, fake):
    fake(status=500)
    body = await _resolve(client, MOVE, SHOE)
    assert body["ai"] == "failed"
    for m in body["matches"]:
        assert (m["field_key"], m["decision"], m["ai"]) == (None, "fallback", "failed")


async def test_a_refused_key_reads_as_off(client, ai_on, fake):
    fake(status=401)
    body = await _resolve(client, MOVE)
    assert body["ai"] == "off"
    assert body["matches"][0]["decision"] == "fallback"


async def test_the_page_company_goes_out_as_the_company(client, ai_on, fake):
    f = fake(pick=lambda q: (None, False))
    await _resolve(
        client,
        _q(1, "Why Larkspur Quillworks?", kind="textarea", options=()),
        company="Larkspur Quillworks",
    )
    assert [q["q"] for q in f.sent()] == ["Why the company?"]


# ── step 11's checks, on their own ─────────────────────────────────────────


@pytest.mark.parametrize(
    "text, kind, options, field, kept",
    [
        ("Could you move to Denver?", "radio", ("Yes", "No"), "avail.relocate", True),
        ("Could you move to Denver?", "radio", ("Yes", "No"), "contact.email", False),
        ("Would they move to Denver?", "radio", ("Yes", "No"), "avail.relocate", False),
        ("Would they like a badge?", "text", (), "contact.preferred_name", True),
        ("Are you unwilling to move?", "radio", ("Yes", "No"), "avail.relocate", False),
        ("Are you unwilling to say?", "text", (), "contact.preferred_name", True),
        ("Could you move to Denver?", "radio", ("Yes", "No"), "auth.citizen", False),
        ("Could you move to Denver?", "radio", ("Yes", "No"), "custom.ab12", False),
    ],
)
def test_ai_keeps(text, kind, options, field, kept):
    q = Question("1", text, options, kind=kind)
    assert matcher.ai_keeps(q, field) is kept


def test_the_ai_is_never_offered_a_sensitive_field():
    assert not any(catalog.field(k).sensitive for k in suggest.allowed_fields())


@pytest.mark.parametrize(
    "question, hint, labels, out",
    [
        (Question("1", "Shoe size", ("8", "9"), kind="select"), False, (), False),
        # A sensitive field was a candidate, even if it was cut.
        (Question("1", "Shoe size", ("8", "9"), kind="select"), True, (), True),
        (Question("1", "Shoe size", kind="file"), False, (), True),
        (Question("1", "?", kind="text"), False, (), True),
        (Question("1", "Your preferred pronouns", kind="text"), False, (), True),
        # The person's own label (a custom field), as cleaned.
        (Question("1", "Shoe size?", kind="text"), False, ("shoe size",), True),
    ],
)
def test_refused(question, hint, labels, out):
    m = Match("1", None, None, 0.0, hint_sensitive=hint)
    labels = frozenset(clean_question(x) for x in labels)
    assert suggest.refused(question, m, labels) is out


async def test_a_question_worded_as_a_custom_label_is_never_sent(
    client, ai_on, fake, db_session
):
    await write.create_custom_field(
        db_session,
        ai_on.id,
        "Name of your childhood quokka",
        type="text",
        created_from="app",
    )
    await db_session.commit()
    f = fake(pick=lambda q: (None, False))
    q = _q("c", "Name of your childhood quokka?", kind="text", options=())
    (m,) = (await _resolve(client, q, SHOE))["matches"][:1]
    assert m["ai"] == "refused" and m["decision"] == "fallback"
    assert [x["q"] for x in f.sent()] == ["Shoe size"]
