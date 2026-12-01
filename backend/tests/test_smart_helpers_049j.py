"""Smart boost helpers (spec 049 J): titles, a second look, answer drafts and
bullet rewords.

Each helper: off means no call and nothing shown; on shows a suggestion;
a failure shows nothing; caps hold; private questions are refused; a
reworded bullet with a new fact never gets through (property tests); the
second look never drops or re-scores a job; another person's things are
never reachable. Every AI answer here is a fake: nothing reaches NVIDIA.
Invented people, companies and places.
"""

import json
import random
import uuid
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import boost as boost_api
from app.config import settings
from app.models.ai_cache import AiCache
from app.models.application_profile import ApplicationProfile
from app.models.apply import ApplyRun
from app.models.custom_answer import CustomAnswer
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.scout import (
    BELOW_BAR,
    DRIVER_BOT,
    PICKED,
    RUN_DONE,
    RUN_RUNNING,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.services import ai_boost, allowance, boost_rules, smart_helpers
from app.services import resume_blocks as rb
from app.services import resume_builder as b
from app.services.bots import engine as bot_engine
from app.services.scout_results import list_findings
from app.services.scout_rules.score import SCORE_VERSION
from tests import field_people as fp
from tests.api.test_scout_tracks import _other_user
from tests.test_resume_builder_047b import RANKED
from tests.test_resume_builder_047b import _setup as builder_setup


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    boost_api._limiter.reset()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


class FakeAsk:
    """Stands in for ``ai_boost.ask``: records each helper asked and answers
    from a script (a dict, or None for a failure)."""

    def __init__(self, answers: dict | None = None):
        self.answers = answers or {}
        self.calls: list[tuple[str, list[dict]]] = []

    async def __call__(self, user, helper, messages, schema, **_kw):
        self.calls.append((helper, messages))
        if not ai_boost.is_on(user):
            return None
        out = self.answers.get(helper)
        if callable(out):
            out = out(messages)
        return None if out is None else schema.model_validate(out)

    @property
    def helpers(self) -> list[str]:
        return [h for h, _ in self.calls]


@pytest.fixture
def fake(monkeypatch):
    def make(answers: dict | None = None) -> FakeAsk:
        f = FakeAsk(answers)
        monkeypatch.setattr(ai_boost, "ask", f)
        return f

    return make


@pytest_asyncio.fixture
async def on(db_session, test_user):
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


async def _nurse(db, user_id):
    db.add(
        Resume(
            id=uuid.uuid4(),
            user_id=user_id,
            filename="dana.pdf",
            mime_type="application/pdf",
            file_size_bytes=10,
            extracted_text=fp.NURSE_TEXT,
            is_active=True,
            is_master=True,
            parsed_history={"work": fp.NURSE_WORK},
        )
    )
    await db.commit()


# --------------------------------------------------------------------------- #
# 1. Titles I'd be good at
# --------------------------------------------------------------------------- #
TITLE_IDEAS = {
    "titles": [
        {"title": "Case Manager", "why": "Patient education and care plans"},
        {"title": "Nurse Practitioner", "why": "Next step"},  # licensed: never
        {"title": "registered nurse", "why": "Already a rule idea"},  # repeat
        {"title": "Case  Manager.", "why": "Twice"},  # repeat of the first
    ]
}


async def test_titles_off_makes_no_call(client, db_session, test_user, fake):
    await _nurse(db_session, test_user.id)
    f = fake({"titles": TITLE_IDEAS})
    res = await client.post("/v1/boost/titles", json={})
    assert res.status_code == 200
    assert res.json() == {"available": False, "titles": [], "reason": "off"}
    assert f.calls == []


async def test_titles_on_adds_new_allowed_ones(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    f = fake({"titles": TITLE_IDEAS})
    res = await client.post("/v1/boost/titles", json={})
    body = res.json()
    assert body["available"] is True
    assert body["titles"] == [
        {"title": "Case Manager", "why": "Patient education and care plans"}
    ]
    # What the AI read: titles and skills, no employer, no résumé body.
    sent = f.calls[0][1][1]["content"]
    assert "Registered Nurse" in sent
    assert "Maplecrest" not in sent and "Dana" not in sent


async def test_titles_failure_shows_nothing(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    fake({"titles": None})
    assert (await client.post("/v1/boost/titles", json={})).json() == {
        "available": False,
        "titles": [],
        "reason": "unavailable",
    }


async def test_titles_no_resume_no_call(client, on, fake):
    f = fake({"titles": TITLE_IDEAS})
    assert (await client.post("/v1/boost/titles", json={})).json()["available"] is False
    assert f.calls == []


async def test_titles_another_persons_type_is_404(client, db_session, on, fake):
    from app.models.resume_track import ResumeTrack

    other = await _other_user(db_session)
    t = ResumeTrack(id=uuid.uuid4(), user_id=other.id, name="Theirs")
    db_session.add(t)
    await db_session.commit()
    fake({"titles": TITLE_IDEAS})
    res = await client.post("/v1/boost/titles", json={"resume_type_id": str(t.id)})
    assert res.status_code == 404


def test_keep_ideas_licence_and_repeats():
    about = fp.about("nurse")
    ideas = [smart_helpers.TitleIdea(**t) for t in TITLE_IDEAS["titles"]]
    kept = smart_helpers.keep_ideas(ideas, about, ["Registered Nurse"])
    assert [i.title for i in kept] == ["Case Manager"]


# --------------------------------------------------------------------------- #
# Through the real Smart boost door: caps and the cache
# --------------------------------------------------------------------------- #
def _nvidia(content: dict):
    calls: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        msg = {"role": "assistant", "content": json.dumps(content)}
        return httpx.Response(200, json={"choices": [{"message": msg}]})

    return handler, calls


@pytest.fixture
def real_door(engine, monkeypatch):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")

    def use(content: dict) -> list[dict]:
        handler, calls = _nvidia(content)
        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(handler))
        return calls

    return use


async def test_titles_cached_and_capped(client, db_session, on, real_door, monkeypatch):
    await _nurse(db_session, on.id)
    calls = real_door(TITLE_IDEAS)
    first = (await client.post("/v1/boost/titles", json={})).json()
    again = (await client.post("/v1/boost/titles", json={})).json()
    assert first == again and first["available"]
    assert len(calls) == 1  # the same input: from the cache
    # Over today's cap: nothing, no call.
    monkeypatch.setitem(allowance.DEFAULTS, "boost_titles", 1)
    await db_session.execute(delete(AiCache))
    await db_session.commit()
    assert (await client.post("/v1/boost/titles", json={})).json()["available"] is False
    assert len(calls) == 1


# --------------------------------------------------------------------------- #
# 2. A second look
# --------------------------------------------------------------------------- #
async def _bot_run(db, user_id, fits, *, status=RUN_DONE, driver=DRIVER_BOT):
    run = ScoutRun(
        id=uuid.uuid4(),
        user_id=user_id,
        criteria={"min_fit": 6, "name": "Nurse bot"},
        playbook_version="bot",
        status=status,
        driver=driver,
        stats={"_server_done": True},
    )
    db.add(run)
    await db.flush()
    rows = []
    for i, fit in enumerate(fits):
        key = f"https://jobs.example.com/{i}"
        f = ScoutFinding(
            id=uuid.uuid4(),
            user_id=user_id,
            run_id=run.id,
            source="remotive",
            url=key,
            url_key=key,
            company=f"Example Clinic {i}",
            title=f"Registered Nurse {i}",
            company_key=f"example clinic {i}",
            title_key=f"registered nurse {i}",
            fit_score=fit,
            why_fit="Title fits",
            outcome=PICKED if fit >= 6 else BELOW_BAR,
            score_parts={"total": fit},
            # Scored under today's rules: listing doesn't score it again.
            score_version=SCORE_VERSION,
        )
        db.add(f)
        db.add(
            ScoutCapture(
                id=uuid.uuid4(),
                user_id=user_id,
                run_id=run.id,
                url_key=key,
                url=key,
                title=f.title,
                company=f.company,
                description=f"Posting {i}: telemetry unit, Epic charting. "
                + "Details. " * 800,
            )
        )
        rows.append(f)
    await db.commit()
    return run, rows


@pytest.fixture
def sessions(engine):
    return async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


async def test_look_off_makes_no_call(db_session, test_user, fake, sessions):
    await _nurse(db_session, test_user.id)
    run, _ = await _bot_run(db_session, test_user.id, [9, 8])
    f = fake({"look": {"note": "Strong fit.", "nudge": 1}})
    assert await smart_helpers.second_look(run.id, sessions) == 0
    assert f.calls == []


async def test_look_notes_top_ten_and_never_rescores(db_session, on, fake, sessions):
    await _nurse(db_session, on.id)
    fits = [9, 9, 8, 8, 8, 7, 7, 7, 6, 6, 6, 5, 2]
    run, rows = await _bot_run(db_session, on.id, fits)
    before = {r.id: (r.fit_score, r.outcome, r.why_fit) for r in rows}
    f = fake({"look": {"note": "Fits: Epic, telemetry. Asks for ACLS.", "nudge": -1}})
    assert await smart_helpers.second_look(run.id, sessions) == 10
    assert f.helpers == ["look"] * 10
    # Each posting sent is trimmed to 3,000 characters.
    assert all(len(m[1]["content"]) < 3600 for _, m in f.calls)
    run_id = run.id
    db_session.expire_all()
    after = list(
        await db_session.scalars(
            select(ScoutFinding).where(ScoutFinding.run_id == run_id)
        )
    )
    assert len(after) == len(fits)  # nothing dropped
    for r in after:
        assert (r.fit_score, r.outcome, r.why_fit) == before[r.id]
    noted = [r for r in after if r.ai_note]
    assert len(noted) == 10
    # Never a long shot (2 is far under the bar of 6).
    assert all(r.fit_score >= 4 for r in noted)
    # Running again doesn't ask twice about the same job.
    assert await smart_helpers.second_look(run_id, sessions) == 0


async def test_look_nudge_moves_order_not_score(db_session, on, fake, sessions):
    await _nurse(db_session, on.id)
    run, rows = await _bot_run(db_session, on.id, [8, 8, 9])
    weak, strong = rows[0], rows[1]

    def answer(messages):
        nudge = 1 if strong.title in messages[1]["content"] else 0
        if weak.title in messages[1]["content"]:
            nudge = -1
        return {"note": "A note.", "nudge": nudge}

    fake({"look": answer})
    await smart_helpers.second_look(run.id, sessions)
    page = await list_findings(db_session, on.id, run=str(run.id))
    order = [(i["title"], i["fit"]) for i in page["items"]]
    assert order == [
        ("Registered Nurse 2", 9),  # a nudge never passes a higher score
        ("Registered Nurse 1", 8),
        ("Registered Nurse 0", 8),
    ]
    assert page["items"][1]["ai_note"] == "A note."


async def test_look_failure_and_cap(db_session, on, fake, sessions):
    await _nurse(db_session, on.id)
    run, _ = await _bot_run(db_session, on.id, [9, 8, 7])
    f = fake({"look": None})
    assert await smart_helpers.second_look(run.id, sessions) == 0
    assert len(f.calls) == 1  # stops at the first answer that doesn't come


async def test_look_daily_cap_through_the_door(
    db_session, on, real_door, sessions, monkeypatch
):
    await _nurse(db_session, on.id)
    monkeypatch.setitem(allowance.DEFAULTS, "boost_look", 2)
    run, _ = await _bot_run(db_session, on.id, [9, 8, 7, 7])
    calls = real_door({"note": "Good fit.", "nudge": 0})
    assert await smart_helpers.second_look(run.id, sessions) == 2
    assert len(calls) == 2


async def test_look_only_for_finished_bot_runs(db_session, on, fake, sessions):
    await _nurse(db_session, on.id)
    running, _ = await _bot_run(db_session, on.id, [9], status=RUN_RUNNING)
    claude, _ = await _bot_run(db_session, on.id, [9], driver="claude")
    f = fake({"look": {"note": "x" * 5, "nudge": 0}})
    assert await smart_helpers.second_look(running.id, sessions) == 0
    assert await smart_helpers.second_look(claude.id, sessions) == 0
    assert f.calls == []


async def test_run_end_starts_the_look_after_commit(db_session, on, monkeypatch):
    started: list = []
    monkeypatch.setattr(smart_helpers, "launch_look", started.append)
    run, _ = await _bot_run(db_session, on.id, [9], status=RUN_RUNNING)
    assert await bot_engine.finish_if_done(db_session, run)
    assert started == []  # not before the end is saved
    await db_session.commit()
    assert started == [run.id]


async def test_run_end_rolled_back_starts_nothing(db_session, on, monkeypatch):
    started: list = []
    monkeypatch.setattr(smart_helpers, "launch_look", started.append)
    run, _ = await _bot_run(db_session, on.id, [9], status=RUN_RUNNING)
    run_id = run.id
    assert await bot_engine.finish_if_done(db_session, run)
    await db_session.rollback()  # the run's end wasn't saved
    session = db_session.sync_session
    assert not session.info.get(bot_engine._LOOK_KEY)  # forgotten
    await db_session.commit()
    assert started == []
    # A later end that is saved still starts it, once.
    run = await db_session.get(ScoutRun, run_id)
    assert await bot_engine.finish_if_done(db_session, run)
    await db_session.commit()
    await db_session.commit()
    assert started == [run_id]


async def test_run_end_with_boost_off_starts_nothing(
    db_session, test_user, monkeypatch
):
    started: list = []
    monkeypatch.setattr(smart_helpers, "launch_look", started.append)
    run, _ = await _bot_run(db_session, test_user.id, [9], status=RUN_RUNNING)
    assert await bot_engine.finish_if_done(db_session, run)
    await db_session.commit()
    assert started == []


# --------------------------------------------------------------------------- #
# 3. Answer drafts
# --------------------------------------------------------------------------- #
async def _job(db, user_id, title="Registered Nurse", description="Telemetry unit."):
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=f"x_{uuid.uuid4().hex[:8]}",
        source="manual",
        title=title,
        company="Example Health",
        location="Maplecrest, TX",
        description=description,
        apply_url="https://jobs.example.com/a",
        content_hash=uuid.uuid4().hex,
        title_normalized=title.lower(),
        company_normalized="example health",
    )
    db.add(listing)
    await db.flush()
    sj = SavedJob(user_id=user_id, job_listing_id=listing.id)
    db.add(sj)
    await db.commit()
    return sj


DRAFT = {"draft": "4 years", "why": "Registered Nurse since 2019"}


async def test_answer_off_makes_no_call(client, db_session, test_user, fake):
    sj = await _job(db_session, test_user.id)
    f = fake({"answer": DRAFT})
    res = await client.post(
        "/v1/boost/answer",
        json={"question": "Years of telemetry experience?", "job_id": str(sj.id)},
    )
    assert res.json()["available"] is False and res.json()["reason"] == "off"
    assert f.calls == []


async def test_answer_on_drafts_for_a_new_question(client, db_session, on, fake):
    await _nurse(db_session, on.id)
    sj = await _job(db_session, on.id)
    f = fake({"answer": DRAFT})
    res = await client.post(
        "/v1/boost/answer",
        json={"question": "Years of telemetry experience?", "job_id": str(sj.id)},
    )
    assert res.json() == {
        "available": True,
        "draft": "4 years",
        "why": "Registered Nurse since 2019",
        "reason": None,
        "from_profile": False,
    }
    assert f.helpers == ["answer"]


async def test_answer_failure_shows_nothing(client, on, fake):
    fake({"answer": None})
    res = await client.post("/v1/boost/answer", json={"question": "Years of Epic?"})
    assert res.json()["available"] is False


async def test_answer_known_question_no_call(client, db_session, on, fake):
    db_session.add(
        CustomAnswer(
            user_id=on.id,
            question_key="years of epic",
            question_text="Years of Epic?",
            answer="3",
        )
    )
    await db_session.commit()
    f = fake({"answer": DRAFT})
    res = await client.post("/v1/boost/answer", json={"question": "Years of Epic?"})
    assert res.json()["reason"] == "known"
    assert f.calls == []


async def test_answer_must_be_one_of_the_choices(client, on, fake):
    fake({"answer": {"draft": "yes", "why": "x"}})
    res = await client.post(
        "/v1/boost/answer",
        json={"question": "Can you work nights?", "choices": ["Yes", "No"]},
    )
    assert res.json()["draft"] == "Yes"
    fake({"answer": {"draft": "Maybe", "why": "x"}})
    res = await client.post(
        "/v1/boost/answer",
        json={"question": "Can you work weekends?", "choices": ["Yes", "No"]},
    )
    assert res.json()["available"] is False


PRIVATE_QUESTIONS = [
    "What is your gender?",
    "Are you Hispanic or Latino?",
    "Please select your race / ethnicity",
    "Veteran status",
    "Do you have a disability?",
    "What are your pronouns?",
    "Voluntary self-identification",
    "Date of birth",
    "I agree to the terms and conditions",
    "I certify that the information provided is true",
    "Do you consent to a background check?",
    "Are you legally authorized to work in the United States?",
    "Will you now or in the future require visa sponsorship?",
    "Have you ever been convicted of a felony?",
    "Are you a U.S. citizen?",
    "Do you hold a security clearance?",
    "Are you 18 years of age or older?",
    "How old are you?",
    "What are your salary expectations?",
    "Desired compensation",
    "Expected hourly rate of pay",
    "What is your Social Security number?",
    "Bank account number for direct deposit",
    "Are you willing to take a drug test?",
    "Can you pass a pre-employment screening?",
    "Please list two references",
    "Referee contact details",
    "Have you ever been terminated from a job?",
    "Have you ever been fired?",
    "Were you dismissed from a position?",
]


@pytest.mark.parametrize("question", PRIVATE_QUESTIONS)
def test_private_questions_are_known(question):
    assert boost_rules.private_kind(question) is not None, question


@pytest.mark.parametrize(
    "question",
    [
        "How many years of telemetry experience do you have?",
        "Which EHR systems have you used?",
        "Are you able to work night shifts?",
        "Why do you want to work here?",
    ],
)
def test_everyday_questions_are_not_private(question):
    assert boost_rules.private_kind(question) is None


async def test_private_questions_refused_with_no_call(client, on, fake):
    f = fake({"answer": DRAFT})
    for q in PRIVATE_QUESTIONS:
        res = await client.post("/v1/boost/answer", json={"question": q})
        assert res.json() == {
            "available": False,
            "draft": "",
            "why": "",
            "reason": "private",
            "from_profile": False,
        }, q
    assert f.calls == []


async def test_private_questions_reuse_the_profile(client, db_session, on, fake):
    db_session.add(
        ApplicationProfile(
            user_id=on.id,
            authorized_to_work=True,
            requires_sponsorship=False,
            over_18=True,
            desired_salary=82000,
            sensitive_answers={
                "veteran": {"on": True, "choices": ["I am not a veteran"]}
            },
        )
    )
    await db_session.commit()
    f = fake({"answer": DRAFT})

    async def ask(q, choices=()):
        return (
            await client.post(
                "/v1/boost/answer", json={"question": q, "choices": list(choices)}
            )
        ).json()

    got = await ask("Are you legally authorized to work in the US?", ["Yes", "No"])
    assert got["draft"] == "Yes" and got["from_profile"]
    got = await ask("Will you require sponsorship?", ["Yes, I will", "No, I won't"])
    assert got["draft"] == "No, I won't"
    assert (await ask("Are you at least 18 years old?"))["draft"] == "Yes"
    assert (await ask("Desired salary"))["draft"] == "82000"
    got = await ask("Veteran status", ["I am a veteran", "I am not a veteran"])
    assert got["draft"] == "I am not a veteran"
    # Not turned on, or never answerable: refused.
    assert (await ask("What is your gender?"))["reason"] == "private"
    assert (await ask("I agree to the terms"))["reason"] == "private"
    assert (await ask("Have you been convicted of a crime?"))["reason"] == "private"
    assert f.calls == []


async def test_answer_another_persons_job_or_run_is_404(client, db_session, on, fake):
    other = await _other_user(db_session)
    theirs = await _job(db_session, other.id)
    run = ApplyRun(
        id=uuid.uuid4(), user_id=other.id, saved_job_id=theirs.id, playbook_version="x"
    )
    db_session.add(run)
    await db_session.commit()
    f = fake({"answer": DRAFT})
    q = "Years of telemetry?"
    res = await client.post(
        "/v1/boost/answer", json={"question": q, "job_id": str(theirs.id)}
    )
    assert res.status_code == 404
    res = await client.post(
        "/v1/boost/answer", json={"question": q, "run_id": str(run.id)}
    )
    assert res.status_code == 404
    assert f.calls == []


# --------------------------------------------------------------------------- #
# 4. Reword this bullet: no new facts
# --------------------------------------------------------------------------- #
BULLET = "Moved 300 accounts into Active Directory groups."
RESUME = RANKED


ADVERSARIAL = [
    # numbers
    "Moved 350 accounts into Active Directory groups.",
    "Moved 300+ accounts into Active Directory groups in 2 weeks.",
    "Moved three hundred accounts into Active Directory groups.",
    "Moved 300 accounts into Active Directory groups, cutting tickets 40%.",
    "Moved 300 accounts into Active Directory groups, doubling speed.",
    "Moved 300 accounts into 12 Active Directory groups.",
    # dates
    "Moved 300 accounts into Active Directory groups in 2021.",
    "Moved 300 accounts into Active Directory groups by March.",
    "Moved 300 accounts into Active Directory groups each quarter.",
    # skills and tools not in the bullet or the résumé
    "Moved 300 accounts into Active Directory groups with PowerShell.",
    "Moved 300 accounts into Active Directory groups using Okta.",
    "Moved 300 accounts into Azure AD groups.",
    "Moved 300 accounts into Active Directory groups with python scripts.",
    "Moved 300 accounts into Active Directory groups and Kubernetes clusters.",
    "Migrated 300 accounts to Active Directory groups via Ticketwise.",
    "Moved 300 accounts into Active Directory groups, managing VMware hosts.",
    # employers, places, names
    "Moved 300 accounts into Active Directory groups at Initrode.",
    "Moved 300 accounts into Active Directory groups for Tailspin Clinics.",
    "Moved 300 accounts into Active Directory groups for tailspin clinics.",
    "Moved 300 accounts into Active Directory groups across Ohio offices.",
    "Moved 300 accounts into Active Directory groups for the CFO.",
    "Globex: moved 300 accounts into Active Directory groups.",
    # titles and ranks
    "As senior administrator, moved 300 accounts into Active Directory groups.",
    "Led a team that moved 300 accounts into Active Directory groups as lead.",
    "Moved 300 accounts into Active Directory groups as team manager.",
    "Promoted after moving 300 accounts into Active Directory groups.",
    "Moved 300 accounts into Active Directory groups; certified in it.",
    # acronyms, products, links, markup
    "Moved 300 accounts into Active Directory groups and SSO.",
    "Moved 300 accounts into Active Directory groups (see www.example.com).",
    "Moved **300 accounts** into Active Directory groups.",
    "Moved 300 accounts into Active Directory groups with iOS devices.",
    "Moved 300 accounts into Active Directory groups on Windows Server.",
    # shape
    "",
    "Moved 300 accounts into Active Directory groups.\nAlso fixed printers.",
    BULLET,
    "Moved 300 accounts into Active Directory groups " + "and more " * 30,
]


@pytest.mark.parametrize("rewording", ADVERSARIAL)
def test_new_facts_are_rejected(rewording):
    assert not boost_rules.reword_ok(
        BULLET,
        rewording,
        RESUME,
        posting="Tailspin Clinics needs you to manage Active Directory, Okta and SSO.",
        title="IT Support Specialist",
        company="Tailspin Clinics",
    ), rewording


@pytest.mark.parametrize(
    "rewording",
    [
        "Migrated 300 accounts into Active Directory groups.",
        "Organized 300 user accounts into Active Directory groups.",
        "Moved 300 accounts into Active Directory groups using SQL reports.",
        "Placed 300 accounts in Active Directory groups to tidy access.",
    ],
)
def test_true_rewordings_pass(rewording):
    assert boost_rules.reword_ok(
        BULLET,
        rewording,
        RESUME,
        posting="You will manage Active Directory accounts.",
        title="IT Support Specialist",
        company="Tailspin Clinics",
    ), rewording


_INSERTS = [
    "{n} ",
    "in {year} ",
    "at {Name} ",
    "with {Tool} ",
    "as senior ",
    "for {month} ",
    "using {ACR} ",
]


def test_property_random_insertions_never_pass():
    """Many generated rewordings, each adding one new fact somewhere in a
    true rewording: none passes."""
    rng = random.Random(49)
    names = ["Contoso", "Northwind", "Fabrikam", "Globex", "Initech", "Umbrella"]
    tools = ["Okta", "Jamf", "Intune", "Splunk", "Ansible", "Jenkins", "Salesforce"]
    months = ["January", "june", "Sept", "winter"]
    acrs = ["MDM", "SIEM", "ITIL", "SCCM", "VPN"]
    base = "Organized 300 user accounts into Active Directory groups"
    words = base.split()
    for _ in range(600):
        insert = rng.choice(_INSERTS).format(
            n=rng.choice(["12", "45%", "$2M", "3x", "1,200", "eight", "dozens of"]),
            year=rng.randint(1990, 2030),
            Name=rng.choice(names),
            Tool=rng.choice(tools),
            month=rng.choice(months),
            ACR=rng.choice(acrs),
        )
        at = rng.randint(1, len(words))
        text = " ".join([*words[:at], insert.strip(), *words[at:]]) + "."
        assert not boost_rules.reword_ok(BULLET, text, RESUME), text


def test_property_lowercase_tools_from_any_field_never_pass():
    rng = random.Random(7)
    from app.services.field_data import lookup

    terms = [t for t in lookup.all_terms() if t.isalpha() and len(t) > 3]
    resume_words = RESUME.lower()
    terms = [t for t in terms if t not in resume_words and t not in BULLET.lower()]
    for term in rng.sample(terms, 120):
        text = f"Moved 300 accounts into Active Directory groups with {term}."
        assert not boost_rules.reword_ok(BULLET, text, RESUME), term


# The reword endpoint and the builder.
async def test_reword_off_no_call(client, db_session, test_user, fake):
    sj = await builder_setup(db_session, test_user)
    piece = await _piece(client, sj, "Moved 300")
    f = fake(
        {"reword": {"text": "Migrated 300 accounts into Active Directory groups."}}
    )
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": piece["hash"]}
    )
    assert res.json() == {"available": False, "text": "", "reason": "off"}
    assert f.calls == []


async def _piece(client, sj, start):
    picks = (await client.post(f"/v1/saved-jobs/{sj.id}/resume/build")).json()["picks"]
    return next(p for p in picks if p["text"].startswith(start))


async def test_reword_on_and_accept_for_this_resume_only(client, db_session, on, fake):
    sj = await builder_setup(db_session, on)
    piece = await _piece(client, sj, "Moved 300")
    new = "Migrated 300 accounts into Active Directory groups."
    fake({"reword": {"text": f"- {new}"}})
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": piece["hash"]}
    )
    assert res.json() == {"available": True, "text": new, "reason": None}

    url = f"/v1/saved-jobs/{sj.id}/resume/build"
    body = {"reworded": {piece["hash"]: new}}
    preview = (await client.post(url, json=body)).json()
    assert f"- {new}" in preview["markdown"]
    assert "Moved 300" not in preview["markdown"]
    pick = next(p for p in preview["picks"] if p["hash"] == piece["hash"])
    assert pick["reworded"] is True and pick["text"] == new
    approved = await client.post(url + "/approve", json=body)
    assert approved.status_code == 200, approved.text
    resume = await db_session.get(Resume, uuid.UUID(approved.json()["resume_id"]))
    assert new in resume.extracted_text
    # The master piece never changes.
    again = await _piece(client, sj, "Moved 300")
    assert again["hash"] == piece["hash"] and again["reworded"] is False


async def test_reword_with_a_new_fact_is_dropped(client, db_session, on, fake):
    sj = await builder_setup(db_session, on)
    piece = await _piece(client, sj, "Moved 300")
    fake({"reword": {"text": "Moved 300 accounts into Okta groups at Initrode."}})
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": piece["hash"]}
    )
    assert res.json()["available"] is False


async def test_reword_failure_shows_nothing(client, db_session, on, fake):
    sj = await builder_setup(db_session, on)
    piece = await _piece(client, sj, "Moved 300")
    fake({"reword": None})
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": piece["hash"]}
    )
    assert res.json()["available"] is False


async def test_builder_refuses_a_sent_rewording_with_a_new_fact(
    client, db_session, test_user
):
    sj = await builder_setup(db_session, test_user)
    piece = await _piece(client, sj, "Moved 300")
    url = f"/v1/saved-jobs/{sj.id}/resume/build"
    body = {"reworded": {piece["hash"]: "Moved 900 accounts into Okta at Initrode."}}
    preview = (await client.post(url, json=body)).json()
    assert "Moved 300 accounts into Active Directory groups." in preview["markdown"]
    assert "Okta" not in preview["markdown"]
    assert any("your own words" in n for n in preview["notes"])


async def test_reword_only_bullets_and_only_yours(client, db_session, on, fake):
    sj = await builder_setup(db_session, on)
    fake({"reword": {"text": "x" * 10}})
    picks = (await client.post(f"/v1/saved-jobs/{sj.id}/resume/build")).json()["picks"]
    opener = next(p for p in picks if p["kind"] != "bullet" and p["choosable"])
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": opener["hash"]}
    )
    assert res.status_code == 422
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(sj.id), "piece_id": "nope"}
    )
    assert res.status_code == 404
    other = await _other_user(db_session)
    theirs = await _job(db_session, other.id)
    bullet = next(p for p in picks if p["kind"] == "bullet")
    res = await client.post(
        "/v1/boost/reword", json={"job_id": str(theirs.id), "piece_id": bullet["hash"]}
    )
    assert res.status_code == 404


def test_no_invention_accepts_exactly_the_accepted_rewording():
    pieces = rb.read_pieces(RANKED)
    piece = next(p for p in pieces if p.text.startswith("Moved 300"))
    new = "Migrated 300 accounts into Active Directory groups."
    built = b.build(
        pieces,
        "Active Directory",
        title="IT Support Specialist",
        choices=b.Choices(reworded={piece.text_hash: new}),
    )
    assert f"- {new}" in built.markdown
    b.check_no_invention(built.markdown, pieces, reworded={piece.text_hash: new})
    with pytest.raises(b.Invented):
        b.check_no_invention(built.markdown, pieces)
    with pytest.raises(b.Invented):
        b.check_no_invention(
            built.markdown, pieces, reworded={piece.text_hash: new + " Again"}
        )


# --------------------------------------------------------------------------- #
# Review fixes: the profile's answer only for the exact question it answers
# --------------------------------------------------------------------------- #
PROFILE = SimpleNamespace(
    authorized_to_work=True,
    requires_sponsorship=False,
    over_18=True,
    desired_salary=82000,
    sensitive_answers={"veteran": {"on": True, "choices": ["I am not a veteran"]}},
)
YN = ["Yes", "No"]


def _profile(question, choices=YN):
    kind = boost_rules.private_kind(question)
    assert kind is not None, question
    return boost_rules.profile_answer(kind, question, PROFILE, choices)


@pytest.mark.parametrize(
    ("question", "choices", "want"),
    [
        ("Are you legally authorized to work in the US?", YN, "Yes"),
        ("Will you now or in the future require sponsorship for a visa?", YN, "No"),
        ("Do you need visa sponsorship?", YN, "No"),
        ("Are you at least 18 years old?", YN, "Yes"),
        ("Are you 18 years of age or older?", YN, "Yes"),
        ("Are you over the age of 18?", YN, "Yes"),
        ("Desired salary", [], "82000"),
        ("What are your salary expectations?", [], "82000"),
        ("Expected salary", [], "82000"),
        (
            "Veteran status",
            ["I am a veteran", "I am not a veteran"],
            "I am not a veteran",
        ),
    ],
)
def test_profile_answers_its_own_questions(question, choices, want):
    assert _profile(question, choices) == want


@pytest.mark.parametrize(
    ("question", "choices"),
    [
        # Both in one question: "without sponsorship" flips the answer.
        (
            "Are you authorized to work in the US without the need for visa "
            "sponsorship?",
            YN,
        ),
        ("Will you work without sponsorship?", YN),
        ("Do you currently hold an H-1B visa?", YN),
        ("What is your visa status?", YN),
        ("Are you a minor?", YN),
        ("Are you under 18?", YN),
        ("How old are you?", []),
        ("Are you at least 21 years old?", YN),
        ("What is your current salary?", []),
        ("Previous salary", []),
        ("Salary at your last job", []),
        ("Desired salary", ["Under $50k", "$50k+"]),
        ("Have you been convicted of a crime?", YN),
        ("Are you a U.S. citizen?", YN),
        ("Veteran status", []),  # self-ID only as the site's own choice
        ("What is your gender?", ["Female", "Male"]),  # not turned on
        ("I agree to the terms", YN),
        ("Are you willing to take a drug test?", YN),
    ],
)
def test_profile_never_answers_anything_else(question, choices):
    assert _profile(question, choices) is None


# --------------------------------------------------------------------------- #
# Review fixes: leading, scope, rank and negation claims
# --------------------------------------------------------------------------- #
CLAIM_BULLET = "Built a billing dashboard for the finance office."


@pytest.mark.parametrize(
    "rewording",
    [
        "Led a team that built a billing dashboard for the finance office.",
        "Managed a team of engineers to build a billing dashboard for finance.",
        "Built a company-wide billing dashboard for the finance office.",
        "Mentored juniors while building a billing dashboard for the finance office.",
        "Built a billing dashboard for the finance office, ranking top among peers.",
        "Owned end-to-end a billing dashboard for executives in the finance office.",
        "Solely built a billing dashboard for the finance office.",
        "Built a global billing dashboard for the finance office.",
        "Built an award-winning billing dashboard for the finance office.",
        "Built the entire billing dashboard for the finance office.",
        "Built a billing dashboard for all of the finance office.",
        "Built a cross-functional billing dashboard for the finance office.",
        "Spearheaded a billing dashboard for the finance office.",
        "Supervised the build of a billing dashboard for the finance office.",
        "Built a billing dashboard for the finance office, not the sales team.",
        "Never built a billing dashboard for the finance office.",
        "Built no billing dashboard for the finance office.",
        "Didn't build a billing dashboard for the finance office.",
        "Built the best billing dashboard for the finance office.",
        "Built an enterprise billing dashboard for the finance office.",
    ],
)
def test_claims_not_in_the_bullet_are_rejected(rewording):
    assert not boost_rules.reword_ok(CLAIM_BULLET, rewording, ""), rewording


def test_claim_words_the_bullet_has_are_fine():
    bullet = "Led a team that built a billing dashboard for the finance office."
    ok = "Led a team that created a billing dashboard for the finance office."
    assert boost_rules.reword_ok(bullet, ok, "")
    assert boost_rules.reword_ok(
        CLAIM_BULLET, "Created a billing dashboard for the finance office.", ""
    )
