"""Apply for me: an application the app drives, no AI (spec 045).

Apply with Claude's run (services/apply_runs) with "Claude decides the next
step" replaced by a few rules here. Job Catcher fills each step and reports
it; the app says what's next:

    prepare ─(files OK)─► filling ─┬─► needs_you ─(answers)─► filling
                                   ├─► review ─(OK / fix)─► filling  (Page by page)
                                   ├─► filling, go on                (Keep going)
                                   └─► final_check ─(OK)─► submitting ─► sent

- **prepare**: the files are picked in order (the job's own résumé and
  letter → its résumé type's résumé → the master résumé) and shown for the
  user's OK. A job with no résumé of its own gets one built for it (and a
  letter from the user's stories), proposed with the match before/after and
  saved as the job's only at the OK (``apply_tailor``, 049 C). A job with no
  letter waits for "No letter" or a pick.
- **Each step**: required boxes still empty → ``needs_you``; the site's last
  Submit seen on the step → ``final_check``; else Page by page → ``review``
  (the user's "Looks good" or a fix), Keep going → on to the next step.
- **final_check**: files attached, required boxes filled, names in the right
  boxes, personal answers as the user set them, nothing left to check. The
  Submit lock (``apply_runs._guarded``) lifts ONLY after the user's OK here,
  never by itself; the user then presses the site's Submit.
- **sent**: Job Catcher sees the confirmation page after that press; the job
  moves to Applied with a receipt (``saved_jobs.applied_receipt``).

Stop works at any point (``apply_runs.stop_run``). Claude never drives these
runs (``apply_runs.for_agent`` refuses them), and Claude runs never come here.

The decisions are pure functions (tested on their own); the rest is thin I/O
on the run, through ``apply_runs``' lock and helpers.
"""

import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.application_profile import ApplicationProfile
from app.models.apply import (
    APPLY_FILLING,
    APPLY_FINAL_CHECK,
    APPLY_MODE_PAGE,
    APPLY_NEEDS_YOU,
    APPLY_OPEN,
    APPLY_PREPARE,
    APPLY_REVIEW,
    APPLY_SUBMITTING,
    DRIVER_APP,
    REQUEST_PHOTO,
    ApplyRun,
)
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import apply_runs as runs
from app.services import apply_sheet as sheet_svc
from app.services import cover_letters, master_profile
from app.utils.web_address import public_web_url

# What a step report's files said, best first (apply_runs.RESUME_STATES).
FILE_STATES = ("attached", "unverified", "failed", "no_file", "no_box")
# Where a run can take a step report: the steps being filled or looked at.
REPORT_STATUSES = (
    APPLY_FILLING,
    APPLY_NEEDS_YOU,
    APPLY_REVIEW,
    APPLY_FINAL_CHECK,
    APPLY_SUBMITTING,
)
NEXT = "next"  # not a status: go on to the next step
MAX_CHECKS = 40
MAX_NEEDS = 40

CHECK_LABELS = {
    "files": "Files attached",
    "required": "Every required box filled",
    "names": "Your names in the right boxes",
    "sensitive": "Personal answers as you set them",
    "checks": "Nothing left to check",
}


class NotAppRun(ValueError):
    """The run is Apply with Claude's, not the app's."""


# --------------------------------------------------------------------------- #
# Pure decisions
# --------------------------------------------------------------------------- #


def pick_files(
    *,
    job_resume: dict | None,
    type_resume: dict | None,
    master: dict | None,
    job_letter: dict | None,
) -> dict[str, Any]:
    """The files to show for OK, in order: the job's own résumé, else its
    résumé type's, else the master résumé; the job's own letter, else none
    (the user picks one or says "No letter")."""
    resume = None
    for found, source in (
        (job_resume, "job"),
        (type_resume, "type"),
        (master, "master"),
    ):
        if found:
            resume = {**found, "from": source}
            break
    letter = {**job_letter, "from": "job"} if job_letter else None
    return {"resume": resume, "letter": letter, "no_letter": False, "ok_at": None}


def next_after_step(*, mode: str, needs: list, final: bool, checked: bool) -> str:
    """What follows a step Job Catcher filled: the user's boxes first, then
    the final check on the last step, then (Page by page) the step's review,
    else on to the next step."""
    if needs:
        return APPLY_NEEDS_YOU
    if final:
        return APPLY_FINAL_CHECK
    if (mode or APPLY_MODE_PAGE) == APPLY_MODE_PAGE and not checked:
        return APPLY_REVIEW
    return NEXT


def _empty(row: dict[str, Any]) -> bool:
    return not str(row.get("a") or "").strip()


def needs_of(step: dict | None) -> list[dict[str, Any]]:
    """The step's required boxes still empty, and the boxes the site shows an
    error by ("Error - Degree required", 0.55.1, with the site's words as
    ``why``), with the site's own choices (the app shows them as buttons).
    ``k`` tells a question asked twice on one step apart."""
    out: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    for row in (step or {}).get("rows") or []:
        nq = sheet_svc.norm(row.get("q"))
        seen[nq] = seen.get(nq, 0) + 1
        err = str(row.get("err") or "").strip()
        if not ((sheet_svc.is_required(row) and _empty(row)) or err):
            continue
        item: dict[str, Any] = {
            "step": step["key"],
            "q": row.get("q"),
            "k": seen[nq],
        }
        if row.get("options"):
            item["options"] = row["options"]
            if row.get("free"):
                item["free"] = True
        if err:
            item["why"] = err
        out.append(item)
    return out[:MAX_NEEDS]


def has_errors(step: dict | None) -> bool:
    """The site shows an error by one of the step's boxes."""
    return any(str(r.get("err") or "").strip() for r in (step or {}).get("rows") or [])


# Why Job Catcher couldn't put an answer in (0.55.1), in the user's words.
FIX_WHY = {
    "not_here": "Job Catcher couldn't find this box on the page showing. "
    "Answer it on the page, or open that step and try again.",
    "timeout": "The page didn't take it in time. Answer it on the page, or try again.",
    "error": "Job Catcher couldn't put it in. Answer it on the page, or try again.",
}
FIX_REASONS = ("no_option", "not_here", "yours", "timeout", "error")
MAX_WHY_CHOICES = 8


def fix_failed_why(reason: str, to: str, options: list[str]) -> str:
    """Why a fix didn't go in: for a list, the choices it has."""
    if reason == "no_option":
        shown = ", ".join(options[:MAX_WHY_CHOICES])
        more = "…" if len(options) > MAX_WHY_CHOICES else ""
        if shown:
            return f"No choice matches '{to}' — pick one: {shown}{more}"
        return f"No choice matches '{to}'. Pick one of the list's choices."
    return FIX_WHY.get(reason) or FIX_WHY["error"]


def needs_after_fixes(
    step: dict | None, failed: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Needs you after fixes Job Catcher couldn't put in: each of them (with
    why, and the box's choices), then the step's other open boxes."""
    first: list[dict[str, Any]] = []
    keys: set[tuple[str, int]] = set()
    for f in failed:
        key = (sheet_svc.norm(f.get("q")), int(f.get("k") or 1))
        if key in keys:
            continue
        keys.add(key)
        item: dict[str, Any] = {
            "step": f.get("step"),
            "q": f.get("q"),
            "k": key[1],
            "why": f.get("why"),
        }
        if f.get("options"):
            item["options"] = f["options"]
            if f.get("free"):
                item["free"] = True
        first.append(item)
    rest = [
        n
        for n in needs_of(step)
        if (sheet_svc.norm(n.get("q")), n.get("k", 1)) not in keys
    ]
    return [*first, *rest][:MAX_NEEDS]


def best_state(states: list[str | None]) -> str | None:
    known = [s for s in states if s in FILE_STATES]
    return min(known, key=FILE_STATES.index) if known else None


# The names rule (spec 044): each name in its own box. Boxes about someone
# else (an emergency contact, a reference, a manager) are never checked.
_OTHER_PERSON = re.compile(
    r"emergency|\breferen|\breferr|manager|supervisor|spouse|parent|guardian"
    r"|recruiter|relative|friend|employee who|contact person|signature",
    re.I,
)
_NAME_BOXES = (
    ("preferred_last_name", re.compile(r"prefer\w*\s+(last|family|sur)\s*name", re.I)),
    (
        "preferred_name",
        re.compile(
            r"prefer\w*\s+(first\s+)?name|name you('?d| would)? (like|prefer)"
            r"|nick\s?name|\bgo(es)? by\b",
            re.I,
        ),
    ),
    ("middle_name", re.compile(r"middle\s+name", re.I)),
    ("first_name", re.compile(r"\bfirst\s+name|given\s+name|forename", re.I)),
    ("last_name", re.compile(r"\b(last|family)\s+name|surname", re.I)),
)


def name_box(q: Any) -> str | None:
    """Which of the user's names a box asks for, else None."""
    text = str(q or "")
    if _OTHER_PERSON.search(text):
        return None
    for key, pattern in _NAME_BOXES:
        if pattern.search(text):
            return key
    return None


def _fold(a: Any) -> str:
    return re.sub(r"[^\w]+", " ", str(a or "").casefold()).strip()


def expected_names(profile: dict[str, Any]) -> dict[str, str]:
    """Each name box's right value: a preferred name is the legal one only
    when the profile has none (044's rule)."""
    p = {k: str(profile.get(k) or "").strip() for k in _NAMES}
    return {
        "first_name": p["first_name"],
        "last_name": p["last_name"],
        "middle_name": p["middle_name"],
        "preferred_name": p["preferred_name"] or p["first_name"],
        "preferred_last_name": p["preferred_last_name"] or p["last_name"],
    }


_NAMES = (
    "first_name",
    "last_name",
    "middle_name",
    "preferred_name",
    "preferred_last_name",
)

# Self-identification and text-message consent (Job Catcher's sensitiveKind,
# extension/src/autofill/classify/profileKeys.js).
_NOT_SENSITIVE = re.compile(
    r"sexual orientation|lgbtq?|transgender|pronoun|date of birth|birth ?date"
    r"|\bdob\b|marital|religio|pregnan",
    re.I,
)
_SENSITIVE = (
    ("hispanic", re.compile(r"hispanic|latin[ox]", re.I)),
    ("gender", re.compile(r"\bgender\b|\bsex\b", re.I)),
    ("race", re.compile(r"\brace\b|racial|ethnic", re.I)),
    ("veteran", re.compile(r"veteran|military|armed forces", re.I)),
    ("disability", re.compile(r"disab(?:led|ilit)|handicap", re.I)),
    (
        "sms_consent",
        re.compile(
            r"\b(text|sms)\b[\s\S]*\b(messages?|me|updates|alerts|notifications)\b"
            r"|\breceive (text|sms)\b",
            re.I,
        ),
    ),
)


def sensitive_kind(q: Any) -> str:
    text = str(q or "")
    if _NOT_SENSITIVE.search(text):
        return ""
    for kind, pattern in _SENSITIVE:
        if pattern.search(text):
            return kind
    return ""


def _box(step: dict, row: dict) -> dict[str, Any]:
    return {
        "step": step["key"],
        "title": step.get("title"),
        "q": row.get("q"),
        "a": row.get("a"),
    }


def _files_item(files: dict, steps: dict) -> dict[str, Any]:
    reports = [s for s in (steps or {}).values() if isinstance(s, dict)]
    resume = best_state([s.get("resume") for s in reports])
    letter = best_state([s.get("letter") for s in reports])
    problems: list[str] = []
    if resume not in (None, "attached", "no_box"):
        problems.append(
            "Your résumé may not be attached. Check the upload box."
            if (files or {}).get("resume")
            else "This application wants a résumé, and none was picked."
        )
    if not (files or {}).get("no_letter") and letter not in (
        None,
        "attached",
        "no_box",
    ):
        problems.append(
            "Your cover letter may not be attached. Check the upload box."
            if (files or {}).get("letter")
            else "This application wants a cover letter, and none was picked."
        )
    return {
        "ok": not problems,
        "detail": " ".join(problems) or None,
        "resume": resume,
        "letter": "none" if (files or {}).get("no_letter") else letter,
    }


def final_checklist(
    sheet: dict | None,
    fixes: Any,
    drive: dict | None,
    profile: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    """What the user looks over before the site's last Submit, one item per
    rule, each with the boxes it's about."""
    drive = drive or {}
    profile = profile or {}
    steps = (sheet or {}).get("steps") or []
    names = expected_names(profile)
    chosen = profile.get("sensitive_answers") or {}
    required, wrong_names, sensitive = [], [], []
    # The boxes a connected AI's fixes filled (spec 048).
    by_ai = {
        (f.get("step"), sheet_svc.norm(f.get("q")))
        for f in fixes or []
        if isinstance(f, dict) and f.get("by") == "ai"
    }
    for step in steps:
        for row in step.get("rows") or []:
            if sheet_svc.is_required(row) and _empty(row):
                required.append(_box(step, row))
            if _empty(row):
                continue
            key = name_box(row.get("q"))
            want = names.get(key or "", "")
            if key and want and _fold(row.get("a")) != _fold(want):
                wrong_names.append({**_box(step, row), "want": want})
            kind = sensitive_kind(row.get("q"))
            if not kind:
                continue
            setting = chosen.get(kind) if isinstance(chosen, dict) else None
            on = isinstance(setting, dict) and setting.get("on") is True
            picks = (
                [_fold(c) for c in (setting or {}).get("choices") or []] if on else []
            )
            if (step["key"], sheet_svc.norm(row.get("q"))) in by_ai:
                # A personal answer an AI put in: always the user's to look at.
                sensitive.append(_box(step, row))
            elif not on and row.get("by") == "job_catcher":
                # Off: only the user answers it; Job Catcher filled it anyway.
                sensitive.append(_box(step, row))
            elif on and picks and _fold(row.get("a")) not in picks:
                sensitive.append(_box(step, row))
    to_check = []
    for key, info in (drive.get("steps") or {}).items():
        step = sheet_svc.step_of(sheet, key)
        for q in (info or {}).get("checks") or []:
            row = sheet_svc.find_row(sheet, key, q) or {"q": q, "a": ""}
            to_check.append(_box(step or {"key": key, "title": key}, row))
    open_fixes = [
        {"step": f.get("step"), "q": f.get("q"), "a": f.get("to") or f.get("ask")}
        for f in fixes or []
        if isinstance(f, dict) and f.get("status") in ("waiting", "sent")
    ]
    files = _files_item(drive.get("files") or {}, drive.get("steps") or {})
    items = [
        {"key": "files", **files},
        {"key": "required", "ok": not required, "boxes": required},
        {"key": "names", "ok": not wrong_names, "boxes": wrong_names},
        {"key": "sensitive", "ok": not sensitive, "boxes": sensitive},
        {
            "key": "checks",
            "ok": not (to_check or open_fixes),
            "boxes": to_check,
            "fixes": open_fixes,
        },
    ]
    return [{**item, "label": CHECK_LABELS[item["key"]]} for item in items]


def open_items(items: list[dict[str, Any]]) -> list[str]:
    return [i["key"] for i in items if not i.get("ok")]


_SECOND_LEVEL = {"co", "com", "org", "net", "ac", "gov", "edu"}


def site_of(host: str) -> str:
    """A host's registrable site ("careers.acme.com" → "acme.com",
    "jobs.acme.co.uk" → "acme.co.uk"). A simple rule, no suffix list."""
    labels = [x for x in (host or "").lower().split(".") if x]
    if len(labels) >= 3 and labels[-2] in _SECOND_LEVEL and len(labels[-1]) == 2:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def site_allowed(host: str, hosts: list[str], *, late: bool) -> bool:
    """Whether a step report's page belongs to the application: a site it is
    already on; or, before the final check, the application's own flow (the
    same company site as one it's on, or a known application site like
    Workday, onto which the company's Apply leads). A shared application
    site's other tenants never count as the same site. At the final check
    and after, no new site joins (the confirmation check trusts them)."""
    if not host:
        return False
    if runs._on_host(host, hosts):
        return True
    if late:
        return False
    if runs._apply_site(host):
        return True
    return any(
        site_of(host) == site_of(h) and not runs._apply_site(h) for h in hosts if h
    )


def submit_allowed(run: ApplyRun) -> bool:
    """The only time Job Catcher lets the site's Submit through on an app
    run: the user OK'd the final check, and nobody has pressed it since
    (a second press would apply twice; a press the site turned down unlocks
    it again, apply_runs.extension_event)."""
    if run.driver != DRIVER_APP or run.status != APPLY_SUBMITTING:
        return False
    if not ((run.drive or {}).get("final") or {}).get("ok_at"):
        return False
    return not (run.review or {}).get("pressed_at")


# --------------------------------------------------------------------------- #
# What the app and Job Catcher see
# --------------------------------------------------------------------------- #


def public(run: ApplyRun) -> dict[str, Any]:
    """An app run's part of the run view: the files to OK, the boxes that
    need the user, the step to look over, the final check."""
    drive = run.drive or {}
    final = drive.get("final") or {}
    return {
        "files": drive.get("files"),
        "needs": (run.help or {}).get("items") or []
        if run.status == APPLY_NEEDS_YOU
        else [],
        "checklist": final.get("items")
        if run.status in (APPLY_FINAL_CHECK, APPLY_SUBMITTING) or final.get("ok_at")
        else None,
        "final_ok": bool(final.get("ok_at")),
        # Filling waits for the application's tab to show (0.55.1).
        "tab_hidden": bool(drive.get("hidden_at"))
        and run.status in (APPLY_FILLING, APPLY_NEEDS_YOU, APPLY_REVIEW),
    }


def for_job_catcher(run: ApplyRun) -> dict[str, Any]:
    """What Job Catcher does on an app run (045 B): fill the step on screen
    while filling; on a new ``go_on`` tell the user to press the form's Next
    (Job Catcher never presses Next, Continue or Submit); put in the user's
    fixes while the page shows their ``step`` (``step``: the key of the step
    last reported)."""
    drive = run.drive or {}
    return {
        "fill": run.status == APPLY_FILLING,
        "step": drive.get("last"),
        "go_on": drive.get("go_on"),
        "fixes": [
            {
                "id": f["id"],
                "step": f.get("step"),
                "q": f.get("q"),
                "k": f.get("k", 1),
                "to": f["to"],
                "keep": f.get("keep") is not False,
            }
            for f in run.fixes or []
            if isinstance(f, dict) and f.get("status") == "sent" and f.get("to")
        ],
        "final_ok": submit_allowed(run),
    }


def letter_id(run: ApplyRun) -> str | None:
    files = (run.drive or {}).get("files") or {}
    if files.get("no_letter") or not files.get("ok_at"):
        return None
    return (files.get("letter") or {}).get("id")


# --------------------------------------------------------------------------- #
# I/O: start, files OK, step reports, step OK / fix, final OK
# --------------------------------------------------------------------------- #


def _app_run(run: ApplyRun) -> None:
    if run.driver != DRIVER_APP:
        raise NotAppRun("This application is run by Claude, not by the app.")
    if run.status not in APPLY_OPEN:
        raise ValueError("This application has ended.")


async def _locked(db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID) -> ApplyRun:
    run = await runs._locked(db, user_id, run_id)
    _app_run(run)
    return run


def _drive(run: ApplyRun, **changes: Any) -> dict[str, Any]:
    run.drive = {**(run.drive or {}), **changes}
    return run.drive


async def _resume_info(db: AsyncSession, user_id: uuid.UUID, rid: Any) -> dict | None:
    if not rid:
        return None
    r = await db.get(Resume, rid)
    if r is None or r.user_id != user_id:
        return None
    return {"id": str(r.id), "filename": r.filename}


async def _letter_info(db: AsyncSession, user_id: uuid.UUID, lid: Any) -> dict | None:
    doc = await cover_letters.own_letter(db, user_id, lid)
    if doc is None:
        return None
    return {
        "id": str(doc.id),
        "filename": doc.file_name or await cover_letters.file_name(db, user_id),
    }


async def proposed_files(db: AsyncSession, user_id: uuid.UUID, sj: SavedJob) -> dict:
    type_rid = None
    if sj.track_id and not sj.resume_usual:
        type_rid = await db.scalar(
            select(ResumeTrack.resume_id).where(
                ResumeTrack.id == sj.track_id, ResumeTrack.user_id == user_id
            )
        )
    master = await master_profile.master_resume(db, user_id)
    return pick_files(
        job_resume=await _resume_info(db, user_id, sj.resume_id),
        type_resume=await _resume_info(db, user_id, type_rid),
        master={"id": str(master.id), "filename": master.filename} if master else None,
        job_letter=await _letter_info(db, user_id, sj.cover_letter_id),
    )


async def start(
    db: AsyncSession, user: User, saved_job_id: uuid.UUID, mode: str = APPLY_MODE_PAGE
) -> ApplyRun:
    """Apply for me: a run the app drives, waiting for the files OK. One open
    run per user (apply_runs.RunBusy)."""
    run = await runs.create_run(db, user, saved_job_id, mode=mode, driver=DRIVER_APP)
    sj = await runs._saved_job(db, run)
    # Imported here: the action layer (which apply_tailor builds with)
    # imports this module.
    from app.services import apply_tailor

    # Today's files first: building may commit (reading the master's
    # pieces), and the run must never be left without its files.
    files = await proposed_files(db, user.id, sj)
    _drive(run, files=files, steps={}, go_on=None, final=None)
    await db.flush()
    # No résumé of its own: one built for the job is proposed (049 C).
    _drive(run, files=await apply_tailor.propose(db, user, sj, files))
    await db.flush()
    return run


async def files_ok(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    *,
    resume_id: uuid.UUID | None = None,
    cover_letter_id: uuid.UUID | None = None,
    no_letter: bool = False,
) -> ApplyRun:
    """The user OK'd the files (or picked others): filling starts. Files
    built for the job (049 C) that weren't swapped for others become the
    job's own now, never before."""
    from app.services import apply_tailor  # see start()

    run = await _locked(db, user_id, run_id)
    if run.status != APPLY_PREPARE:
        raise ValueError("The files are already OK'd.")
    files = dict((run.drive or {}).get("files") or {})
    built = files.get("built") or {}
    sj = await runs._saved_job(db, run)
    # A built file goes only while the job still has none of its own: one
    # saved for the job during prepare (a pick, the builder sheet) wins.
    use_resume = resume_id is None and built.get("resume") and not sj.resume_id
    use_letter = (
        not no_letter
        and cover_letter_id is None
        and built.get("letter")
        and not sj.cover_letter_id
    )
    if resume_id is None and built.get("resume") and sj.resume_id:
        own = await _resume_info(db, user_id, sj.resume_id)
        if own:
            files["resume"] = {**own, "from": "job"}
    if (
        not no_letter
        and cover_letter_id is None
        and built.get("letter")
        and sj.cover_letter_id
    ):
        own = await _letter_info(db, user_id, sj.cover_letter_id)
        if own:
            files["letter"], files["no_letter"] = {**own, "from": "job"}, False
    if resume_id is not None:
        picked = await _resume_info(db, user_id, resume_id)
        if picked is None:
            raise LookupError("Résumé not found")
        files["resume"] = {**picked, "from": "you"}
    if no_letter:
        files["letter"], files["no_letter"] = None, True
    elif cover_letter_id is not None:
        letter = await _letter_info(db, user_id, cover_letter_id)
        if letter is None:
            raise LookupError("Cover letter not found")
        files["letter"], files["no_letter"] = {**letter, "from": "you"}, False
    elif not (files.get("letter") or use_letter):
        raise ValueError("Pick a cover letter, or No letter.")
    if use_resume or use_letter:
        user = await db.get(User, user_id)
        if use_resume:
            files["resume"] = await apply_tailor.save_resume(
                db, user, sj, built["resume"]
            )
        if use_letter:
            files["letter"] = await apply_tailor.save_letter(
                db, user, sj, built["letter"]
            )
            files["no_letter"] = False
    if built:
        # The record keeps the match, not the text.
        files["built"] = apply_tailor.for_view(built)
    files["ok_at"] = runs._iso(runs._now())
    _drive(run, files=files)
    resume = files.get("resume")
    run.resume_id = uuid.UUID(resume["id"]) if resume else None
    run.started_at = runs._now()
    runs._set(run, APPLY_FILLING)
    words = (resume or {}).get("filename") or "no résumé"
    letter = "no letter" if files.get("no_letter") else files["letter"]["filename"]
    runs._event(run, "files_ok", f"You OK'd the files: {words}, {letter}.")
    await db.flush()
    return run


def _report_rows(boxes: Any) -> tuple[list[dict[str, Any]], list[str]]:
    """A step report's boxes as sheet rows (never passwords or card numbers),
    and the boxes Job Catcher flagged "check this"."""
    rows, checks = [], []
    for b in (boxes or [])[: runs.MAX_LIVE_BOXES]:
        if not isinstance(b, dict):
            continue
        q = runs._text(b.get("q"), 300)
        if not q or runs.SENSITIVE.search(q):
            continue
        row: dict[str, Any] = {"q": q, "a": sheet_svc.answer_text(b.get("a"))}
        if b.get("by") == "job_catcher":
            row["by"] = "job_catcher"
        if b.get("from") in sheet_svc.SOURCES:
            row["from"] = b["from"]
        if isinstance(b.get("required"), bool):
            row["required"] = b["required"]
        err = runs._text(b.get("err"), 160)
        if err:
            row["err"] = err
        opts = sheet_svc.options_of(b.get("options"))
        if opts:
            row["options"] = opts
            if b.get("free") is True:
                row["free"] = True
        rows.append(row)
        if b.get("check") is True and len(checks) < MAX_CHECKS:
            checks.append(q)
    return rows, checks


def _page_for(run: ApplyRun, key: str, url: str, title: str, rows: list) -> dict:
    """The step's page in the apply log (one per step; a step reported again
    is updated, keeping its number and photos)."""
    pages = [dict(p) for p in run.pages or []]
    for page in pages:
        if page.get("step") == key:
            page.update(
                url=runs._text(url, 2000),
                answers=runs._plain(rows),
                at=runs._iso(runs._now()),
                photo="waiting",
            )
            run.pages = pages
            runs._add_host(run, url)
            return page
    return runs._new_page(run, url, title, rows, last=False, rnd=1, step=key)


def _go_on(run: ApplyRun, key: str) -> None:
    before = (run.drive or {}).get("go_on") or {}
    _drive(
        run,
        go_on={
            "step": key,
            "n": int(before.get("n") or 0) + 1,
            "at": runs._iso(runs._now()),
        },
    )


async def _profile(db: AsyncSession, user_id: uuid.UUID) -> dict[str, Any]:
    p = await db.get(ApplicationProfile, user_id)
    if p is None:
        return {}
    return {
        **{k: getattr(p, k) for k in _NAMES},
        "sensitive_answers": p.sensitive_answers,
    }


async def _final(db: AsyncSession, run: ApplyRun, key: str | None) -> list[dict]:
    items = final_checklist(
        run.sheet, run.fixes, run.drive, await _profile(db, run.user_id)
    )
    final = (run.drive or {}).get("final") or {}
    _drive(
        run,
        final={
            "step": key or final.get("step"),
            "items": items,
            "at": runs._iso(runs._now()),
            "ok_at": None,
        },
    )
    return items


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _leave_needs(run: ApplyRun) -> None:
    if run.status == APPLY_NEEDS_YOU:
        run.help = None


def _unlock_off(run: ApplyRun) -> None:
    """Back before the final OK: the Submit is locked again."""
    run.review = None
    final = (run.drive or {}).get("final")
    if final:
        _drive(run, final={**final, "ok_at": None})


async def _move(db: AsyncSession, run: ApplyRun, key: str, *, final: bool) -> None:
    """Decide what follows the step Job Catcher just reported."""
    step = sheet_svc.step_of(run.sheet, key)
    title = runs._step_title(run, key)
    needs = needs_of(step)
    what = next_after_step(
        mode=run.mode,
        needs=needs,
        final=final,
        checked=bool((step or {}).get("checked")),
    )
    _leave_needs(run)
    run.paused_step = None
    if what == APPLY_NEEDS_YOU:
        n = len(needs)
        runs._set(run, APPLY_NEEDS_YOU)
        run.help = {
            "kind": "question",
            "what": f"{_count(n, 'box', 'boxes')} on {title} "
            f"need{'s' if n == 1 else ''} you.",
            "from": APPLY_FILLING,
            "step": key,
            "items": needs,
            "at": runs._iso(runs._now()),
        }
        runs._event(run, "needs_you", run.help["what"])
    elif what == APPLY_FINAL_CHECK:
        runs._set(run, APPLY_FINAL_CHECK)
        items = await _final(db, run, key)
        left = len(open_items(items))
        runs._event(
            run,
            "final_check",
            "Last step: look it over before you press Submit."
            + (f" {left} thing{'s' if left != 1 else ''} to look at." if left else ""),
        )
    elif what == APPLY_REVIEW:
        runs._set(run, APPLY_REVIEW)
        run.paused_step = key
        runs._event(run, "step_check", f"{title} is filled: look it over.")
    else:
        runs._set(run, APPLY_FILLING)
        _go_on(run, key)
        runs._event(run, "page", f"{title} is filled. On to the next step.")


async def step_report(
    db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID, payload: dict[str, Any]
) -> ApplyRun:
    """Job Catcher filled the step on screen and reports it: its boxes (with
    where each value came from), the files it attached, the boxes it flagged
    "check this", and whether the site's last Submit is on it."""
    run = await _locked(db, user_id, run_id)
    if run.status not in REPORT_STATUSES:
        raise runs.NotFilling("The application isn't being filled now.")
    url = runs._text(payload.get("url"), 2000)
    if not public_web_url(url):
        raise ValueError("That page isn't a web page.")
    if not site_allowed(
        runs._host(url),
        run.apply_hosts or [],
        late=run.status in (APPLY_FINAL_CHECK, APPLY_SUBMITTING),
    ):
        # The Submit guard and the confirmation check trust these sites.
        raise ValueError("That page isn't part of this application.")
    rows, checks = _report_rows(payload.get("boxes"))
    title = runs._text(payload.get("title"), 120)
    label = runs._text(payload.get("step"), 120) or None
    sheet, key = sheet_svc.merge_page(runs._ensure_sheet(run), rows, title, label=label)
    run.sheet = sheet_svc.merge_into(sheet, key, rows)
    runs._settle(run)
    final = payload.get("final") is True
    steps = dict((run.drive or {}).get("steps") or {})
    steps[key] = {
        "url": url,
        "final": final,
        "resume": payload.get("resume")
        if payload.get("resume") in FILE_STATES
        else None,
        "letter": payload.get("cover_letter")
        if payload.get("cover_letter") in FILE_STATES
        else None,
        "checks": checks,
        "at": runs._iso(runs._now()),
    }
    # The step this report was filed under (045 B): Job Catcher puts a fix in
    # only while the page shows the fix's own step. A report means the tab
    # is showing again (0.55.1).
    _drive(run, steps=steps, last=key, hidden_at=None)
    errors = has_errors(sheet_svc.step_of(run.sheet, key))
    page = _page_for(run, key, url, title or runs._step_title(run, key), rows)
    await runs._request(db, run, REQUEST_PHOTO, url, page["n"])
    final_step = ((run.drive or {}).get("final") or {}).get("step")
    if run.status == APPLY_SUBMITTING:
        if (run.review or {}).get("pressed_at") or key == final_step:
            # Pressed (the site answers) or still on the last step.
            await db.flush()
            return run
        # Went back to another step after the OK: look it over again.
        _unlock_off(run)
        runs._event(
            run,
            "went_back",
            f"You went back to {runs._step_title(run, key)}: "
            "the final check comes again.",
        )
    elif run.status == APPLY_REVIEW and key == run.paused_step and not errors:
        # The step being looked over, read again (the user typed in a box).
        # (An error the site shows by a box goes to Needs you: below.)
        await db.flush()
        return run
    elif run.status == APPLY_REVIEW and key != run.paused_step:
        # The user went on by themselves: that step is looked over.
        run.sheet = sheet_svc.check_step(
            runs._ensure_sheet(run), run.paused_step, now=runs._iso(runs._now())
        )
    elif run.status == APPLY_FINAL_CHECK and key == final_step and not errors:
        await _final(db, run, key)
        await db.flush()
        return run
    await _move(db, run, key, final=final)
    await db.flush()
    return run


async def step_ok(db: AsyncSession, user_id: uuid.UUID, run_id: uuid.UUID) -> ApplyRun:
    """Looks good: the step is looked over; Job Catcher goes on (its
    waiting fixes first, when the user made some on the run's sheet)."""
    run = await _locked(db, user_id, run_id)
    if run.status != APPLY_REVIEW or not run.paused_step:
        raise ValueError("No step is waiting for your look right now.")
    key = run.paused_step
    title = runs._step_title(run, key)
    run.sheet = sheet_svc.check_step(
        runs._ensure_sheet(run), key, now=runs._iso(runs._now())
    )
    run.paused_step = None
    waiting = sheet_svc.waiting(run.fixes, key)
    run.fixes = sheet_svc.send(
        run.fixes, {f["id"] for f in waiting}, runs._iso(runs._now())
    )
    runs._set(run, APPLY_FILLING)
    if waiting:
        # Job Catcher makes them and reports the step again; then it goes on.
        runs._event(run, "continue", f"You said {title} looks good, with your fixes.")
    else:
        _go_on(run, key)
        runs._event(run, "continue", f"You said {title} looks good.")
    await db.flush()
    return run


FIX_STATUSES = (APPLY_REVIEW, APPLY_NEEDS_YOU, APPLY_FINAL_CHECK)


async def step_fixes(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    fixes: list[dict[str, Any]],
) -> ApplyRun:
    """Fix this (or a Needs-you answer): each a box and what it should hold.
    Job Catcher puts them in and reports the step again; the user's own
    edits on the page are never written over (only these boxes change)."""
    run = await _locked(db, user_id, run_id)
    if run.status not in FIX_STATUSES:
        raise ValueError("Nothing is waiting for your look right now.")
    if not fixes:
        raise ValueError("Say what to change.")
    default = (
        run.paused_step
        or (run.help or {}).get("step")
        or (run.sheet or {}).get("current")
    )
    sheet = runs._ensure_sheet(run)
    now = runs._iso(runs._now())
    ids = []
    for f in fixes:
        to = sheet_svc.answer_text(f.get("to"))
        if not to:
            raise ValueError("Say what each box should hold.")
        k = f.get("k") or 1
        run.fixes, made = sheet_svc.add_fix(
            sheet,
            run.fixes,
            step=runs._text(f.get("step"), 200) or default or "",
            q=runs._text(f.get("q"), 300),
            k=k if isinstance(k, int) and not isinstance(k, bool) and k > 0 else 1,
            to=to,
            now=now,
        )
        if f.get("keep") is False:
            # "Save for next time" off: Job Catcher puts it in, keeps nothing.
            made["keep"] = False
        else:
            made.pop("keep", None)
        if f.get("by") == "ai":
            # Asked for by a connected AI (spec 048): the final check flags a
            # personal box it filled.
            made["by"] = "ai"
        else:
            made.pop("by", None)
        ids.append(made["id"])
    run.fixes = sheet_svc.send(run.fixes, set(ids), now)
    _leave_needs(run)
    if run.status == APPLY_FINAL_CHECK:
        _unlock_off(run)
    run.paused_step = None
    runs._set(run, APPLY_FILLING)
    n = len(ids)
    runs._event(
        run, "fixes_sent", f"You sent {n} fix{'es' if n != 1 else ''} to Job Catcher."
    )
    await db.flush()
    return run


async def fill_results(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    payload: dict[str, Any],
) -> ApplyRun:
    """What happened to the fixes Job Catcher had, and whether filling waits
    for the application's tab to show (0.55.1): a fix put in is done; one it
    couldn't put in comes back to the user in Needs you, with why ("No choice
    matches 'Mobile' — pick one: Home, Home Cellular") and the box's choices.
    Never a hang on "Putting your answers in…"."""
    run = await _locked(db, user_id, run_id)
    if run.status not in REPORT_STATUSES:
        return run
    now = runs._iso(runs._now())
    hidden = payload.get("hidden")
    if isinstance(hidden, bool):
        was = bool((run.drive or {}).get("hidden_at"))
        _drive(run, hidden_at=now if hidden else None)
        if hidden and not was:
            runs._event(
                run, "tab_hidden", "Switch to the application tab to keep filling."
            )
    results = {
        str(r.get("id")): r
        for r in payload.get("fixes") or []
        if isinstance(r, dict) and r.get("id")
    }
    fixes = [dict(f) for f in run.fixes or [] if isinstance(f, dict)]
    failed: list[dict[str, Any]] = []
    for f in fixes:
        r = results.get(str(f.get("id")))
        if r is None or f.get("status") != "sent":
            continue
        if r.get("ok") is True:
            f.update(status="done", done_at=now)
            continue
        reason = r.get("reason") if r.get("reason") in FIX_REASONS else "error"
        if reason == "yours":
            # The user changed the box on the page themselves: theirs stays.
            f.update(status="done", done_at=now, by_you=True)
            continue
        step = sheet_svc.step_of(run.sheet, f.get("step"))
        row = sheet_svc.find_row(run.sheet, f.get("step"), f.get("q"), f.get("k", 1))
        options = (
            sheet_svc.options_of(r.get("options")) or (row or {}).get("options") or []
        )
        why = fix_failed_why(reason, str(f.get("to") or ""), options)
        f.update(status="failed", done_at=now, why=why)
        failed.append(
            {
                **f,
                "options": options,
                "free": bool((row or {}).get("free")),
                "step": (step or {}).get("key") or f.get("step"),
            }
        )
    run.fixes = fixes
    if failed and run.status == APPLY_FILLING:
        key = failed[0]["step"]
        needs = needs_after_fixes(sheet_svc.step_of(run.sheet, key), failed)
        n = len(failed)
        _leave_needs(run)
        run.paused_step = None
        runs._set(run, APPLY_NEEDS_YOU)
        run.help = {
            "kind": "question",
            "what": f"Job Catcher couldn't put {_count(n, 'answer', 'answers')} in.",
            "from": APPLY_FILLING,
            "step": key,
            "items": needs,
            "at": now,
        }
        runs._event(run, "needs_you", run.help["what"])
    await db.flush()
    return run


async def final_ok(
    db: AsyncSession,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    *,
    accept_open: list[str] | None = None,
) -> ApplyRun:
    """The user's OK at the final check: the Submit lock lifts, and the user
    presses the site's Submit. With items still open, only when the user
    said OK anyway to each of them (``accept_open``, their keys): Job Catcher
    can't read every box. An item that opened after the user looked (the
    checklist changed) is refused."""
    run = await _locked(db, user_id, run_id)
    if run.status != APPLY_FINAL_CHECK:
        raise ValueError("The final check isn't ready yet.")
    items = await _final(db, run, None)
    left = open_items(items)
    unseen = [k for k in left if k not in set(accept_open or [])]
    if unseen:
        n = len(unseen)
        raise ValueError(
            f"{_count(n, 'thing', 'things')} still need{'s' if n == 1 else ''} a look."
        )
    now = runs._iso(runs._now())
    final = (run.drive or {}).get("final") or {}
    _drive(run, final={**final, "ok_at": now, "accepted_open": left})
    run.review = {
        "round": 1,
        "decision": "submit",
        "note": None,
        "by": "app",
        "at": now,
        "read": True,
        "pressed_at": None,
        "retry": False,
        "changed": [],
    }
    runs._set(run, APPLY_SUBMITTING)
    runs._event(
        run, "decision", "You OK'd the final check. Press the site's Submit yourself."
    )
    await db.flush()
    return run


def back_to_final_check(run: ApplyRun) -> None:
    """ "It wasn't sent": back to the final check, the Submit locked again."""
    _unlock_off(run)
    runs._set(run, APPLY_FINAL_CHECK)
    runs._event(run, "not_sent", "You said it wasn't sent. Back to the final check.")
