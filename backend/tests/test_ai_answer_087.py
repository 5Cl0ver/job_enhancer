"""Use AI on any question (spec 087 US8) and résumé entry help (US9):
POST /v1/answers/ai-answer and /v1/answers/history-help.

Through the real Smart boost door with a fake NVIDIA (httpx.MockTransport
records every byte that would go out). Everything is invented; nothing
reaches NVIDIA. Every test here fails on origin/main (the routes and the
modules are new).
"""

import json
import uuid

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import essay as essay_api
from app.config import settings
from app.models.application_profile import ApplicationProfile
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.services import ai_answer, ai_boost, essay_switch, history_help

ASK = "/v1/answers/ai-answer"
HELP = "/v1/answers/history-help"

JOB_RESUME = (
    "Robin Vale\nrobin.vale@example.com | 555-010-2345 | 12 Elm Street\n"
    "Warehouse lead, Northwind Freight, 2019-2023. Ran a 6-person night "
    "shift. Certified forklift operator (OSHA). Tools: SAP, Excel."
)
MAIN_RESUME = "Robin Vale\nZeta-main-resume: barista at Contoso Coffee, 2015."
POSTING = (
    "Logistics Coordinator at Fabrikam. Plan inbound freight with SAP. "
    "Zeta-posting-canary."
)
OTHER_POSTING = "Zeta-other-posting: Data analyst at Tailspin."
HISTORY = {
    "work": [
        {
            "title": "Warehouse Lead",
            "company": "Northwind Freight",
            "location": "Springfield, IL",
            "start_month": 3,
            "start_year": 2019,
            "end_month": 6,
            "end_year": 2023,
            "current": False,
            "description": "Ran a 6-person night shift\nCut picking errors by 30%",
        },
        {
            "title": "Picker",
            "company": "Contoso Supply",
            "location": "",
            "start_month": None,
            "start_year": 2017,
            "end_month": None,
            "end_year": 2019,
            "current": False,
            "description": "",
        },
    ],
    "education": [
        {
            "school": "Springfield College",
            "degree": "Associate",
            "field_of_study": "Logistics",
            "start_year": 2015,
            "end_year": 2017,
        }
    ],
    "skills": [],
}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    essay_api._limiter.reset()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    # The test user is the owner: the switch's default (pilot) gives them it.
    monkeypatch.setattr(settings, "admin_email", "user@test.dev")


class Wire:
    def __init__(self):
        self.calls: list[dict] = []
        self.replies: list[dict] = [{}]

    async def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(json.loads(request.content))
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        msg = {"role": "assistant", "content": json.dumps(reply)}
        return httpx.Response(200, json={"choices": [{"message": msg}]})

    @property
    def sent(self) -> str:
        return json.dumps(self.calls, ensure_ascii=False)


@pytest.fixture
def wire(engine, monkeypatch) -> Wire:
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    w = Wire()
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(w.handler))
    return w


@pytest_asyncio.fixture
async def on(db_session, test_user):
    test_user.smart_boost = True
    db_session.add(
        ApplicationProfile(
            user_id=test_user.id,
            first_name="Robin",
            last_name="Vale",
            email="robin.vale@example.com",
            phone="555-010-2345",
            address_line1="12 Elm Street",
        )
    )
    await db_session.commit()
    return test_user


async def _resume(db, user_id, text, *, master=False, name="cv.pdf", history=None):
    r = Resume(
        user_id=user_id,
        filename=name,
        mime_type="application/pdf",
        file_size_bytes=10,
        extracted_text=text,
        is_active=master,
        is_master=master,
    )
    if history is not None:
        from datetime import UTC, datetime

        r.parsed_history = history
        r.parsed_history_at = datetime.now(UTC)
    db.add(r)
    await db.commit()
    return r


async def _job(db, user_id, *, description=POSTING, company="Fabrikam", resume=None):
    listing = JobListing(
        external_id=f"ext-{uuid.uuid4()}",
        source="manual",
        title="Logistics Coordinator",
        company=company,
        location="Springfield",
        description=description,
        apply_url="https://jobs.example.test/1",
        content_hash=uuid.uuid4().hex,
        title_normalized="logistics coordinator",
        company_normalized=company.lower(),
    )
    db.add(listing)
    await db.flush()
    saved = SavedJob(
        user_id=user_id,
        job_listing_id=listing.id,
        resume_id=resume.id if resume is not None else None,
    )
    db.add(saved)
    await db.commit()
    return saved


async def _setup(db, user, *, history=HISTORY):
    main = await _resume(db, user.id, MAIN_RESUME, master=True, name="main.pdf")
    mine = await _resume(
        db, user.id, JOB_RESUME, name="fabrikam-cv.pdf", history=history
    )
    job = await _job(db, user.id, resume=mine)
    await _job(db, user.id, description=OTHER_POSTING, company="Tailspin")
    return main, mine, job


# --------------------------------------------------------------------------- #
# US8: refused questions never reach the AI (SC-11)
# --------------------------------------------------------------------------- #
REFUSED = [
    ("What are your salary expectations?", []),
    ("Desired hourly rate", []),
    ("Are you legally authorized to work in the US?", ["Yes", "No"]),
    ("Will you now or in the future require sponsorship?", ["Yes", "No"]),
    ("Have you ever been convicted of a felony?", ["Yes", "No"]),
    ("Do you consent to a background check?", ["Yes", "No"]),
    ("Are you at least 18 years of age?", ["Yes", "No"]),
    ("What is your date of birth?", []),
    ("Gender", ["Male", "Female", "Decline to state"]),
    ("Which best describes you?", ["Male", "Female", "Non-binary"]),
    ("Do you have a disability?", ["Yes", "No"]),
    ("Are you a protected veteran?", ["Yes", "No"]),
    ("Social Security Number", []),
    ("Create a password", []),
    ("Bank routing number", []),
    ("Email address", []),
    ("Phone number", []),
    ("Please type your full legal name as your signature", []),
    ("I certify that the above is true and complete", ["I agree"]),
    ("Expected pay", ["$40k-$50k", "$50k-$60k"]),
]


@pytest.mark.parametrize(("question", "options"), REFUSED)
def test_refused_families(question, options):
    assert ai_answer.refuse_reason(question, options), question


def test_ordinary_questions_are_not_refused():
    for q in (
        "How many years of experience do you have with SAP?",
        "Do you have a forklift certification?",
        "What interests you about this role?",
        "Which shift do you prefer?",
    ):
        assert ai_answer.refuse_reason(q, []) is None, q


def test_rate_your_is_a_verb_and_a_pay_rate_is_still_refused():
    rate = "How would you rate your proficiency in Microsoft Excel?"
    assert ai_answer.refuse_reason(rate, ["Beginner", "Expert"]) is None
    assert ai_answer.refuse_reason("Rate yourself on SQL") is None
    assert ai_answer.refuse_reason("What is your desired hourly rate?")
    assert ai_answer.refuse_reason("Rate your salary expectations")


async def test_refused_question_makes_no_call(client, db_session, on, wire):
    _main, _mine, job = await _setup(db_session, on)
    for q, opts in REFUSED:
        res = await client.post(
            ASK, json={"saved_job_id": str(job.id), "question": q, "options": opts}
        )
        assert res.status_code == 200, res.text
        assert res.json()["status"] == "refused", q
    assert wire.calls == []


# --------------------------------------------------------------------------- #
# US8: grounded in this job's posting and confirmed résumé, only a suggestion
# --------------------------------------------------------------------------- #
async def test_typed_answer_from_this_jobs_posting_and_resume(
    client, db_session, on, wire
):
    _main, _mine, job = await _setup(db_session, on)
    wire.replies = [{"pick": None, "text": "4 years with SAP at Northwind Freight."}]
    res = await client.post(
        ASK,
        json={
            "saved_job_id": str(job.id),
            "question": "How many years of experience do you have with SAP?",
        },
    )
    body = res.json()
    assert body["status"] == "ok", body
    assert body["text"] == "4 years with SAP at Northwind Freight."
    assert body["pick"] is None
    # "4" is not in the résumé or the posting: listed to check.
    assert body["flags"] == ["4"]
    assert body["used"]["resume_name"] == "fabrikam-cv.pdf"
    assert len(wire.calls) == 1
    assert "Zeta-posting-canary" in wire.sent and "Northwind Freight" in wire.sent
    for never in (
        "Zeta-main-resume",
        "Zeta-other-posting",
        "Robin",
        "Vale",
        "robin.vale@example.com",
        "555-010-2345",
        "12 Elm Street",
        "fabrikam-cv.pdf",
    ):
        assert never not in wire.sent, never


async def test_choice_pick_must_be_one_of_the_pages_choices(
    client, db_session, on, wire
):
    _main, _mine, job = await _setup(db_session, on)
    q = "Do you have a forklift certification?"
    wire.replies = [{"pick": "yes", "text": ""}]
    res = await client.post(
        ASK,
        json={"saved_job_id": str(job.id), "question": q, "options": ["Yes", "No"]},
    )
    body = res.json()
    assert body["status"] == "ok" and body["pick"] == "Yes", body
    # A choice the page doesn't have: nothing.
    wire.replies = [{"pick": "Certainly", "text": ""}]
    res = await client.post(
        ASK,
        json={
            "saved_job_id": str(job.id),
            "question": "Which shift do you prefer?",
            "options": ["Day", "Night"],
        },
    )
    assert res.json()["status"] == "ai_failed"
    assert res.json()["pick"] is None


async def test_made_up_employer_is_no_suggestion(client, db_session, on, wire):
    _main, _mine, job = await _setup(db_session, on)
    wire.replies = [{"pick": None, "text": "I worked at Globex Corporation."}]
    res = await client.post(
        ASK,
        json={"saved_job_id": str(job.id), "question": "Most relevant experience?"},
    )
    assert res.json()["status"] == "ai_failed"
    assert res.json()["text"] == ""


async def test_no_job_and_no_confirmed_resume(client, db_session, on, wire):
    main = await _resume(db_session, on.id, MAIN_RESUME, master=True, name="main.pdf")
    job = await _job(db_session, on.id)
    q = "Which shift do you prefer?"
    res = await client.post(ASK, json={"question": q})
    assert res.json()["status"] == "no_job"
    res = await client.post(ASK, json={"saved_job_id": str(job.id), "question": q})
    body = res.json()
    assert body["status"] == "needs_tap"
    assert body["offer"] == {"resume_id": str(main.id), "resume_name": "main.pdf"}
    assert wire.calls == []


async def test_switch_off_is_off_with_no_call(client, db_session, on, wire):
    _main, _mine, job = await _setup(db_session, on)
    await essay_switch.set_setting(db_session, mode="off")
    await db_session.commit()
    res = await client.post(
        ASK, json={"saved_job_id": str(job.id), "question": "Which shift?"}
    )
    assert res.json()["status"] == "off"
    res = await client.post(HELP, json={"saved_job_id": str(job.id), "boxes": []})
    assert res.json()["status"] == "off"
    assert wire.calls == []


async def test_another_persons_job_is_404(client, db_session, on, wire):
    from app.services.users import create_user

    other = await create_user(db_session, email=f"o-{uuid.uuid4()}@test.dev")
    theirs = await _job(db_session, other.id)
    res = await client.post(
        ASK, json={"saved_job_id": str(theirs.id), "question": "Which shift?"}
    )
    assert res.status_code == 404
    assert wire.calls == []


# --------------------------------------------------------------------------- #
# US9: résumé entry help (SC-12)
# --------------------------------------------------------------------------- #
BOXES = [
    {
        "handle": "b1",
        "label": "Job title and employer",
        "kind": "text",
        "section": "job",
        "block": 0,
    },
    {
        "handle": "b2",
        "label": "Dates worked",
        "kind": "text",
        "section": "job",
        "block": 0,
    },
    {
        "handle": "b3",
        "label": "Responsibility 1",
        "kind": "text",
        "section": "job",
        "block": 0,
    },
    {
        "handle": "b4",
        "label": "Responsibility 2",
        "kind": "text",
        "section": "job",
        "block": 0,
    },
    {
        "handle": "b5",
        "label": "Start year",
        "kind": "select",
        "section": "education",
        "block": 0,
        "options": ["2014", "2015", "2016"],
    },
    {
        "handle": "b6",
        "label": "Degree",
        "kind": "select",
        "section": "education",
        "block": 0,
        "options": ["High school", "Bachelor's"],
    },
    # Never in the outline: sensitive, secret, file.
    {
        "handle": "s1",
        "label": "Salary at this job",
        "kind": "text",
        "section": "job",
        "block": 0,
    },
    {
        "handle": "s2",
        "label": "Upload transcript",
        "kind": "file",
        "section": "education",
        "block": 0,
    },
]


async def test_history_help_places_parts_and_builds_values_itself(
    client, db_session, on, wire
):
    _main, _mine, job = await _setup(db_session, on)
    wire.replies = [
        {
            "placements": [
                {
                    "box": "b1",
                    "section": "job",
                    "entry": 1,
                    "parts": ["title", "company"],
                },
                {"box": "b2", "section": "job", "entry": 1, "parts": ["start", "end"]},
                {
                    "box": "b3",
                    "section": "job",
                    "entry": 1,
                    "parts": ["bullet"],
                    "bullet": 1,
                },
                {
                    "box": "b4",
                    "section": "job",
                    "entry": 1,
                    "parts": ["bullet"],
                    "bullet": 2,
                },
                {
                    "box": "b5",
                    "section": "education",
                    "entry": 1,
                    "parts": ["start_year"],
                },
                # No such choice ("Associate"): dropped.
                {"box": "b6", "section": "education", "entry": 1, "parts": ["degree"]},
                # Not in the outline: dropped.
                {"box": "zz", "section": "job", "entry": 1, "parts": ["title"]},
                # A part used twice: the second is dropped.
                {"box": "s1", "section": "job", "entry": 1, "parts": ["title"]},
                # No such entry: dropped.
                {"box": "b1", "section": "job", "entry": 9, "parts": ["title"]},
            ]
        }
    ]
    res = await client.post(HELP, json={"saved_job_id": str(job.id), "boxes": BOXES})
    body = res.json()
    assert body["status"] == "ok", body
    got = {p["handle"]: p["value"] for p in body["proposals"]}
    assert got == {
        "b1": "Warehouse Lead, Northwind Freight",
        "b2": "03/2019 - 06/2023",
        "b3": "Ran a 6-person night shift",
        "b4": "Cut picking errors by 30%",
        "b5": "2015",
    }
    labels = {p["handle"]: p["entry"] for p in body["proposals"]}
    assert labels["b1"] == "Job 1: Warehouse Lead at Northwind Freight"
    assert labels["b5"] == "School 1: Springfield College"
    # The outline: labels, kinds, sections only. No choices, no handles of
    # refused boxes, nothing personal.
    assert len(wire.calls) == 1
    sent = wire.sent
    for never in (
        "Salary at this job",
        "Upload transcript",
        "High school",
        "Bachelor's",
        "2014",
        "Robin",
        "robin.vale@example.com",
        "fabrikam-cv.pdf",
    ):
        assert never not in sent, never
    assert "Job title and employer" in sent and "Northwind Freight" in sent


async def test_history_help_without_a_reading_makes_no_call(
    client, db_session, on, wire
):
    _main, _mine, job = await _setup(db_session, on, history=None)
    res = await client.post(HELP, json={"saved_job_id": str(job.id), "boxes": BOXES})
    assert res.json()["status"] == "no_history"
    assert wire.calls == []


async def test_history_help_with_no_box_to_place_makes_no_call(
    client, db_session, on, wire
):
    _main, _mine, job = await _setup(db_session, on)
    res = await client.post(
        HELP, json={"saved_job_id": str(job.id), "boxes": BOXES[-2:]}
    )
    assert res.json()["status"] == "ok"
    assert res.json()["proposals"] == []
    assert wire.calls == []


def test_value_for_parts():
    job = HISTORY["work"][0]
    v = history_help.value_for
    assert v("job", job, ["title"], None) == "Warehouse Lead"
    assert v("job", job, ["start"], None) == "03/2019"
    assert v("job", job, ["end"], None) == "06/2023"
    assert v("job", {**job, "current": True}, ["end"], None) == "Present"
    assert v("job", job, ["bullet"], 3) == ""
    assert v("job", job, ["salary"], None) == ""
    assert v("job", HISTORY["work"][1], ["start"], None) == "2017"


def test_history_labels_are_placeable_and_private_ones_are_not():
    Box = history_help.Box
    for label in ("Company name", "School name", "Employer", "Dates worked"):
        assert history_help.placeable(Box(handle="x", label=label)), label
    for label, kind in (
        ("Salary at this job", "text"),
        ("Reason for a gap in employment", "text"),
        ("Social Security Number", "text"),
        ("Upload transcript", "file"),
        ("I currently work here", "checkbox"),
    ):
        assert not history_help.placeable(Box(handle="x", label=label, kind=kind)), (
            label
        )


def test_type_ahead_without_matches_is_typed_and_select_must_fit():
    reply = history_help.PlaceReply(
        placements=[
            {"box": "c", "section": "education", "entry": 1, "parts": ["school"]},
            {"box": "s", "section": "job", "entry": 1, "parts": ["start_month"]},
            {"box": "r", "section": "job", "entry": 1, "parts": ["end_month"]},
        ]
    )
    boxes = {
        "c": history_help.Box(handle="c", label="School", kind="combobox"),
        "s": history_help.Box(
            handle="s", label="From month", kind="select", options=["Jan", "Mar"]
        ),
        "r": history_help.Box(handle="r", label="To month", kind="select"),
    }
    got = {p.handle: p.value for p in history_help.check(reply, boxes, HISTORY)}
    assert got == {"c": "Springfield College", "s": "Mar"}


def test_fit_choice_months_and_exact():
    fit = history_help.fit_choice
    assert fit("03", ["January", "February", "March"]) == "March"
    assert fit("2015", ["2014", "2015"]) == "2015"
    assert fit("Associate", ["High school", "Bachelor's"]) is None


# --------------------------------------------------------------------------- #
# Review: a file name, an email or a link in a box's words or choices never
# goes to the AI (hard rule; 087 research found a résumé file-name fragment
# in a dropdown's text).
# --------------------------------------------------------------------------- #
VALUE_BEARING = [
    ("Which résumé would you like to use?", ["Resume_Final_v3.pdf", "cv-2024.docx"]),
    ("Resume_Final_v3.pdf", []),
    ("Select One Resume Final v3.PDF", []),
    ("Who referred you?", ["someone@example.org", "Other"]),
    ("Referred by someone@example.org", []),
    ("Where did you see us?", ["https://jobs.example.org/a", "Other"]),
]


@pytest.mark.parametrize(("question", "options"), VALUE_BEARING)
def test_file_names_emails_links_are_refused(question, options):
    assert ai_answer.refuse_reason(question, options), (question, options)


def test_history_label_with_a_file_name_email_or_link_is_not_in_the_outline():
    Box = history_help.Box
    for label in (
        "Employer Resume_Final_v3.pdf",
        "Company someone@example.org",
        "Company www.example.org",
    ):
        assert not history_help.placeable(Box(handle="x", label=label)), label


async def test_file_name_choices_make_no_call(client, db_session, on, wire):
    _main, _mine, job = await _setup(db_session, on)
    for q, opts in VALUE_BEARING:
        res = await client.post(
            ASK, json={"saved_job_id": str(job.id), "question": q, "options": opts}
        )
        assert res.status_code == 200, res.text
        assert res.json()["status"] == "refused", q
    assert wire.calls == []
