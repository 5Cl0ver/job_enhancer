"""Quick-card suggestions (spec 060 B): POST /v1/answers/suggest.

A suggestion is only ever the user's own earlier answer. Tested here: a
grounded suggestion passes; an answer that isn't one of the page's choices is
dropped; one citing an item the AI was never given is dropped; a typed box
gets the kept answer word for word or nothing; a Yes never becomes a No;
personal questions and personal kept answers never reach the AI (asserted on
the prompt); off / over the cap / a failure is an empty answer, never an
error; the request's bounds. Every AI answer here is a fake: nothing reaches
NVIDIA. Invented questions and answers.
"""

import json

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import answers as answers_api
from app.config import settings
from app.models.ai_cache import AiCache
from app.models.application_profile import ApplicationProfile
from app.models.custom_answer import CustomAnswer
from app.services import ai_boost, allowance
from app.services import answer_suggest as svc
from app.services.answer_suggest import Asked, Item, Pick

URL = "/v1/answers/suggest"


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    answers_api._limiter.reset()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


class FakeAsk:
    """Stands in for ``ai_boost.ask``: records what was asked, answers from
    a script (a dict, or None for a failure)."""

    def __init__(self, answer=None):
        self.answer = answer
        self.calls: list[tuple[str, list[dict]]] = []

    async def __call__(self, user, helper, messages, schema, **_kw):
        self.calls.append((helper, messages))
        if not ai_boost.is_on(user):
            return None
        return None if self.answer is None else schema.model_validate(self.answer)

    @property
    def prompt(self) -> str:
        return "\n".join(m["content"] for _, ms in self.calls for m in ms)

    @property
    def sent(self) -> str:
        """What was sent about the user and the page (the rules aside)."""
        return "\n".join(
            m["content"] for _, ms in self.calls for m in ms if m["role"] == "user"
        )


@pytest.fixture
def fake(monkeypatch):
    def make(answer=None) -> FakeAsk:
        f = FakeAsk(answer)
        monkeypatch.setattr(ai_boost, "ask", f)
        return f

    return make


@pytest_asyncio.fixture
async def on(db_session, test_user):
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


async def _keep(db, user_id, key, question, answer, options=None, source=None):
    db.add(
        CustomAnswer(
            user_id=user_id,
            question_key=key,
            question_text=question,
            answer=answer,
            options=options,
            source=source,
        )
    )
    await db.commit()


async def _everyday(db, user_id):
    """Three everyday kept answers; sorted by key they are A1, A2, A3."""
    await _keep(
        db,
        user_id,
        "are you willing to travel",
        "Are you willing to travel?",
        "Yes",
        ["Yes", "No"],
    )
    await _keep(
        db,
        user_id,
        "do you have a forklift certificate",
        "Do you have a forklift certificate?",
        "No",
        ["Yes", "No"],
    )
    await _keep(
        db,
        user_id,
        "which shift do you prefer",
        "Which shift do you prefer?",
        "Day shift",
    )


def _q(id_, question, options=(), widget="radio"):
    return {"id": id_, "question": question, "options": list(options), "widget": widget}


def _pick(id_, source, answer, confidence="high"):
    return {"id": id_, "source": source, "answer": answer, "confidence": confidence}


# --------------------------------------------------------------------------- #
# Through the route
# --------------------------------------------------------------------------- #
async def test_off_is_an_empty_answer_and_no_call(client, db_session, test_user, fake):
    await _everyday(db_session, test_user.id)
    f = fake({"picks": [_pick("q1", "A1", "Yes")]})
    res = await client.post(URL, json={"questions": [_q("f1", "Willing to travel?")]})
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "off", "suggestions": []}
    assert f.calls == []


async def test_grounded_suggestion_passes(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    f = fake(
        {
            "picks": [
                _pick("q1", "A1", "yes"),  # the page's choice, any case
                _pick("q2", "A3", "Day shift"),
            ]
        }
    )
    res = await client.post(
        URL,
        json={
            "host": "jobs.example.com",
            "questions": [
                _q("f7", "Can you travel for work?", ["Yes", "No"]),
                _q("f9", "Preferred shift", widget="text"),
            ],
        },
    )
    body = res.json()
    assert body["available"] is True and body["reason"] is None
    assert body["suggestions"] == [
        {
            "id": "f7",
            "answer": "Yes",
            "from_question": "Are you willing to travel?",
            "from_answer": "Yes",
            "source": "answer",
            "confidence": "high",
        },
        {
            "id": "f9",
            "answer": "Day shift",
            "from_question": "Which shift do you prefer?",
            "from_answer": "Day shift",
            "source": "answer",
            "confidence": "high",
        },
    ]
    # One call for the whole step; the page's ids and host never reach the AI.
    assert [h for h, _ in f.calls] == ["suggest"]
    assert "f7" not in f.sent and "jobs.example.com" not in f.sent
    assert "q1: Can you travel for work? | choices: Yes ; No" in f.sent
    assert "A1. Q: Are you willing to travel? | A: Yes | choices: Yes ; No" in f.sent


async def test_hallucinated_option_and_missing_item_are_dropped(
    client, db_session, on, fake
):
    await _everyday(db_session, on.id)
    fake(
        {
            "picks": [
                _pick("q1", "A1", "Sometimes"),  # not one of the page's choices
                _pick("q2", "A9", "Yes"),  # an item the AI was never given
                _pick("q3", "A3", "Day shifts, mostly"),  # reworded: typed box
                _pick("q9", "A1", "Yes"),  # a question never asked
                _pick("q4", "none", "Yes"),  # no item at all
            ]
        }
    )
    res = await client.post(
        URL,
        json={
            "questions": [
                _q("a", "Can you travel for work?", ["Yes", "No"]),
                _q("b", "Do you hold a forklift card?", ["Yes", "No"]),
                _q("c", "Preferred shift", widget="text"),
                _q("d", "Can you work weekends?", ["Yes", "No"]),
            ]
        },
    )
    assert res.json() == {"available": True, "reason": None, "suggestions": []}


async def test_personal_questions_never_reach_the_ai(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    f = fake({"picks": [_pick("q1", "A1", "Yes")]})
    res = await client.post(
        URL,
        json={
            "questions": [
                _q("v", "Are you a protected veteran?", ["Yes", "No"]),
                _q("s", "Will you require sponsorship?", ["Yes", "No"]),
                _q("p", "Desired salary", widget="text"),
                _q("n", "Social Security Number", widget="text"),
                _q("c", "Enter the verification code", widget="text"),
                _q("g", "Signature", widget="text"),
                _q("d", "Date", widget="text"),
                _q("x", "Please select", ["Male", "Female", "Decline"]),
                _q("b", "Which band?", ["$20-$25", "$25-$30"]),
                _q("ok", "Can you travel for work?", ["Yes", "No"]),
            ]
        },
    )
    assert [s["id"] for s in res.json()["suggestions"]] == ["ok"]
    for word in (
        "veteran",
        "sponsorship",
        "salary",
        "Social Security",
        "verification code",
        "Signature",
        "Male",
        "$20",
    ):
        assert word.lower() not in f.sent.lower(), word
    # Only the everyday one was asked, as q1.
    assert "q1: Can you travel for work?" in f.sent and "q2:" not in f.sent


async def test_only_personal_questions_make_no_call(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    f = fake({"picks": []})
    res = await client.post(
        URL, json={"questions": [_q("v", "Veteran status", ["Yes", "No"])]}
    )
    assert res.json() == {"available": True, "reason": "private", "suggestions": []}
    assert f.calls == []


async def test_personal_kept_answers_never_reach_the_ai(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    uid = on.id
    await _keep(db_session, uid, "@sensitive_veteran", "Veteran status", "Zeta-vet")
    await _keep(db_session, uid, "@own:do you need a visa", "Need a visa?", "Zeta-own")
    await _keep(db_session, uid, "@requires_sponsorship", "Sponsorship", "Zeta-legal")
    await _keep(db_session, uid, "@authorized_to_work", "Authorized?", "Zeta-auth")
    await _keep(db_session, uid, "@desired_salary", "Expected pay", "Zeta-pay")
    await _keep(db_session, uid, "what pay do you expect", "Pay?", "Zeta-pay2")
    await _keep(db_session, uid, "acme.example|shift", "Shift here?", "Zeta-site")
    await _keep(db_session, uid, "essay|why us", "Why us?", "Zeta-essay")
    await _keep(db_session, uid, "long one", "Tell us more", "Zeta-long " * 40)
    await _keep(db_session, uid, "enter the code", "Enter the code", "Zeta-code")
    await _keep(db_session, uid, "do you have a disability", "Disability?", "Zeta-dis")
    await _keep(db_session, uid, "ever convicted", "Ever convicted?", "Zeta-crime")
    db_session.add(
        ApplicationProfile(
            user_id=uid,
            first_name="Robin",
            last_name="Vale",
            phone="555-010-2345",
            address_line1="12 Fern Road",
            city="Maplewood",
            state="OR",
            authorized_to_work=True,
            requires_sponsorship=False,
            over_18=True,
            citizen=True,
            desired_salary=71234,
            willing_to_relocate=False,
            sensitive_answers={"gender": {"on": True, "choices": ["Zeta-gender"]}},
        )
    )
    await db_session.commit()
    f = fake({"picks": []})
    await client.post(URL, json={"questions": [_q("a", "Can you travel?", ["Yes"])]})
    assert f.calls
    assert "Zeta" not in f.sent
    for private in ("Robin", "Vale", "555-010", "Fern Road", "71234", "Authorized"):
        assert private not in f.sent, private
    # The everyday facts are there.
    assert "P1. Willing to relocate: No" in f.sent
    assert "City: Maplewood" in f.sent


async def test_nothing_kept_means_no_call(client, on, fake):
    f = fake({"picks": [_pick("q1", "A1", "Yes")]})
    res = await client.post(URL, json={"questions": [_q("a", "Can you travel?")]})
    assert res.json() == {
        "available": True,
        "reason": "nothing_known",
        "suggestions": [],
    }
    assert f.calls == []


async def test_a_failure_is_an_empty_answer(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    fake(None)
    res = await client.post(URL, json={"questions": [_q("a", "Can you travel?")]})
    assert res.status_code == 200
    assert res.json() == {
        "available": False,
        "reason": "unavailable",
        "suggestions": [],
    }


@pytest.mark.parametrize(
    "body",
    [
        {"questions": []},
        {"questions": [_q(str(i), "Can you travel?") for i in range(21)]},
        {"questions": [_q("a", "x" * 501)]},
        {"questions": [_q("a", "Can you travel?", ["y"] * 41)]},
        {"questions": [_q("a", "Can you travel?", ["y" * 121])]},
        {"questions": [_q("a", "")]},
        {"questions": [_q("a", "Can you travel?")], "extra": 1},
        {"questions": [_q("a", "Can you travel?") | {"value": "x"}]},
    ],
)
async def test_request_bounds(client, on, fake, body):
    f = fake({"picks": []})
    assert (await client.post(URL, json=body)).status_code == 422
    assert f.calls == []


# --------------------------------------------------------------------------- #
# Through the real Smart boost door: one call, the cache, the cap
# --------------------------------------------------------------------------- #
@pytest.fixture
def real_door(engine, monkeypatch):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    calls: list[dict] = []

    def use(content: dict) -> list[dict]:
        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(json.loads(request.content))
            msg = {"role": "assistant", "content": json.dumps(content)}
            return httpx.Response(200, json={"choices": [{"message": msg}]})

        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
        return calls

    return use


async def test_one_call_cached_then_over_the_cap(
    client, db_session, on, real_door, monkeypatch
):
    await _everyday(db_session, on.id)
    calls = real_door({"picks": [_pick("q1", "A1", "Yes")]})
    body = {"questions": [_q("a", "Can you travel for work?", ["Yes", "No"])]}
    first = (await client.post(URL, json=body)).json()
    again = (await client.post(URL, json=body)).json()
    assert first == again and [s["answer"] for s in first["suggestions"]] == ["Yes"]
    assert len(calls) == 1  # the same step again: from the cache
    # Over today's cap: an empty answer, no call, no error.
    monkeypatch.setitem(allowance.DEFAULTS, "boost_suggest", 1)
    await db_session.execute(delete(AiCache))
    await db_session.commit()
    res = await client.post(URL, json=body)
    assert res.status_code == 200
    assert res.json() == {
        "available": False,
        "reason": "unavailable",
        "suggestions": [],
    }
    assert len(calls) == 1


def test_the_allowance_is_60_a_day():
    assert allowance.DEFAULTS["boost_suggest"] == 60
    assert "boost_suggest" in allowance.BOOST_KINDS
    assert ai_boost.HELPERS["suggest"] == "boost_suggest"


# --------------------------------------------------------------------------- #
# The safety net, rule by rule (pure)
# --------------------------------------------------------------------------- #
ITEMS = {
    "A1": Item("A1", "answer", "Are you willing to travel?", "Yes", ("Yes", "No")),
    "A2": Item("A2", "answer", "Which shift do you prefer?", "Day shift"),
    "P1": Item("P1", "profile", "Willing to relocate", "No"),
}
ASKED = {
    "q1": Asked("f1", "Travel OK?", ("Yes, up to 25%", "No")),
    "q2": Asked("f2", "Preferred shift"),
    "q3": Asked("f3", "Open to moving?", ("Yes", "No")),
}


def _kept(*picks):
    return svc.keep_picks([Pick(**p) for p in picks], ASKED, ITEMS)


def test_a_choice_must_be_the_pages_own():
    assert _kept(_pick("q1", "A1", "Yes")) == []  # the page has no plain "Yes"
    (s,) = _kept(_pick("q1", "A1", "  yes, UP to 25% "))
    assert s.answer == "Yes, up to 25%" and s.id == "f1"
    # Worded differently from the kept answer: never "high".
    assert s.confidence == "medium"


def test_a_yes_never_becomes_a_no():
    assert _kept(_pick("q1", "A1", "No")) == []
    assert _kept(_pick("q3", "P1", "Yes")) == []
    (s,) = _kept(_pick("q3", "P1", "No"))
    assert s.source == "profile" and s.from_question == "Willing to relocate"
    assert s.confidence == "high"


def test_typed_boxes_get_the_kept_answer_word_for_word():
    assert _kept(_pick("q2", "A2", "Day shift, or nights")) == []
    assert _kept(_pick("q2", "A1", "Day shift")) == []  # not what A1 says
    (s,) = _kept(_pick("q2", "A2", "day  SHIFT"))
    assert s.answer == "Day shift"  # the user's own words, as kept


def test_the_ai_never_grants_itself_high():
    (s,) = _kept(_pick("q2", "A2", "Day shift", "certain"))
    assert s.confidence == "medium"


def test_one_suggestion_a_question_the_first_that_passes():
    out = _kept(
        _pick("q3", "A9", "Yes"), _pick("q3", "P1", "No"), _pick("q3", "A1", "Yes")
    )
    assert [(s.id, s.answer) for s in out] == [("f3", "No")]


@pytest.mark.parametrize(
    "question,options",
    [
        ("Are you a protected veteran?", ()),
        ("Do you have a disability?", ()),
        ("Gender", ()),
        ("Are you legally authorized to work in the country?", ()),
        ("Will you now or in the future require sponsorship?", ()),
        ("Have you ever been convicted of a felony?", ()),
        ("Desired salary", ()),
        ("What is your expected hourly rate?", ()),
        ("How much did you earn in your last job?", ()),
        ("Social Security Number", ()),
        ("Driver's license number", ()),
        ("Employee ID number", ()),
        ("Password", ()),
        ("Enter the 6-digit code sent to your phone", ()),
        ("Signature", ()),
        ("Type your initials", ()),
        ("Today's date", ()),
        ("Date signed", ()),
        ("Date", ()),
        ("I agree to the terms and conditions", ()),
        ("Are you at least 18 years of age?", ()),
        ("Date of birth", ()),
        ("Please select", ("Male", "Female", "Non-binary")),
        ("Choose one", ("$40,000 - $50,000", "$50,000 - $60,000")),
        ("", ()),
    ],
)
def test_never_suggested(question, options):
    assert svc.never_suggested(question, options)


@pytest.mark.parametrize(
    "question,options",
    [
        ("Can you travel for work?", ("Yes", "No")),
        ("Which shift do you prefer?", ("Day", "Night")),
        ("How did you hear about this job?", ("Job board", "A friend")),
        ("When can you start?", ()),
        ("Are you willing to relocate?", ("Yes", "No")),
        ("Do you have a forklift certificate?", ("Yes", "No")),
    ],
)
def test_everyday_questions_may_be_suggested(question, options):
    assert not svc.never_suggested(question, options)
