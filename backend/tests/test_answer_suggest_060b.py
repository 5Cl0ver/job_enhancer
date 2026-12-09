"""Quick-card suggestions (spec 060 B): POST /v1/answers/suggest.

The AI only compares the WORDING of questions: the page's new questions and
the questions the user answered before. Tested here: no kept answer, choice
or profile value is ever in the prompt (a property test over a fixture of
answers, and the reviewer's leaked examples by name); personal questions —
the page's and the user's earlier ones — are never sent; a match counts only
when it names a question that was asked and an earlier question that was
listed; no answer comes back; off / over the cap / a failure is an empty
answer, never an error; the request's bounds. Every AI answer here is a fake:
nothing reaches NVIDIA. Invented questions and answers.
"""

import json
import random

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
from app.services.answer_suggest import Asked, Kept, Match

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
        """Everything sent: the rules and the questions."""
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


# Three everyday kept answers; sorted by key they are k1, k2, k3. Every answer
# and choice is a made-up word no question holds, so one in a prompt shows.
EVERYDAY = [
    (
        "are you willing to travel",
        "Are you willing to travel?",
        "Zeta-yes",
        ["Zeta-yes", "Zeta-no"],
    ),
    (
        "do you have a forklift certificate",
        "Do you have a forklift certificate?",
        "Zeta-none",
        ["Zeta-have", "Zeta-none"],
    ),
    ("which shift do you prefer", "Which shift do you prefer?", "Zeta-days", None),
]
EVERYDAY_SENT = (
    "Earlier questions:\n"
    "k1: Are you willing to travel?\n"
    "k2: Do you have a forklift certificate?\n"
    "k3: Which shift do you prefer?\n"
    "\n"
    "New questions:\n"
)


async def _everyday(db, user_id):
    for key, question, answer, options in EVERYDAY:
        await _keep(db, user_id, key, question, answer, options)


def _q(id_, question, options=(), widget="radio"):
    return {"id": id_, "question": question, "options": list(options), "widget": widget}


def _m(id_, ref):
    return {"id": id_, "ref": ref}


# --------------------------------------------------------------------------- #
# Through the route
# --------------------------------------------------------------------------- #
async def test_off_is_an_empty_answer_and_no_call(client, db_session, test_user, fake):
    await _everyday(db_session, test_user.id)
    f = fake({"matches": [_m("q1", "k1")]})
    res = await client.post(URL, json={"questions": [_q("f1", "Willing to travel?")]})
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "off", "suggestions": []}
    assert f.calls == []


async def test_a_match_names_the_earlier_question_and_no_answer(
    client, db_session, on, fake
):
    await _everyday(db_session, on.id)
    f = fake({"matches": [_m("q1", "k1"), _m("Q2", "K3")]})
    res = await client.post(
        URL,
        json={
            "host": "jobs.example.com",
            "questions": [
                _q("f7", "Can you travel for work?", ["Sure", "Never"]),
                _q("f9", "Preferred shift", widget="text"),
            ],
        },
    )
    body = res.json()
    assert body == {
        "available": True,
        "reason": None,
        "suggestions": [
            {
                "id": "f7",
                "from_ref": "are you willing to travel",
                "from_question": "Are you willing to travel?",
            },
            {
                "id": "f9",
                "from_ref": "which shift do you prefer",
                "from_question": "Which shift do you prefer?",
            },
        ],
    }
    assert "Zeta" not in json.dumps(body)  # no answer comes back
    # One call for the whole step. The exact text sent, all of it:
    assert [h for h, _ in f.calls] == ["suggest"]
    assert f.sent == (
        EVERYDAY_SENT + "q1: Can you travel for work?\nq2: Preferred shift"
    )
    # No answer, no choice (the user's or the page's), no id, no site.
    for never in ("Zeta", "Sure", "Never", "f7", "f9", "jobs.example.com"):
        assert never not in f.prompt, never


async def test_a_match_must_name_a_question_asked_and_one_listed(
    client, db_session, on, fake
):
    await _everyday(db_session, on.id)
    fake(
        {
            "matches": [
                _m("q1", "k9"),  # an earlier question never listed
                _m("q9", "k1"),  # a question never asked
                _m("q2", "none"),
                _m("q3", "k2"),
                _m("q3", "k1"),  # a second match for the same question
            ]
        }
    )
    res = await client.post(
        URL,
        json={
            "questions": [
                _q("a", "Can you travel for work?"),
                _q("b", "Can you work weekends?"),
                _q("c", "Got a forklift certificate?"),
            ]
        },
    )
    assert res.json()["suggestions"] == [
        {
            "id": "c",
            "from_ref": "do you have a forklift certificate",
            "from_question": "Do you have a forklift certificate?",
        }
    ]


async def test_personal_questions_never_reach_the_ai(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    f = fake({"matches": [_m("q1", "k1")]})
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
    # Only the everyday one was asked, as q1: nothing else of the page's.
    assert f.sent == EVERYDAY_SENT + "q1: Can you travel for work?"


async def test_only_personal_questions_make_no_call(client, db_session, on, fake):
    await _everyday(db_session, on.id)
    f = fake({"matches": []})
    res = await client.post(
        URL, json={"questions": [_q("v", "Veteran status", ["Yes", "No"])]}
    )
    assert res.json() == {"available": True, "reason": "private", "suggestions": []}
    assert f.calls == []


# The reviewer's leaked examples, and more of the kind: the user's own earlier
# questions that must never be listed, however they were keyed.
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


async def test_personal_kept_questions_and_no_answer_ever_reach_the_ai(
    client, db_session, on, fake
):
    await _everyday(db_session, on.id)
    uid = on.id
    for i, question in enumerate(PERSONAL_KEPT):
        await _keep(db_session, uid, f"plain key {i}", question, f"Zeta-p{i}")
    # Never listed by their key, whatever their words.
    await _keep(db_session, uid, "@sensitive_veteran", "Status one", "Zeta-vet")
    await _keep(db_session, uid, "@own:work on site", "Work on site?", "Zeta-own")
    await _keep(db_session, uid, "@requires_sponsorship", "Status two", "Zeta-leg")
    await _keep(db_session, uid, "@authorized_to_work", "Status three", "Zeta-auth")
    await _keep(db_session, uid, "@how_heard", "Where from?", "Zeta-heard")
    await _keep(db_session, uid, "@m:lift_weight#50", "Lift boxes?", "Zeta-lift")
    await _keep(db_session, uid, "acme.example|shift", "Shift here?", "Zeta-site")
    await _keep(db_session, uid, "essay|why us", "Why us?", "Zeta-essay")
    await _keep(db_session, uid, "tell us more", "Tell us more", "Zeta-long " * 40)
    await _keep(db_session, uid, "enter the code", "Enter the code", "Zeta-code")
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
            willing_to_relocate=False,
            desired_salary=71234,
            notice_period="Zeta-notice",
            sensitive_answers={"gender": {"on": True, "choices": ["Zeta-gender"]}},
        )
    )
    await db_session.commit()
    f = fake({"matches": []})
    await client.post(URL, json={"questions": [_q("a", "Can you travel?", ["Yes"])]})
    assert f.calls
    # Exactly the three everyday questions: nothing else of the user's.
    assert f.sent == EVERYDAY_SENT + "q1: Can you travel?"
    for question in PERSONAL_KEPT:
        assert question not in f.prompt, question
    # No answer of any kind, no profile value.
    for private in ("Zeta", "Robin", "Vale", "555-010", "Fern", "Maplewood", "71234"):
        assert private not in f.prompt, private


@pytest.mark.parametrize("seed", range(5))
async def test_no_kept_answer_value_is_ever_in_the_prompt(
    client, db_session, on, fake, seed
):
    """Property: whatever is kept, no answer and no choice is in the prompt."""
    rng = random.Random(seed)
    topics = ["weekends", "nights", "travel", "a van", "spreadsheets", "a forklift"]
    values = []
    for i in range(30):
        answer = f"ans{seed}x{i}-{rng.randrange(10**6)}"
        options = [f"opt{seed}x{i}-{n}" for n in range(rng.randrange(0, 4))]
        values += [answer, *options]
        prefix = rng.choice(["", "", "@", "essay|", "site.example|", "@own:"])
        topic = rng.choice(topics)
        await _keep(
            db_session,
            on.id,
            f"{prefix}question {seed} {i} about {topic}",
            f"Question {i}: how do you feel about {topic}?",
            answer,
            options or None,
        )
    f = fake({"matches": []})
    await client.post(
        URL,
        json={
            "questions": [
                _q("a", "Can you travel?", ["pageopt-one", "pageopt-two"]),
                _q("b", "Do you drive a van?"),
            ]
        },
    )
    assert f.calls
    for value in [*values, "pageopt"]:
        assert value not in f.prompt, value
    # And every line about the user is one of their questions, word for word.
    earlier = f.sent.split("\n\nNew questions:\n")[0].splitlines()[1:]
    assert earlier
    assert all(line.split(": ", 1)[1].startswith("Question ") for line in earlier)


async def test_nothing_kept_means_no_call(client, on, fake):
    f = fake({"matches": [_m("q1", "k1")]})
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
    f = fake({"matches": []})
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
    calls = real_door({"matches": [_m("q1", "k1")]})
    body = {"questions": [_q("a", "Can you travel for work?", ["Yes", "No"])]}
    first = (await client.post(URL, json=body)).json()
    again = (await client.post(URL, json=body)).json()
    assert first == again
    assert [s["from_ref"] for s in first["suggestions"]] == [
        "are you willing to travel"
    ]
    assert len(calls) == 1  # the same step again: from the cache
    # What really went over the wire holds no answer either.
    assert "Zeta" not in json.dumps(calls[0])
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
# Pure
# --------------------------------------------------------------------------- #
def test_keep_matches():
    asked = {"q1": Asked("f1", "Travel OK?"), "q2": Asked("f2", "Preferred shift")}
    kept = {"k1": Kept("k1", "willing to travel", "Are you willing to travel?")}
    out = svc.keep_matches(
        [
            Match(id="q2", ref="k7"),
            Match(id="q1", ref=" K1 "),
            Match(id="q1", ref="k1"),
            Match(id="q5", ref="k1"),
        ],
        asked,
        kept,
    )
    assert [(s.id, s.from_ref, s.from_question) for s in out] == [
        ("f1", "willing to travel", "Are you willing to travel?")
    ]


def test_the_prompt_is_only_questions():
    asked = [Asked("box-17", "Can you travel?", ("Opt-a", "Opt-b"), "select")]
    kept = [Kept("k1", "key one", "Are you willing to travel?")]
    system, user = svc.build_messages(asked, kept)
    assert user["content"] == (
        "Earlier questions:\nk1: Are you willing to travel?\n\n"
        "New questions:\nq1: Can you travel?"
    )
    assert "Do not answer any question" in system["content"]
    for never in ("box-17", "Opt-a", "key one", "select"):
        assert never not in system["content"] + user["content"]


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
