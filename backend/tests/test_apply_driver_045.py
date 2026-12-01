"""Apply for me (spec 045 A): runs the app drives, no AI.

The driver's rules on their own (pure), then every transition of an app run
through the API: prepare → filling ⇄ needs_you / review → final_check →
submitting → sent, stop at any point, one open run, and the Submit lock that
only the final check's OK lifts. Claude runs are covered by the existing
apply tests, unchanged; a few checks here make sure the two never mix.
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import apply as apply_api
from app.models.application_profile import ApplicationProfile
from app.models.apply import ApplyRequest, ApplyRun
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.pipeline_stage import PipelineStage
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import apply_driver as drv
from app.services import apply_runs as svc
from app.services.users import create_user

APPLY = "https://careers.northwind.example/apply/7731"
STEP_1 = "https://careers.northwind.example/apply/7731/info"
STEP_2 = "https://careers.northwind.example/apply/7731/review"
BASE = "/v1/apply/runs"


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    apply_api._limiter.reset()
    yield
    apply_api._limiter.reset()


# --------------------------------------------------------------------------- #
# Pure rules
# --------------------------------------------------------------------------- #


def test_files_are_picked_in_order():
    job = {"id": "j", "filename": "job.pdf"}
    kind = {"id": "t", "filename": "type.pdf"}
    master = {"id": "m", "filename": "master.pdf"}
    letter = {"id": "l", "filename": "Cover letter.pdf"}
    got = drv.pick_files(
        job_resume=job, type_resume=kind, master=master, job_letter=letter
    )
    assert got["resume"] == {**job, "from": "job"}
    assert got["letter"] == {**letter, "from": "job"}
    assert got["ok_at"] is None and got["no_letter"] is False
    got = drv.pick_files(
        job_resume=None, type_resume=kind, master=master, job_letter=None
    )
    assert got["resume"]["from"] == "type" and got["letter"] is None
    got = drv.pick_files(
        job_resume=None, type_resume=None, master=master, job_letter=None
    )
    assert got["resume"]["from"] == "master"
    got = drv.pick_files(
        job_resume=None, type_resume=None, master=None, job_letter=None
    )
    assert got["resume"] is None


@pytest.mark.parametrize(
    ("mode", "needs", "final", "checked", "want"),
    [
        ("page", [{"q": "Phone"}], False, False, "needs_you"),
        ("page", [{"q": "Phone"}], True, False, "needs_you"),  # boxes first
        ("keep", [{"q": "Phone"}], False, True, "needs_you"),
        ("page", [], True, False, "final_check"),
        ("keep", [], True, False, "final_check"),
        ("page", [], False, False, "review"),
        ("page", [], False, True, "next"),  # looked over already
        ("keep", [], False, False, "next"),
    ],
)
def test_what_follows_a_step(mode, needs, final, checked, want):
    got = drv.next_after_step(mode=mode, needs=needs, final=final, checked=checked)
    assert got == want


def test_needs_are_the_required_boxes_still_empty():
    step = {
        "key": "my-info",
        "rows": [
            {"q": "First name*", "a": "Alex"},
            {"q": "Job title", "a": "", "required": True},
            {"q": "Job title", "a": "", "required": True},
            {"q": "Nickname", "a": ""},  # not required
            {
                "q": "Country (required)",
                "a": "",
                "options": ["Canada", "United States"],
                "free": True,
            },
        ],
    }
    got = drv.needs_of(step)
    assert [(n["q"], n["k"]) for n in got] == [
        ("Job title", 1),
        ("Job title", 2),
        ("Country (required)", 1),
    ]
    assert got[2]["options"] == ["Canada", "United States"] and got[2]["free"]
    assert drv.needs_of(None) == []


def test_the_best_file_state_wins():
    assert drv.best_state([None, "no_box", "attached"]) == "attached"
    assert drv.best_state(["no_box", "unverified"]) == "unverified"
    assert drv.best_state([None, "bogus"]) is None


@pytest.mark.parametrize(
    ("q", "key"),
    [
        ("Legal First Name*", "first_name"),
        ("Given name", "first_name"),
        ("Last Name", "last_name"),
        ("Family name", "last_name"),
        ("Middle Name", "middle_name"),
        ("Preferred First Name", "preferred_name"),
        ("What name would you like us to use?", None),
        ("Name you'd prefer", "preferred_name"),
        ("Preferred Last Name", "preferred_last_name"),
        ("Emergency contact first name", None),
        ("Reference's last name", None),
        ("Manager's name", None),
        ("Email", None),
    ],
)
def test_name_boxes(q, key):
    assert drv.name_box(q) == key


@pytest.mark.parametrize(
    ("q", "kind"),
    [
        ("Gender", "gender"),
        ("Are you Hispanic or Latino?", "hispanic"),
        ("Race / ethnicity", "race"),
        ("Protected veteran status", "veteran"),
        ("Do you have a disability?", "disability"),
        ("I agree to receive text messages", "sms_consent"),
        ("Pronouns", ""),
        ("Date of birth", ""),
        ("Phone", ""),
    ],
)
def test_sensitive_kinds(q, kind):
    assert drv.sensitive_kind(q) == kind


def _sheet(*rows, key="my-info", title="My Information"):
    return {"steps": [{"key": key, "title": title, "rows": list(rows)}]}


def _items(sheet, fixes=None, drive=None, profile=None):
    return {i["key"]: i for i in drv.final_checklist(sheet, fixes, drive, profile)}


def test_a_clean_application_passes_every_item():
    sheet = _sheet(
        {"q": "First name*", "a": "Alex", "by": "job_catcher"},
        {"q": "Last name*", "a": "Rivera", "by": "job_catcher"},
        {"q": "Gender", "a": "Decline to answer", "by": "job_catcher"},
    )
    drive = {
        "files": {"resume": {"id": "r"}, "letter": None, "no_letter": True},
        "steps": {"my-info": {"resume": "attached", "checks": []}},
    }
    profile = {
        "first_name": "Alex",
        "last_name": "Rivera",
        "sensitive_answers": {"gender": {"on": True, "choices": ["Decline to answer"]}},
    }
    items = drv.final_checklist(sheet, [], drive, profile)
    assert [i["key"] for i in items] == [
        "files",
        "required",
        "names",
        "sensitive",
        "checks",
    ]
    assert all(i["ok"] for i in items) and drv.open_items(items) == []
    assert all(i["label"] for i in items)


def test_each_item_catches_its_problem():
    sheet = _sheet(
        {"q": "First name*", "a": "Alexander", "by": "job_catcher"},
        {"q": "Preferred name", "a": "Alexander"},  # profile: "Al"
        {"q": "Phone*", "a": ""},
        {"q": "Race", "a": "Prefer not to say", "by": "job_catcher"},  # off
        {"q": "Gender", "a": "Male"},  # on, not one of the choices
        {"q": "Veteran status", "a": "No", "by": "you"},  # off, the user's own
        {"q": "Emergency contact first name", "a": "Jordan"},
    )
    drive = {
        "files": {"resume": {"id": "r"}, "letter": {"id": "l"}, "no_letter": False},
        "steps": {
            "my-info": {
                "resume": "unverified",
                "letter": "attached",
                "checks": ["Phone*"],
            }
        },
    }
    profile = {
        "first_name": "Alex",
        "last_name": "Rivera",
        "preferred_name": "Al",
        "sensitive_answers": {"gender": {"on": True, "choices": ["Decline to answer"]}},
    }
    fixes = [
        {
            "id": "f1",
            "step": "my-info",
            "q": "Phone*",
            "to": "555-0100",
            "status": "sent",
        },
        {
            "id": "f2",
            "step": "my-info",
            "q": "City",
            "to": "Springfield",
            "status": "done",
        },
    ]
    items = _items(sheet, fixes, drive, profile)
    assert not items["files"]["ok"] and items["files"]["resume"] == "unverified"
    assert "résumé" in items["files"]["detail"]
    assert [b["q"] for b in items["required"]["boxes"]] == ["Phone*"]
    assert [(b["q"], b["want"]) for b in items["names"]["boxes"]] == [
        ("First name*", "Alex"),
        ("Preferred name", "Al"),
    ]
    assert sorted(b["q"] for b in items["sensitive"]["boxes"]) == ["Gender", "Race"]
    assert [b["q"] for b in items["checks"]["boxes"]] == ["Phone*"]
    assert [f["q"] for f in items["checks"]["fixes"]] == ["Phone*"]
    assert drv.open_items(list(items.values())) == [
        "files",
        "required",
        "names",
        "sensitive",
        "checks",
    ]


def test_files_with_no_box_or_no_letter_are_fine():
    drive = {
        "files": {"resume": {"id": "r"}, "letter": None, "no_letter": True},
        "steps": {"a": {"resume": "no_box", "letter": "failed"}},
    }
    assert _items({"steps": []}, drive=drive)["files"]["ok"]
    drive["files"]["no_letter"] = False
    got = _items({"steps": []}, drive=drive)["files"]
    assert not got["ok"] and "cover letter" in got["detail"]
    nothing = {"files": {"resume": None}, "steps": {"a": {"resume": "no_file"}}}
    assert "none was picked" in _items({"steps": []}, drive=nothing)["files"]["detail"]


def test_a_preferred_name_falls_back_to_the_legal_one():
    sheet = _sheet({"q": "Preferred first name", "a": "Alex"})
    profile = {"first_name": "Alex", "last_name": "Rivera"}
    assert _items(sheet, profile=profile)["names"]["ok"]


# --------------------------------------------------------------------------- #
# Setup
# --------------------------------------------------------------------------- #


async def _job(
    db: AsyncSession,
    user: User,
    *,
    letter: bool = False,
    own_resume: bool = False,
    track: bool = False,
    profile: dict | None = None,
) -> SavedJob:
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=f"x_{uuid.uuid4().hex[:8]}",
        source="manual",
        title="Platform Engineer",
        company="Northwind Labs",
        location="Remote",
        apply_url=APPLY,
        content_hash=uuid.uuid4().hex,
        title_normalized="platform engineer",
        company_normalized="northwind labs",
    )
    db.add(listing)
    master = Resume(
        user_id=user.id,
        filename="alex-master.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
        is_active=True,
    )
    db.add(master)
    await db.flush()
    sj = SavedJob(user_id=user.id, job_listing_id=listing.id)
    if own_resume:
        mine = Resume(
            user_id=user.id,
            filename="alex-platform.pdf",
            mime_type="application/pdf",
            file_size_bytes=3,
        )
        db.add(mine)
        await db.flush()
        sj.resume_id = mine.id
    if track:
        kind = Resume(
            user_id=user.id,
            filename="alex-devops.pdf",
            mime_type="application/pdf",
            file_size_bytes=3,
        )
        db.add(kind)
        await db.flush()
        t = ResumeTrack(user_id=user.id, name="DevOps", resume_id=kind.id)
        db.add(t)
        await db.flush()
        sj.track_id = t.id
    if letter:
        doc = GeneratedDocument(
            user_id=user.id,
            job_listing_id=listing.id,
            document_type="cover_letter",
            content="Dear Northwind Labs team, ...",
        )
        db.add(doc)
        await db.flush()
        sj.cover_letter_id = doc.id
    db.add(sj)
    if await db.get(ApplicationProfile, user.id) is None:
        db.add(
            ApplicationProfile(
                user_id=user.id,
                **(profile or {"first_name": "Alex", "last_name": "Rivera"}),
            )
        )
    await db.commit()
    return sj


async def _start(client: AsyncClient, sj: SavedJob, mode: str = "page") -> dict:
    r = await client.post(
        f"{BASE}/app", json={"saved_job_id": str(sj.id), "mode": mode}
    )
    assert r.status_code == 201, r.text
    return r.json()


async def _filling(client, db, user, mode="page", **kw) -> tuple[str, SavedJob]:
    sj = await _job(db, user, letter=True, **kw)
    run = await _start(client, sj, mode)
    r = await client.post(f"{BASE}/{run['id']}/files-ok", json={})
    assert r.status_code == 200, r.text
    return run["id"], sj


def _box(q, a="", **kw) -> dict:
    return {"q": q, "a": a, "by": "job_catcher" if a else None, **kw}


INFO = [
    _box("First name", "Alex", required=True, **{"from": "profile"}),
    _box("Last name", "Rivera", required=True, **{"from": "profile"}),
    _box("Email", "alex@example.com", required=True, **{"from": "profile"}),
]
FINAL = [
    _box("Why Northwind?", "I like the team.", **{"from": "saved"}),
    _box("Notes", ""),
]


async def _report(client, rid, *, step="My Information", boxes=INFO, url=STEP_1, **kw):
    r = await client.post(
        f"{BASE}/{rid}/step-report",
        json={"url": url, "title": "Apply", "step": step, "boxes": boxes, **kw},
    )
    return r


async def _state(db: AsyncSession, user: User) -> dict:
    return await svc.extension_state(db, user.id)


async def _run(client, rid) -> dict:
    r = await client.get(f"{BASE}/{rid}")
    assert r.status_code == 200
    return r.json()


async def _event(client, rid, kind, url=STEP_2, words=None):
    r = await client.post(
        f"{BASE}/{rid}/event", json={"kind": kind, "url": url, "words": words}
    )
    assert r.status_code == 200, r.text
    return r.json()


# --------------------------------------------------------------------------- #
# prepare
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_start_waits_for_the_files_ok(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True, own_resume=True)
    run = await _start(client, sj)
    assert run["status"] == "prepare" and run["driver"] == "app"
    assert run["files"]["resume"]["filename"] == "alex-platform.pdf"
    assert run["files"]["resume"]["from"] == "job"
    assert run["files"]["letter"]["from"] == "job"
    assert run["claude_stopped"] is False and run["ask_if_sent"] is False
    state = await _state(db_session, test_user)
    assert state["driver"] == "app" and state["guard"] is True
    assert state["drive"]["fill"] is False and state["cover_letter_id"] is None
    # Not filled yet: Job Catcher's step reports are refused.
    assert (await _report(client, run["id"])).status_code == 409
    # Nor any later step.
    for path in ("step-ok", "final-ok"):
        assert (await client.post(f"{BASE}/{run['id']}/{path}")).status_code == 400


@pytest.mark.asyncio
async def test_the_resume_types_resume_then_the_master(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, track=True)
    run = await _start(client, sj)
    assert run["files"]["resume"] == {
        "id": run["files"]["resume"]["id"],
        "filename": "alex-devops.pdf",
        "from": "type",
    }
    await client.post(f"{BASE}/{run['id']}/stop")
    sj.resume_usual = True  # "your usual résumé": not the type's
    await db_session.commit()
    run = await _start(client, sj)
    assert run["files"]["resume"]["from"] == "master"
    assert run["files"]["resume"]["filename"] == "alex-master.pdf"


@pytest.mark.asyncio
async def test_no_letter_needs_a_choice(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    run = await _start(client, sj)
    rid = run["id"]
    assert run["files"]["letter"] is None
    r = await client.post(f"{BASE}/{rid}/files-ok", json={})
    assert r.status_code == 400 and "No letter" in r.json()["detail"]
    assert (await _run(client, rid))["status"] == "prepare"
    r = await client.post(f"{BASE}/{rid}/files-ok", json={"no_letter": True})
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "filling" and body["files"]["no_letter"] is True
    assert body["files"]["ok_at"]
    state = await _state(db_session, test_user)
    assert state["drive"]["fill"] is True and state["cover_letter_id"] is None
    assert state["resume_id"] == body["files"]["resume"]["id"]
    # OK'd once.
    r = await client.post(f"{BASE}/{rid}/files-ok", json={"no_letter": True})
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_files_picked_by_the_user_must_be_theirs(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True)
    rid = (await _start(client, sj))["id"]
    other = await create_user(db_session, email="sam@example.com", name="Sam")
    theirs = Resume(
        user_id=other.id,
        filename="sam.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
    )
    letter = GeneratedDocument(
        user_id=other.id, document_type="cover_letter", content="Dear team"
    )
    db_session.add_all([theirs, letter])
    await db_session.commit()
    r = await client.post(f"{BASE}/{rid}/files-ok", json={"resume_id": str(theirs.id)})
    assert r.status_code == 404
    r = await client.post(
        f"{BASE}/{rid}/files-ok", json={"cover_letter_id": str(letter.id)}
    )
    assert r.status_code == 404
    mine = Resume(
        user_id=test_user.id,
        filename="alex-short.pdf",
        mime_type="application/pdf",
        file_size_bytes=3,
    )
    db_session.add(mine)
    await db_session.commit()
    r = await client.post(f"{BASE}/{rid}/files-ok", json={"resume_id": str(mine.id)})
    assert r.status_code == 200
    assert r.json()["files"]["resume"]["from"] == "you"
    state = await _state(db_session, test_user)
    assert state["resume_id"] == str(mine.id)
    assert state["cover_letter_id"] == str(sj.cover_letter_id)


# --------------------------------------------------------------------------- #
# The whole application, Page by page
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_page_by_page_start_to_sent(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, sj = await _filling(client, db_session, test_user)
    guards = []

    async def guard():
        guards.append((await _state(db_session, test_user))["guard"])

    await guard()
    # Step 1, a required box Job Catcher couldn't fill: Needs you.
    boxes = [*INFO, _box("Phone", "", required=True, options=["Mobile", "Home"])]
    r = await _report(client, rid, boxes=boxes, resume="attached")
    assert r.status_code == 200 and r.json()["status"] == "needs_you"
    run = await _run(client, rid)
    assert [n["q"] for n in run["needs"]] == ["Phone"]
    assert run["needs"][0]["options"] == ["Mobile", "Home"]
    await guard()
    # A photo of the step is asked for (the apply log).
    reqs = (await _state(db_session, test_user))["requests"]
    assert [q["kind"] for q in reqs] == ["photo"]
    # The user answers it: Job Catcher puts it in.
    r = await client.post(
        f"{BASE}/{rid}/step-fixes", json={"fixes": [{"q": "Phone", "to": "Mobile"}]}
    )
    assert r.status_code == 200 and r.json()["status"] == "filling"
    assert r.json()["needs"] == []
    drive = (await _state(db_session, test_user))["drive"]
    assert [(f["q"], f["to"]) for f in drive["fixes"]] == [("Phone", "Mobile")]
    await guard()
    # Filled: the step's review.
    boxes[-1] = _box("Phone", "Mobile", required=True)
    r = await _report(client, rid, boxes=boxes, resume="attached")
    assert r.json()["status"] == "review"
    assert r.json()["drive"]["fixes"] == []  # done: the box holds it
    run = await _run(client, rid)
    assert run["paused_step"] and run["fixes"][0]["status"] == "done"
    rows = run["sheet"]["steps"][0]["rows"]
    assert {r["q"]: r.get("from") for r in rows}["First name"] == "profile"
    assert run["pages"][0]["step"] == run["paused_step"]
    await guard()
    # Looks good: Job Catcher goes on.
    r = await client.post(f"{BASE}/{rid}/step-ok")
    assert r.status_code == 200 and r.json()["status"] == "filling"
    drive = (await _state(db_session, test_user))["drive"]
    assert drive["go_on"]["n"] == 1 and drive["fill"] is True
    await guard()
    # The last step: the final check.
    r = await _report(client, rid, step="Review", boxes=FINAL, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"
    run = await _run(client, rid)
    assert run["final_ok"] is False
    assert all(i["ok"] for i in run["checklist"]), run["checklist"]
    await guard()
    # Submit and the thank-you page before the OK never count.
    await _event(client, rid, "submit_pressed")
    await _event(client, rid, "confirmation_seen", words="Thank you for applying")
    assert (await _run(client, rid))["status"] == "final_check"
    await guard()
    assert guards == [True] * len(guards)
    # The OK: the lock lifts; one press, then locked again.
    r = await client.post(f"{BASE}/{rid}/final-ok")
    assert r.status_code == 200 and r.json()["status"] == "submitting"
    state = await _state(db_session, test_user)
    assert state["guard"] is False and state["drive"]["final_ok"] is True
    await _event(client, rid, "submit_pressed")
    assert (await _state(db_session, test_user))["guard"] is True
    await _event(client, rid, "confirmation_seen", words="Thank you for applying!")
    run = await _run(client, rid)
    assert run["status"] == "sent"
    await db_session.refresh(sj)
    assert sj.applied_receipt["confirmation"] == "Thank you for applying!"
    assert sj.applied_receipt["run_id"] == rid
    assert sj.applied_receipt["how"] == "confirmed"
    stage = await db_session.get(PipelineStage, sj.pipeline_stage_id)
    assert stage is not None and stage.name == "Applied"


@pytest.mark.asyncio
async def test_keep_going_never_stops_for_a_review(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user, mode="keep")
    r = await _report(client, rid)
    assert r.json()["status"] == "filling"
    assert r.json()["drive"]["go_on"]["n"] == 1
    r = await _report(
        client,
        rid,
        step="Questions",
        boxes=[_box("Years of Python", "4")],
        url=STEP_1 + "/2",
    )
    assert r.json()["status"] == "filling"
    assert r.json()["drive"]["go_on"]["n"] == 2
    r = await _report(client, rid, step="Review", boxes=FINAL, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"
    run = await _run(client, rid)
    assert [p["n"] for p in run["pages"]] == [1, 2, 3]
    assert all(e["kind"] != "step_check" for e in run["events"])


@pytest.mark.asyncio
async def test_a_fix_goes_back_through_job_catcher(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    assert (await _report(client, rid)).json()["status"] == "review"
    run = await _run(client, rid)
    key = run["paused_step"]
    r = await client.post(
        f"{BASE}/{rid}/step-fixes",
        json={"fixes": [{"q": "Email", "to": "alex.r@example.com"}]},
    )
    assert r.json()["status"] == "filling" and r.json()["paused_step"] is None
    # Job Catcher hears which step it last reported, to match fixes to it (045 B).
    drive = (await _state(db_session, test_user))["drive"]
    assert drive["step"] == key
    assert drive["fixes"][0]["step"] == key
    fix = r.json()["fixes"][0]
    assert fix["step"] == key and fix["status"] == "sent"
    # Job Catcher put it in: the step comes back for a look.
    boxes = [*INFO[:2], _box("Email", "alex.r@example.com", required=True)]
    r = await _report(client, rid, boxes=boxes)
    assert r.json()["status"] == "review"
    assert (await _run(client, rid))["fixes"][0]["status"] == "done"
    # A step looked over isn't stopped at again (the user went back to it).
    await client.post(f"{BASE}/{rid}/step-ok")
    r = await _report(client, rid, boxes=boxes)
    assert r.json()["status"] == "filling"


@pytest.mark.asyncio
async def test_waiting_sheet_fixes_go_with_looks_good(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    await _report(client, rid)
    key = (await _run(client, rid))["paused_step"]
    r = await client.post(
        f"{BASE}/{rid}/fixes", json={"step": key, "q": "Last name", "to": "Rivera-Diaz"}
    )
    assert r.status_code == 200
    r = await client.post(f"{BASE}/{rid}/step-ok")
    assert r.json()["status"] == "filling"
    drive = (await _state(db_session, test_user))["drive"]
    # Job Catcher makes the fix first, then reports; no go-on yet.
    assert drive["go_on"] is None
    assert [f["to"] for f in drive["fixes"]] == ["Rivera-Diaz"]


@pytest.mark.asyncio
async def test_going_on_by_hand_counts_as_looked_over(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    await _report(client, rid)
    first = (await _run(client, rid))["paused_step"]
    # The user pressed the site's Next themselves: the next step reports.
    r = await _report(
        client, rid, step="Questions", boxes=[_box("Years of Python", "4")]
    )
    assert r.json()["status"] == "review"
    run = await _run(client, rid)
    assert run["paused_step"] != first
    steps = {s["key"]: s for s in run["sheet"]["steps"]}
    assert steps[first]["checked"] is True
    # The step being looked at, read again, changes nothing.
    r = await _report(
        client, rid, step="Questions", boxes=[_box("Years of Python", "5")]
    )
    assert r.json()["status"] == "review"


# --------------------------------------------------------------------------- #
# The final check and the Submit lock
# --------------------------------------------------------------------------- #


async def _at_final(client, db, user, boxes=FINAL, **kw):
    rid, sj = await _filling(client, db, user, mode="keep", **kw)
    await _report(client, rid, resume="attached", cover_letter="attached")
    r = await _report(client, rid, step="Review", boxes=boxes, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check", r.text
    return rid, sj


@pytest.mark.asyncio
async def test_open_items_need_an_ok_anyway(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    boxes = [*FINAL, _box("Middle name", "Q"), _box("Sponsorship", "", check=True)]
    rid, _sj = await _at_final(client, db_session, test_user, boxes=boxes)
    run = await _run(client, rid)
    open_ = [i["key"] for i in run["checklist"] if not i["ok"]]
    assert open_ == ["checks"]
    r = await client.post(f"{BASE}/{rid}/final-ok", json={})
    assert r.status_code == 400 and "1 thing still needs a look" in r.json()["detail"]
    assert (await _state(db_session, test_user))["guard"] is True
    # 045 C review: a bare "OK anyway" isn't one; nor one for other items.
    r = await client.post(f"{BASE}/{rid}/final-ok", json={"accept_open": True})
    assert r.status_code == 422
    r = await client.post(f"{BASE}/{rid}/final-ok", json={"accept_open": ["names"]})
    assert r.status_code == 400 and "1 thing still needs a look" in r.json()["detail"]
    assert (await _state(db_session, test_user))["guard"] is True
    r = await client.post(f"{BASE}/{rid}/final-ok", json={"accept_open": ["checks"]})
    assert r.status_code == 200 and r.json()["status"] == "submitting"
    assert (await _state(db_session, test_user))["guard"] is False
    # OK'd once.
    assert (await client.post(f"{BASE}/{rid}/final-ok")).status_code == 400


@pytest.mark.asyncio
async def test_a_required_box_at_the_end_is_needs_you_first(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user, mode="keep")
    boxes = [*FINAL, _box("Signature", "", required=True)]
    r = await _report(client, rid, step="Review", boxes=boxes, url=STEP_2, final=True)
    assert r.json()["status"] == "needs_you"
    boxes[-1] = _box("Signature", "Alex Rivera", required=True)
    r = await _report(client, rid, step="Review", boxes=boxes, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"


@pytest.mark.asyncio
async def test_a_fix_at_the_final_check_goes_round_again(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    r = await client.post(
        f"{BASE}/{rid}/step-fixes",
        json={"fixes": [{"q": "Why Northwind?", "to": "The platform team."}]},
    )
    assert r.json()["status"] == "filling" and r.json()["final_ok"] is False
    assert (await _state(db_session, test_user))["guard"] is True
    boxes = [_box("Why Northwind?", "The platform team."), FINAL[1]]
    r = await _report(client, rid, step="Review", boxes=boxes, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"
    assert (await client.post(f"{BASE}/{rid}/final-ok")).status_code == 200


@pytest.mark.asyncio
async def test_a_report_while_at_the_final_check_refreshes_it(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    boxes = [*FINAL, _box("Sponsorship", "", check=True)]
    r = await _report(client, rid, step="Review", boxes=boxes, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"
    run = await _run(client, rid)
    assert [i["key"] for i in run["checklist"] if not i["ok"]] == ["checks"]
    # The user went back to an earlier step on the site: filling again.
    r = await _report(client, rid)
    assert r.json()["status"] == "filling"
    assert (await _state(db_session, test_user))["guard"] is True


@pytest.mark.asyncio
async def test_going_back_after_the_ok_locks_submit_again(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    await client.post(f"{BASE}/{rid}/final-ok")
    assert (await _state(db_session, test_user))["guard"] is False
    # Still on the last step: nothing changes.
    r = await _report(client, rid, step="Review", boxes=FINAL, url=STEP_2, final=True)
    assert r.json()["status"] == "submitting"
    r = await _report(client, rid)
    assert r.json()["status"] == "filling"
    run = await _run(client, rid)
    assert run["final_ok"] is False and run["review"] is None
    assert (await _state(db_session, test_user))["guard"] is True


@pytest.mark.asyncio
async def test_a_turned_down_press_unlocks_one_more_try(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    await client.post(f"{BASE}/{rid}/final-ok")
    await _event(client, rid, "submit_pressed")
    assert (await _state(db_session, test_user))["guard"] is True
    await _event(client, rid, "submit_failed", words="Phone is required")
    assert (await _state(db_session, test_user))["guard"] is False
    run = await _run(client, rid)
    assert run["status"] == "submitting"


@pytest.mark.asyncio
async def test_not_sent_goes_back_to_the_final_check(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    await client.post(f"{BASE}/{rid}/final-ok")
    await _event(client, rid, "submit_pressed")
    r = await client.post(f"{BASE}/{rid}/not-sent")
    assert r.status_code == 200 and r.json()["status"] == "final_check"
    assert r.json()["final_ok"] is False
    assert (await _state(db_session, test_user))["guard"] is True


@pytest.mark.asyncio
async def test_i_sent_it_keeps_a_receipt_too(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, sj = await _at_final(client, db_session, test_user)
    # Not before the final OK.
    assert (await client.post(f"{BASE}/{rid}/sent")).status_code == 400
    await client.post(f"{BASE}/{rid}/final-ok")
    r = await client.post(f"{BASE}/{rid}/sent")
    assert r.status_code == 200 and r.json()["status"] == "sent"
    await db_session.refresh(sj)
    assert sj.applied_receipt["how"] == "you"
    assert sj.applied_receipt["confirmation"] is None


@pytest.mark.asyncio
async def test_did_you_apply_only_after_a_press(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _at_final(client, db_session, test_user)
    await client.post(f"{BASE}/{rid}/final-ok")
    run = await db_session.get(ApplyRun, uuid.UUID(rid))
    run.last_activity_at = svc._now() - svc.ASK_IF_SENT_AFTER * 3
    assert svc.ask_if_sent(run) is False  # nobody pressed it yet
    run.review = {
        **run.review,
        "pressed_at": svc._iso(svc._now() - svc.PRESSED_GRACE * 2),
    }
    assert svc.ask_if_sent(run) is True
    assert svc.claude_stopped(run) is False


# --------------------------------------------------------------------------- #
# Stop, one open run, ownership, Claude runs apart
# --------------------------------------------------------------------------- #


async def _to(client, db, user, where: str) -> str:
    sj = await _job(db, user, letter=True)
    rid = (await _start(client, sj))["id"]
    if where == "prepare":
        return rid
    await client.post(f"{BASE}/{rid}/files-ok", json={})
    if where == "filling":
        return rid
    if where == "needs_you":
        await _report(client, rid, boxes=[_box("Phone", "", required=True)])
        return rid
    await _report(client, rid)
    if where == "review":
        return rid
    await client.post(f"{BASE}/{rid}/step-ok")
    await _report(client, rid, step="Review", boxes=FINAL, url=STEP_2, final=True)
    if where == "final_check":
        return rid
    await client.post(f"{BASE}/{rid}/final-ok")
    return rid


WHERE = ("prepare", "filling", "needs_you", "review", "final_check", "submitting")


@pytest.mark.asyncio
@pytest.mark.parametrize("where", WHERE)
async def test_stop_at_any_point(
    where, client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid = await _to(client, db_session, test_user, where)
    assert (await _run(client, rid))["status"] == where
    r = await client.post(f"{BASE}/{rid}/stop")
    assert r.status_code == 200 and r.json()["status"] == "stopped"
    assert (await _state(db_session, test_user))["run_id"] is None
    for path in ("files-ok", "step-ok", "final-ok"):
        r = await client.post(f"{BASE}/{rid}/{path}", json={})
        assert r.status_code == 400, path
    assert (await _report(client, rid)).status_code == 400
    # A new run can start.
    sj = await _job(db_session, test_user)
    assert (await _start(client, sj))["status"] == "prepare"


@pytest.mark.asyncio
@pytest.mark.parametrize("where", WHERE[:-1])
async def test_the_lock_holds_until_the_final_ok(
    where, client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid = await _to(client, db_session, test_user, where)
    state = await _state(db_session, test_user)
    assert state["run_id"] == rid and state["guard"] is True
    assert state["drive"]["final_ok"] is False
    run = await db_session.get(ApplyRun, uuid.UUID(rid))
    # Even a review record saying "submit" never lifts it on an app run.
    run.review = {"round": 1, "decision": "submit"}
    assert svc._guarded(run) is True
    assert drv.submit_allowed(run) is False


@pytest.mark.asyncio
async def test_one_open_run_per_user(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True)
    rid = (await _start(client, sj))["id"]
    r = await client.post(f"{BASE}/app", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 409 and r.json()["open_run_id"] == rid
    assert r.json()["open_company"] == "Northwind Labs"
    # Apply with Claude can't start beside it either, nor the other way.
    r = await client.post(BASE, json={"saved_job_id": str(sj.id)})
    assert r.status_code == 409 and r.json()["open_run_id"] == rid
    await client.post(f"{BASE}/{rid}/stop")
    r = await client.post(BASE, json={"saved_job_id": str(sj.id)})
    assert r.status_code == 201 and r.json()["driver"] == "claude"
    r = await client.post(f"{BASE}/app", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["prepare", "final_check"])
async def test_the_database_holds_one_open_run_in_the_new_statuses(
    status, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    for _ in range(2):
        db_session.add(
            ApplyRun(
                user_id=test_user.id,
                saved_job_id=sj.id,
                status=status,
                driver="app",
                playbook_version="t",
            )
        )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_starting_is_rate_limited(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user)
    codes = [
        (
            await client.post(f"{BASE}/app", json={"saved_job_id": str(sj.id)})
        ).status_code
        for _ in range(11)
    ]
    assert codes == [201] + [409] * 9 + [429]


@pytest.mark.asyncio
async def test_only_the_owner(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    other = await create_user(db_session, email="sam@example.com", name="Sam")
    sj = await _job(db_session, other)
    # Someone else's job can't be started.
    r = await client.post(f"{BASE}/app", json={"saved_job_id": str(sj.id)})
    assert r.status_code == 404
    run = await drv.start(db_session, other, sj.id)
    await db_session.commit()
    for path in ("files-ok", "step-ok", "step-fixes", "final-ok", "stop"):
        body = {"fixes": [{"q": "a", "to": "b"}]} if path == "step-fixes" else {}
        r = await client.post(f"{BASE}/{run.id}/{path}", json=body)
        assert r.status_code == 404, path
    assert (await _report(client, str(run.id))).status_code == 404
    assert (await client.get(f"{BASE}/{run.id}")).status_code == 404


@pytest.mark.asyncio
async def test_claude_runs_never_take_app_steps_and_claude_never_drives_app_runs(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    sj = await _job(db_session, test_user, letter=True)
    r = await client.post(BASE, json={"saved_job_id": str(sj.id)})
    claude = r.json()
    assert claude["driver"] == "claude" and "files" not in claude
    state = await _state(db_session, test_user)
    assert state["driver"] == "claude" and "drive" not in state
    for path in ("files-ok", "step-ok", "final-ok"):
        r = await client.post(f"{BASE}/{claude['id']}/{path}", json={})
        assert r.status_code == 400 and "Claude" in r.json()["detail"]
    assert (await _report(client, claude["id"])).status_code == 400
    await client.post(f"{BASE}/{claude['id']}/stop")
    rid = (await _start(client, sj))["id"]
    with pytest.raises(ValueError, match="Apply for me"):
        await svc.for_agent(db_session, test_user.id, rid)
    with pytest.raises(ValueError, match="Apply for me"):
        await svc.for_agent(db_session, test_user.id, None)


@pytest.mark.asyncio
async def test_step_reports_are_trimmed(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    boxes = [
        *INFO,
        _box("Password", "hunter2"),
        _box("Card number", "4111"),
        {"q": "", "a": "x"},
    ]
    r = await _report(client, rid, boxes=boxes)
    assert r.status_code == 200
    rows = (await _run(client, rid))["sheet"]["steps"][0]["rows"]
    assert [row["q"] for row in rows] == ["First name", "Last name", "Email"]
    r = await _report(client, rid, url="javascript:alert(1)")
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_each_step_has_one_page_in_the_apply_log(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user, mode="keep")
    await _report(client, rid)
    await _report(client, rid)  # the same step again
    await _report(client, rid, step="Questions", boxes=[_box("Years", "4")])
    run = await _run(client, rid)
    assert [(p["n"], p["title"]) for p in run["pages"]] == [(1, "Apply"), (2, "Apply")]
    reqs = list(
        await db_session.scalars(
            select(ApplyRequest).where(ApplyRequest.run_id == uuid.UUID(rid))
        )
    )
    # Only the newest photo request waits; the older ones were replaced.
    assert [r.status for r in reqs].count("pending") == 1
    assert "careers.northwind.example" in (await _state(db_session, test_user))["hosts"]


# --------------------------------------------------------------------------- #
# Review fixes: Continue / Keep going on an app run, which sites join
# --------------------------------------------------------------------------- #


@pytest.mark.asyncio
async def test_the_old_continue_route_goes_on_like_looks_good(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    assert (await _report(client, rid)).json()["status"] == "review"
    r = await client.post(f"{BASE}/{rid}/continue")
    assert r.status_code == 200 and r.json()["status"] == "filling"
    assert r.json()["paused_step"] is None
    assert (await _state(db_session, test_user))["drive"]["go_on"]["n"] == 1


@pytest.mark.asyncio
async def test_keep_going_while_a_step_waits_goes_on(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user)
    assert (await _report(client, rid)).json()["status"] == "review"
    r = await client.patch(f"{BASE}/{rid}/mode", json={"mode": "keep"})
    assert r.status_code == 200
    assert r.json()["status"] == "filling" and r.json()["mode"] == "keep"
    assert (await _state(db_session, test_user))["drive"]["go_on"]["n"] == 1
    # The next step doesn't stop for a look.
    r = await _report(client, rid, step="Questions", boxes=[_box("Years", "4")])
    assert r.json()["status"] == "filling"
    # Back to Page by page: the next step waits again.
    r = await client.patch(f"{BASE}/{rid}/mode", json={"mode": "page"})
    assert r.json()["status"] == "filling"
    r = await _report(client, rid, step="Links", boxes=[_box("Website", "x.example")])
    assert r.json()["status"] == "review"


@pytest.mark.parametrize(
    ("host", "hosts", "late", "ok"),
    [
        ("careers.northwind.example", ["careers.northwind.example"], True, True),
        ("jobs.northwind.example", ["careers.northwind.example"], False, True),
        ("jobs.northwind.example", ["careers.northwind.example"], True, False),
        ("northwind.wd5.myworkdayjobs.com", ["careers.northwind.example"], False, True),
        ("northwind.wd5.myworkdayjobs.com", ["careers.northwind.example"], True, False),
        ("evil.example", ["careers.northwind.example"], False, False),
        # Another company's tenant on a shared application site.
        (
            "globex.wd1.myworkdayjobs.com",
            ["northwind.wd5.myworkdayjobs.com"],
            True,
            False,
        ),
        ("apply.northwind.co.uk", ["jobs.northwind.co.uk"], False, True),
        ("apply.globex.co.uk", ["jobs.northwind.co.uk"], False, False),
        ("", ["careers.northwind.example"], False, False),
    ],
)
def test_which_sites_join_the_application(host, hosts, late, ok):
    assert drv.site_allowed(host, hosts, late=late) is ok


@pytest.mark.asyncio
async def test_a_step_on_another_site_is_refused(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    rid, _sj = await _filling(client, db_session, test_user, mode="keep")
    r = await _report(client, rid, url="https://evil.example/apply")
    assert r.status_code == 400 and "isn't part" in r.json()["detail"]
    # The company's own other site, and its Workday, join the application.
    r = await _report(client, rid, url="https://jobs.northwind.example/apply")
    assert r.status_code == 200
    workday = "https://northwind.wd5.myworkdayjobs.com/en-US/External/apply"
    r = await _report(client, rid, step="Questions", boxes=FINAL[:1], url=workday)
    assert r.status_code == 200
    hosts = (await _state(db_session, test_user))["hosts"]
    assert "jobs.northwind.example" in hosts
    assert "northwind.wd5.myworkdayjobs.com" in hosts
    assert "evil.example" not in hosts
    # From the final check on, no new site joins.
    r = await _report(client, rid, step="Review", boxes=FINAL, url=STEP_2, final=True)
    assert r.json()["status"] == "final_check"
    r = await _report(client, rid, url="https://apply.northwind.example/next")
    assert r.status_code == 400
    await client.post(f"{BASE}/{rid}/final-ok")
    r = await _report(client, rid, url="https://apply.northwind.example/next")
    assert r.status_code == 400
    assert (await _run(client, rid))["status"] == "submitting"


@pytest.mark.asyncio
async def test_save_for_next_time_reaches_job_catcher(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    """045 C: "Save for next time" is on unless the user turns it off; Job
    Catcher is told per fix whether to keep the answer."""
    rid, _sj = await _filling(client, db_session, test_user)
    boxes = [
        *INFO,
        _box("Phone", "", required=True, options=["Mobile", "Home"]),
        _box("Pronouns", "", required=True),
    ]
    r = await _report(client, rid, boxes=boxes)
    assert r.json()["status"] == "needs_you"
    r = await client.post(
        f"{BASE}/{rid}/step-fixes",
        json={
            "fixes": [
                {"q": "Phone", "to": "Mobile"},
                {"q": "Pronouns", "to": "They/them", "keep": False},
            ]
        },
    )
    assert r.status_code == 200, r.text
    drive = (await _state(db_session, test_user))["drive"]
    assert {f["q"]: f["keep"] for f in drive["fixes"]} == {
        "Phone": True,
        "Pronouns": False,
    }
