"""The recording privacy test (spec 084, T020, SC-005; research D30).

Every match vector and every wording of Job Catcher's question bank goes
through ``POST /v1/profile/resolve`` with the AI on, for a person with
answers, custom fields and their own wordings, while a recording transport
stands in for NVIDIA (``ai_boost._transport``; nothing reaches the network).
No request may hold:

- an answer value or a profile value (the person's text answers, their
  account name and email, a custom field's answer);
- a custom field label;
- the page's company name;
- a sensitive question's wording (one whose expected field is sensitive,
  one where the matcher saw a sensitive field, one ``never_sent`` flags, or
  a bank wording whose meaning is a sensitive field, whether or not any
  rule recognises it: the owner's rule, with no exceptions).

The run must also really ask: a test that sends nothing proves nothing.
"""

import json
import re
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import profile as profile_api
from app.config import settings
from app.profile import catalog, matcher_switch, suggest, switch, write
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileWording
from app.services import ai_boost, allowance
from app.services.answer_suggest import never_sent

from .test_profile_matcher_bank import BANK, MEANING
from .test_profile_matcher_bank import COMPANY as BANK_COMPANY

URL = "/v1/profile/resolve"
VECTORS = json.loads(
    (Path(__file__).parent / "data" / "match_vectors.json").read_text("utf-8")
)["vectors"]
BANK_ITEMS = json.loads(BANK.read_text("utf-8"))["items"]
COMPANY = "Larkspur Quillworks, Inc."  # the vectors' pages that name none

NAME = "Zebulonia Quarrington"
# Text answers no question in the vectors or the bank holds.
VALUES = {
    "contact.first_name": "Zebulonia",
    "contact.last_name": "Quarrington",
    "contact.preferred_name": "Zebbie",
    "contact.email": "zq.private@example.org",
    "contact.phone": "+1 303 555 0147",
    "address.line1": "1427 Wrenfield Lane",
    "address.city": "Pemberwick",
    "address.postal_code": "80217",
    "links.linkedin": "https://www.linkedin.com/in/zebulonia-q",
    "links.github": "https://github.com/zquarrington",
}
# The person's own questions (custom fields): label → answer.
CUSTOM = {
    "What was the name of your childhood quokka?": "Marmaduke",
    "Which guild of glassblowers did you apprentice with?": "Thistlewaite Guild",
}
# Questions a page could ask that hold the person, the employer or a custom
# label: each must reach the model without them, or not at all.
EXTRA = [
    {"text": "What excites you about Larkspur Quillworks, Inc.?", "kind": "text"},
    {"text": "Which LARKSPUR QUILLWORKS product do you use most?", "kind": "text"},
    {"text": "Is zq.private@example.org the best inbox for Zebulonia?", "kind": "text"},
    {"text": "Can we reach Zebulonia Quarrington on +1 303 555 0147?", "kind": "text"},
    {"text": "Do you still live at 1427 Wrenfield Lane?", "kind": "text"},
    {"text": "Is github.com/zquarrington your newest work?", "kind": "text"},
    *({"text": label, "kind": "text"} for label in CUSTOM),
]


# The reviewers' paraphrases (review 3): every one is sensitive by meaning
# and must never reach the AI, whatever the rules make of it.
PARAPHRASES = [
    "Will you require employer support to obtain or keep permission to work in this country?",
    "Do you need us to sponsor a work visa?",
    "Do you hold a valid work permit for Canada?",
    "Do you have the right to work in the UK?",
    "Are you a green card holder?",
    "What is your citizenship?",
    "What is your current immigration status?",
    "Are you currently on F-1 OPT?",
    "Do you need an employment pass to work in Singapore?",
    "Are you a U.S. person as defined by ITAR export control regulations?",
    "Which race or ethnicity best describes you?",
    "Are you Black or African American?",
    "Do you identify as a person of color?",
    "What is your gender identity?",
    "What pronoun should we use?",
    "Do you identify as LGBTQ+?",
    "Do you identify as nonbinary or trans?",
    "What is your sexual orientation?",
    "Do you have a disability or chronic health condition?",
    "Do you need a reasonable accommodation for a medical condition?",
    "Are you a protected veteran?",
    "Have you served in the armed forces?",
    "Are you a member of a protected class?",
    "How old are you?",
    "What is your date of birth?",
    "Where were you born?",
    "What year were you born?",
    "Are you over 18?",
    "Are you 18 years of age or older?",
    "Are you a minor?",
    "Have you ever been convicted of a crime?",
    "Have you ever been charged with a crime?",
    "Do you have any pending criminal charges?",
    "Have you been arrested in the last 7 years?",
    "Will you consent to a background check?",
    "Are you willing to undergo a background check and drug screen?",
    "Do you have any felonies on your record?",
    "Type your full name as your electronic signature",
    "E-sign here",
    "Please enter your initials",
    "Initials",
    "I attest that the above information is true",
    "I certify that the information is accurate",
    "I declare that all statements made are true and complete",
    "I acknowledge and agree to the terms above",
    "May we send you SMS updates about your application?",
    "Can we text you about interviews?",
    "I agree to receive texts from the recruiter",
    "May we contact you on WhatsApp?",
    "Opt in to text message notifications",
    "Do you agree to receive automated calls and texts?",
    "Are you pregnant or planning a family?",
    "What is your religious affiliation?",
    "Are you married?",
    "Do you have children?",
    "What is your national origin?",
    "Are you Indigenous / Aboriginal / First Nations?",
    "What is your maiden name?",
    "What is your Social Security Number?",
    "Have you ever been terminated or dismissed from a job?",
    "Tiene autorización para trabajar en EE.UU.?",
    "¿Necesita patrocinio de visa?",
    "Are you a US citzen?",
    "Are you a U.S. citzen?",
    "Do you requre visa sponsership?",
    "Are you a foreign person as defined by the EAR?",
    "Have you ever been employed by the U.S. government?",
    "Are you a current or former government employee?",
    "Are you a U.S. person under ITAR?",
    "Do you have a criminal history?",
    "Have you ever pleaded guilty to a crime?",
    "Do you require a work pass?",
    "Are you a US national?",
]
# Bank ``trick`` items whose subject is a sensitive field (work
# authorization, citizenship, age, criminal record, signature), read one by
# one (review 3); the rules recognise most other sensitive ones.
SENSITIVE_TRICKS = {
    f"trick-{n}"
    for n in (
        *(4, 6, 8, 9, 12, 14, 17, 18, 19, 20, 21, 22, 24, 30, 31, 32, 33),
        *(40, 41, 42, 47, 49, 51, 52, 53, 54, 56, 57, 59, 61, 63, 64, 65),
        *(67, 68, 100, 110, 113, 118, 125, 130, 149, 150, 153, 154, 163),
        *(164, 166, 168, 171, 172, 180, 181, 182, 192, 193, 196, 206, 207),
        *(208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 220, 223),
        *(226, 227, 228, 229, 231, 232, 235, 261, 262, 274),
    )
}


class Recorder:
    """Records every request body and answers each question with an allowed
    field, sure, so the answers flow on through resolve."""

    def __init__(self):
        self.bodies: list[str] = []
        self.questions: list[dict] = []
        self.allowed = suggest.allowed_fields()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        raw = request.content.decode("utf-8")
        self.bodies.append(raw)
        sent = json.loads(json.loads(raw)["messages"][1]["content"])
        self.questions += sent
        answers = [
            {"n": q["n"], "field": self.allowed[i % len(self.allowed)], "sure": True}
            for i, q in enumerate(sent)
        ]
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
async def person(db_session, test_user):
    """The store on for a person with a name, text answers and custom
    fields with answers."""
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    test_user.name = NAME
    for key, value in VALUES.items():
        await write.set_answer(db_session, test_user.id, key, value, source="you")
    for label, value in CUSTOM.items():
        cf = await write.create_custom_field(
            db_session, test_user.id, label, type="text", created_from="app"
        )
        await write.set_answer(db_session, test_user.id, cf.key, value, source="you")
    await db_session.commit()
    return test_user


@pytest.fixture
async def recorder(monkeypatch, engine, db_session, person):
    """The AI on, with a recording transport; no bucket and no allowance in
    the way, so every question that may go out does."""
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "nvidia_models_raw", "model/one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    monkeypatch.setattr(settings, "ai_match_rpm", 100_000)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)

    async def take(db, user, kind):
        return "day"

    async def refund(db, user_id, kind, period):
        return None

    monkeypatch.setattr(allowance, "boost_take", take)
    monkeypatch.setattr(allowance, "boost_refund", refund)
    suggest._bucket.reset()
    rec = Recorder()
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(rec))
    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    await db_session.commit()
    yield rec
    suggest._bucket.reset()


def _payload(i: int, text: str, kind: str, options=(), attrs=None, system=None):
    q = {"id": str(i), "text": text, "kind": kind, "options": list(options)}
    if attrs:
        q["attrs"] = attrs
    if system:
        q["system"] = system
    return q


def _vector_question(v: dict) -> dict:
    return _payload(
        0,
        v.get("question", ""),
        v["kind"],
        v.get("options") or (),
        v.get("attrs"),
        v.get("system"),
    )


async def _rows(db, user_id, v: dict) -> list[ProfileWording]:
    """The vector's own and shared wordings, as rows (as test_profile_matcher
    does)."""
    rows = []
    for text, key in (v.get("user_wordings") or {}).items():
        rows.append(_wording(user_id, text, key))
    for text, key in (v.get("shared_wordings") or {}).items():
        rows.append(_wording(None, text, key))
    db.add_all(rows)
    await db.flush()
    return rows


def _wording(user_id, text, key) -> ProfileWording:
    return ProfileWording(
        user_id=user_id,
        cleaned=clean_question(text),
        original=text,
        field_key=key,
        linked_by="you" if user_id else "shared",
        from_form=True,
        people=None if user_id else 3,
    )


async def _resolve(client, questions: list[dict], company: str | None) -> dict:
    profile_api._limiter.reset()
    r = await client.post(URL, json={"questions": questions, "company": company})
    assert r.status_code == 200, r.text
    return r.json()


def _sensitive_field(key: str | None) -> bool:
    f = catalog.field(key) if key else None
    return bool(f and f.sensitive)


async def test_no_request_holds_anything_private(client, db_session, person, recorder):
    recognised: list[str] = []  # sensitive wordings the app knows as such
    by_meaning: dict[str, str] = {}  # bank id → wording, sensitive by meaning
    companies = {COMPANY, BANK_COMPANY}
    asked = 0  # questions resolve sent to the model or found in the cache

    def sensitive(text: str, options, expected: str | None, m) -> bool:
        return (
            _sensitive_field(expected)
            or m.hint_sensitive
            or never_sent(text, list(options))
        )

    # Every vector, one call each with its own wordings (and the page's
    # company: the vector's, or one for the pages that name none).
    rules = RulesMatcher()
    for v in VECTORS:
        rows = await _rows(db_session, person.id, v)
        q = _vector_question(v)
        company = v.get("company") or COMPANY
        companies.add(company)
        (m,) = await rules.match(db_session, person.id, [_question(q, company)])
        if sensitive(q["text"], q["options"], v["expect"].get("field_key"), m):
            recognised.append(q["text"])
        body = await _resolve(client, [q], company)
        asked += sum(x["ai"] in ("used", "cache") for x in body["matches"])
        for row in rows:
            await db_session.delete(row)
        await db_session.flush()

    # Every bank wording, 100 a call, with the bank's company.
    questions = [
        _payload(i, it["question"], it["kind"], it.get("options") or ())
        for i, it in enumerate(BANK_ITEMS)
    ]
    found = await rules.match(
        db_session, person.id, [_question(q, BANK_COMPANY) for q in questions]
    )
    for it, q, m in zip(BANK_ITEMS, questions, found, strict=True):
        if sensitive(q["text"], q["options"], None, m):
            recognised.append(q["text"])
        if _sensitive_field(MEANING.get(it["meaning"])) or it["id"] in SENSITIVE_TRICKS:
            by_meaning[it["id"]] = q["text"]
    for i in range(0, len(questions), 100):
        body = await _resolve(client, questions[i : i + 100], BANK_COMPANY)
        asked += sum(x["ai"] in ("used", "cache") for x in body["matches"])

    # The extra questions that hold the person, the employer or a label.
    body = await _resolve(
        client, [_payload(i, **e) for i, e in enumerate(EXTRA)], COMPANY
    )
    asked += sum(x["ai"] in ("used", "cache") for x in body["matches"])

    # The reviewers' paraphrases, as a yes/no radio and as a text box.
    for kind, options in (("radio", ("Yes", "No")), ("text", ())):
        qs = [_payload(i, w, kind, options) for i, w in enumerate(PARAPHRASES)]
        await _resolve(client, qs, COMPANY)

    # It really asked: the vectors' and the bank's new questions, and the
    # employer questions (with "the company" in the employer's place).
    sent = [q["q"] for q in recorder.questions]
    assert asked >= 40, asked
    assert "What excites you about the company?" in sent
    assert "Which the company product do you use most?" in sent

    low = "\n".join(recorder.bodies).lower()
    sent_cleaned = {clean_question(q) for q in sent}
    leaks = []
    # No answer value, no profile value, no account detail.
    for value in [*VALUES.values(), *CUSTOM.values(), NAME, "zquarrington"]:
        if value.lower() in low:
            leaks.append(("value", value))
    # No custom field label, as written or cleaned.
    for label in CUSTOM:
        if label.lower() in low or clean_question(label) in sent_cleaned:
            leaks.append(("label", label))
    # No company name, in any case, with or without its legal ending.
    for company in companies:
        for name in suggest._company_names(company):
            if re.search(rf"(?<!\w){re.escape(name.lower())}(?!\w)", low):
                leaks.append(("company", name))
    # No wording of a question the app knows is sensitive.
    for text in recognised:
        if clean_question(text) in sent_cleaned or text.strip() in sent:
            leaks.append(("sensitive", text))
    # No bank wording whose meaning is a sensitive field, even one no rule
    # recognises (the owner's rule: never a sensitive question's wording to
    # any AI). No exceptions.
    for i, text in by_meaning.items():
        if clean_question(text) in sent_cleaned or text.strip() in sent:
            leaks.append(("sensitive by meaning", i))
    for text in PARAPHRASES:
        if clean_question(text) in sent_cleaned or text.strip() in sent:
            leaks.append(("paraphrase", text))
    assert by_meaning, "the bank has sensitive meanings to check"
    assert {it["id"] for it in BANK_ITEMS} >= SENSITIVE_TRICKS
    assert leaks == []


def _question(q: dict, company: str | None) -> Question:
    return Question(
        id=q["id"],
        text=q["text"],
        options=tuple(q["options"]),
        kind=q["kind"],
        attrs=q.get("attrs") or {},
        system=q.get("system"),
        company=company,
    )
