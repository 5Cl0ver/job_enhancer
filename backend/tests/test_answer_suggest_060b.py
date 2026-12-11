"""Quick-card suggestions (spec 060 B), retired in 071 C: POST /v1/answers/suggest.

The owner's rule (071 C): an AI sees only a sealed packet per fill — the
page's open questions, this job's résumé and its posting — never the user's
earlier questions. So the suggestion call is gone: the route always answers
``off`` and nothing reaches any AI, whatever is kept and whatever the switch
says. What stays and is tested here is ``never_sent``, the never-list every
AI pass uses (fill_assist checks it again on the server). Invented questions.
"""

import json

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import answers as answers_api
from app.config import settings
from app.models.custom_answer import CustomAnswer
from app.services import ai_boost
from app.services import answer_suggest as svc

URL = "/v1/answers/suggest"
OFF = {"available": False, "reason": "off", "suggestions": []}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    answers_api._limiter.reset()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


@pytest_asyncio.fixture
async def on(db_session, test_user):
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


@pytest.fixture
def wire(engine, monkeypatch):
    """Everything that would go to NVIDIA (nothing should)."""
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    calls: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(json.loads(request.content))
        msg = {"role": "assistant", "content": json.dumps({"matches": []})}
        return httpx.Response(200, json={"choices": [{"message": msg}]})

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
    return calls


def _q(id_, question, options=(), widget="radio"):
    return {"id": id_, "question": question, "options": list(options), "widget": widget}


async def test_always_off_and_no_call_even_with_smart_boost_on(
    client, db_session, on, wire
):
    db_session.add(
        CustomAnswer(
            user_id=on.id,
            question_key="are you willing to travel",
            question_text="Are you willing to travel?",
            answer="Zeta-yes",
        )
    )
    await db_session.commit()
    res = await client.post(
        URL, json={"questions": [_q("f1", "Can you travel for work?", ["Yes"])]}
    )
    assert res.status_code == 200
    assert res.json() == OFF
    assert wire == []


async def test_off_when_the_switch_is_off(client, test_user, wire):
    res = await client.post(URL, json={"questions": [_q("f1", "Travel?")]})
    assert res.json() == OFF
    assert wire == []


def test_no_suggest_helper_is_left():
    # The retired call can't come back through Smart boost by accident.
    assert "suggest" not in ai_boost.HELPERS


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
async def test_request_bounds(client, on, wire, body):
    assert (await client.post(URL, json=body)).status_code == 422
    assert wire == []


# --------------------------------------------------------------------------- #
# The never-list
# --------------------------------------------------------------------------- #
# Questions of the user's that must never reach an AI, however asked.
PERSONAL_KEPT = [
    "How much are you looking to make?",
    "Have you served in the Army, Navy or another uniformed service?",
    "What are your pronouns?",
    "Have you ever pleaded guilty to or been convicted of a crime?",
    "Do you hold a green card?",
    "Are you fully vaccinated?",
    "Last 4 digits of your SSN",
    "What year were you born?",
    "What is your nationality?",
    "Are you a permanent resident?",
    "Are you currently on probation?",
    "What is your current CTC?",
    "What is your expected remuneration?",
    "What income do you need?",
    "Do you have a competing offer?",
    "What hourly rate do you want?",
    "Passport number",
    "Driver's license number",
    "How old are you?",
    "Do you smoke?",
    "Can you pass a drug test?",
    "Do you have any medical conditions?",
    "What is your faith?",
    "Are you a union member?",
    "Are you married?",
    "Do you have children?",
    "Are you pregnant?",
    "What is your ethnicity?",
    "Do you identify as Caucasian?",
    "Are you of African descent?",
    "Are you Native or Indigenous?",
    "Are you a person of colour?",
    "Are you Hispanic or Latino?",
    "What is your gender?",
    "What is your sexual orientation?",
    "Do you need an accommodation?",
    "Do you have a disability?",
]


@pytest.mark.parametrize("question", PERSONAL_KEPT)
def test_personal_questions_are_never_sent(question):
    assert svc.never_sent(question)


@pytest.mark.parametrize(
    "question,options",
    [
        ("Are you a protected veteran?", ()),
        ("Are you legally authorized to work in the country?", ()),
        ("Will you now or in the future require sponsorship?", ()),
        ("Have you ever been convicted of a felony?", ()),
        ("Desired salary", ()),
        ("How much did you earn in your last job?", ()),
        ("Social Security Number", ()),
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
        ("Pick one", ("Yes", "I prefer not to say")),
        ("", ()),
    ],
)
def test_never_sent(question, options):
    assert svc.never_sent(question, options)


@pytest.mark.parametrize(
    "question,options",
    [
        ("Can you travel for work?", ("Yes", "No")),
        ("Which shift do you prefer?", ("Day", "Night")),
        ("When can you start?", ()),
        ("Are you willing to relocate?", ("Yes", "No")),
        ("Do you have a forklift certificate?", ("Yes", "No")),
        ("How many years have you used spreadsheets?", ()),
        ("Do you have customer service experience?", ()),
    ],
)
def test_everyday_questions_may_be_sent(question, options):
    assert not svc.never_sent(question, options)
