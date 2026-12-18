"""The AI fallback inside ``POST /v1/profile/resolve`` (spec 084, T019;
data-model 2.3 step 11, research D30 to D32).

Only questions the rules left at ``fallback`` are asked, only when
``may_suggest`` allows them and the AI switch is on. Every AI answer is
``ask`` (spec 087 FR-14: a sure one used to be ``check``; the AI said "sure,
same" on 26% of hard negatives, so it never fills or fills to check), a sure
one with the higher score; never ``fill``. Step 2's fit check, step 8's
subject drop and the negation guard apply to the AI's answer too; every other
question's decision is the matcher's, unchanged.

Every test talks to a fake transport (``ai_boost._transport``): no test
reaches NVIDIA.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import profile as profile_api
from app.config import settings
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.profile import catalog, matcher, matcher_switch, suggest, switch, write
from app.profile.clean import clean_question
from app.profile.interfaces import Match, Question
from app.services import ai_boost

URL = "/v1/profile/resolve"
BANK = (
    Path(__file__).resolve().parents[2]
    / "extension"
    / "test"
    / "questions"
    / "public-bank.json"
)


async def _saved_job(db, user, company):
    listing = JobListing(
        title="Engineer",
        company=company,
        source="manual",
        external_id=f"x-{company}",
        location="Remote",
        apply_url="https://example.com/apply",
        content_hash=f"h-{company}".ljust(64, "0"),
        title_normalized="engineer",
        company_normalized=company.lower(),
    )
    db.add(listing)
    await db.flush()
    job = SavedJob(user_id=user.id, job_listing_id=listing.id)
    db.add(job)
    await db.flush()
    return job


M1, M2 = "model/one", "model/two"


class Fake:
    """Answers each request from ``pick(q) -> (field, sure)``, or with a
    status code; records every body."""

    def __init__(self, pick=lambda q: ("avail.on_site", True), status=200):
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
ONSITE = _q("m", "Could you work on site in Denver?")
SHOE = _q("s", "Shoe size", kind="select", options=("8", "9"))


# ── sure, unsure, none ─────────────────────────────────────────────────────


async def test_a_sure_answer_is_only_ask(client, ai_on, fake, db_session):
    await write.set_answer(db_session, ai_on.id, "avail.on_site", True, source="you")
    await db_session.commit()
    f = fake(pick=lambda q: ("avail.on_site", True))
    body = await _resolve(client, ONSITE)
    (m,) = body["matches"]
    assert {k: m[k] for k in m if k != "answer"} == {
        "id": "m",
        "field_key": "avail.on_site",
        "layer": "ai",
        "score": 0.8,
        "decision": "ask",
        "transform": None,
        "runner_up": None,
        "ai": "used",
        "sites_seen": [],
    }
    assert m["answer"] is None  # an offer carries no value (087)
    assert body["ai"] == "used"
    assert len(f.calls) == 1


async def test_an_unsure_answer_is_ask_without_an_answer(
    client, ai_on, fake, db_session
):
    await write.set_answer(db_session, ai_on.id, "avail.on_site", True, source="you")
    await db_session.commit()
    fake(pick=lambda q: ("avail.on_site", False))
    (m,) = (await _resolve(client, ONSITE))["matches"]
    assert (m["field_key"], m["layer"], m["score"], m["decision"]) == (
        "avail.on_site",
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
    """Whatever the model says, an AI match is ask (D32, 087 FR-14)."""
    fake(pick=lambda q: ("contact.first_name", True))
    qs = [
        _q(1, "Name you'd like on your badge", kind="text", options=()),
        _q(2, "Which team would you like to join?", kind="text", options=()),
    ]
    for m in (await _resolve(client, *qs))["matches"]:
        assert m["layer"] == "ai" and m["decision"] == "ask"


async def test_a_second_call_is_served_from_the_cache(client, ai_on, fake):
    f = fake(pick=lambda q: ("avail.on_site", True))
    await _resolve(client, ONSITE)
    body = await _resolve(client, ONSITE)
    assert len(f.calls) == 1
    assert body["ai"] == "cache" and body["matches"][0]["ai"] == "cache"
    assert body["matches"][0]["decision"] == "ask"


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
    (m,) = (await _resolve(client, ONSITE))["matches"]
    assert (m["field_key"], m["decision"]) == (None, "fallback")


@pytest.mark.parametrize(
    "text, field",
    [
        ("Are you unwilling to work weekend shifts?", "avail.shift"),
        ("Would you be unable to come to the office in Denver?", "avail.on_site"),
    ],
)
async def test_the_ai_never_crosses_a_negation(client, ai_on, fake, text, field):
    """A yes/no answer for a wording that reads the field's opposite would
    fill the wrong answer (D28): dropped, as a link of it would be."""
    fake(pick=lambda q: (field, True))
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


@pytest.mark.parametrize("how", ["saved_job_id", "company_key"])
async def test_the_saved_jobs_company_goes_out_as_the_company(
    client, ai_on, fake, db_session, how
):
    """A call that names the job only by ``saved_job_id`` or ``company_key``
    (no ``company``) still never sends the employer's name."""
    job = await _saved_job(db_session, ai_on, "Larkspur Quillworks")
    await db_session.commit()
    f = fake(pick=lambda q: (None, False))
    ref = (
        {"saved_job_id": str(job.id)}
        if how == "saved_job_id"
        else {"company_key": "larkspur quillworks"}
    )
    await _resolve(
        client, _q(1, "Why Larkspur Quillworks?", kind="textarea", options=()), **ref
    )
    assert [q["q"] for q in f.sent()] == ["Why the company?"]


# ── strict fields, reuse never, the rate-limit hold, pilot (review) ────────

STRICT_FOR_AI = ("address.based_in_country", "avail.relocate")
LOOK_ALIKES = [
    "Are you currently located in Latin America?",
    "Are you currently based in Germany?",
    "Do you currently reside in Canada?",
    "Could you move to Denver?",
    "Would you relocate to our Austin office?",
]


def _bank_tricks() -> list[dict]:
    bank = json.loads(BANK.read_text("utf-8"))["items"]
    return [
        _q(it["id"], it["question"], kind=it["kind"], options=it.get("options") or ())
        for it in bank
        if it["meaning"] == "trick"
    ]


@pytest.mark.parametrize("field", STRICT_FOR_AI)
async def test_the_ai_never_answers_a_strict_field(
    client, ai_on, fake, db_session, field
):
    """D50: a strict yes/no fact is filled only by a rule that reads every
    word. An AI that always names the strict field must give no AI match on
    any of the bank's look-alikes (with the person's answers stored)."""
    for key in STRICT_FOR_AI:
        await write.set_answer(db_session, ai_on.id, key, True, source="you")
    await db_session.commit()
    fake(pick=lambda q: (field, True))
    qs = [_q(f"n{i}", t) for i, t in enumerate(LOOK_ALIKES)] + _bank_tricks()
    got = []
    for i in range(0, len(qs), 100):
        got += (await _resolve(client, *qs[i : i + 100], company="Larkspur"))["matches"]
    assert [m for m in got if m["layer"] == "ai"] == []
    named = {m["id"] for m in got if m["id"].startswith("n")}
    assert named == {f"n{i}" for i in range(len(LOOK_ALIKES))}
    for m in got:
        if m["id"].startswith("n"):
            assert (m["decision"], m["answer"]) == ("fallback", None)


def test_strict_fields_are_never_offered_to_the_ai():
    assert not set(matcher.data().strict_fields) & set(suggest.allowed_fields())


async def test_a_reuse_never_field_from_the_ai_is_never(client, ai_on, fake):
    """data-model 2.3 step 10: a field kept for no one (a letter or a
    statement the user writes each time) is ``never``, whoever named it; an
    unsure guess at one names no field (the floor comes first)."""
    q = _q("i", "Paste your letter of motivation", kind="textarea", options=())
    fake(pick=lambda q: ("app.cover_letter", True))
    (m,) = (await _resolve(client, q))["matches"]
    assert (m["field_key"], m["layer"], m["decision"], m["answer"]) == (
        "app.cover_letter",
        "ai",
        "never",
        None,
    )
    fake(pick=lambda q: ("app.cover_letter", False))
    other = _q("j", "Your motivation letter, please", kind="textarea", options=())
    (m,) = (await _resolve(client, other))["matches"]
    assert (m["field_key"], m["layer"], m["decision"]) == (None, None, "fallback")


async def test_a_rate_limit_hold_reads_as_busy_not_off(client, ai_on, fake):
    """D31: while a 429's hold is open, resolve says ``busy`` (and sends
    nothing), not ``off``."""
    f = fake(status=429)
    first = await _resolve(client, MOVE)
    assert first["ai"] == "busy" and first["matches"][0]["ai"] == "busy"
    body = await _resolve(client, SHOE)
    assert body["ai"] == "busy" and body["matches"][0]["ai"] == "busy"
    assert len(f.calls) == 1


async def test_a_pilot_runs_the_ai_only_for_its_users(
    client, ai_on, fake, db_session, admin_user
):
    """With mode ``pilot``, a user outside the pilot (their own mode is
    ``shadow``) never spends the AI, whatever their call asks for."""
    await matcher_switch.set_setting(
        db_session, mode="pilot", pilot_users=[str(admin_user.id)]
    )
    await db_session.commit()
    f = fake()
    body = await _resolve(client, MOVE, ai=True)
    assert body["ai"] == "off" and body["matches"][0]["ai"] is None
    assert f.calls == []
    # In the pilot: asked.
    await matcher_switch.set_setting(db_session, pilot_users=[str(ai_on.id)])
    await db_session.commit()
    fake(pick=lambda q: (None, False))
    assert (await _resolve(client, SHOE))["ai"] == "used"


async def test_the_callers_session_is_never_used_by_the_ai(
    client, ai_on, fake, db_session, monkeypatch
):
    """The person's details for ``strip_pii`` are read in ai_boost's own
    session, so a failure or a deadline there never leaves the request's
    session broken; a failed read sends nothing and the rules' answers
    still come back."""
    seen = []
    real = ai_boost.personal_details

    async def spy(db, user):
        seen.append(db)
        return await real(db, user)

    monkeypatch.setattr(ai_boost, "personal_details", spy)
    fake(pick=lambda q: (None, False))
    await _resolve(client, SHOE)
    assert seen and all(db is not db_session for db in seen)

    async def broken(db, user):
        raise RuntimeError("database gone")

    monkeypatch.setattr(ai_boost, "personal_details", broken)
    f = fake()
    first = _q("f", "First name", kind="text", options=())
    body = await _resolve(client, first, _q("s2", "Hat size", kind="text", options=()))
    assert body["ai"] == "failed" and f.calls == []
    assert body["matches"][0]["decision"] == "fill"
    assert body["matches"][1]["ai"] == "failed"


# ── step 11's checks, on their own ─────────────────────────────────────────


@pytest.mark.parametrize(
    "text, kind, options, field, kept",
    [
        ("Could you work on site?", "radio", ("Yes", "No"), "avail.on_site", True),
        ("Could you work on site?", "radio", ("Yes", "No"), "contact.email", False),
        # A strict field, whatever the wording (D50).
        ("Could you move to Denver?", "radio", ("Yes", "No"), "avail.relocate", False),
        (
            "Are you based in Germany?",
            "radio",
            ("Yes", "No"),
            "address.based_in_country",
            False,
        ),
        ("Would they move to Denver?", "radio", ("Yes", "No"), "avail.relocate", False),
        ("Would they like a badge?", "text", (), "contact.preferred_name", True),
        (
            "Are you unwilling to work shifts?",
            "radio",
            ("Yes", "No"),
            "avail.shift",
            False,
        ),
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
