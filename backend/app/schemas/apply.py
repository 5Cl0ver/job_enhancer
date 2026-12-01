"""Request bodies for Apply with Claude (spec 022). Responses are the plain
dicts from services/apply_runs.view (documented in the spec's plan)."""

import uuid
from typing import Literal

from pydantic import BaseModel, Field, field_validator

# Why Job Catcher couldn't put an Apply for me answer in (0.55.1); the app's
# words for each are apply_driver.FIX_WHY.
FIX_RESULT_REASONS = ("no_option", "not_here", "yours", "timeout", "error")


class ApplyStart(BaseModel):
    saved_job_id: uuid.UUID
    # A résumé the user picked (spec 025): Claude skips writing one.
    resume_id: uuid.UUID | None = None
    # Page by page (the default) or Keep going (spec 033).
    mode: Literal["page", "keep"] = "page"


class AnswerIn(BaseModel):
    id: str = Field(max_length=40)
    answer: str | None = Field(default=None, max_length=2000)
    skipped: bool = False
    # Claude's guess, left as it was (spec 030): used, not kept as told.
    guessed: bool = False


class AnswersIn(BaseModel):
    # One checklist is at most 12; a whole run at most 30 (spec 030).
    answers: list[AnswerIn] = Field(default_factory=list, max_length=30)
    done: bool = False


class ResumeDecisionIn(BaseModel):
    decision: Literal["use", "change"]
    note: str | None = Field(default=None, max_length=2000)
    # "Also write a cover letter for this job" (spec 040), with Use it.
    cover_letter: bool = False


class FixIn(BaseModel):
    """One answer bubble the user changed or asked about (spec 026)."""

    page: int | None = Field(default=None, ge=1, le=99)
    q: str = Field(max_length=300)
    a: str = Field(default="", max_length=2000)
    to: str | None = Field(default=None, max_length=2000)
    ask: str | None = Field(default=None, max_length=500)


class FixAddIn(BaseModel):
    """A box the owner tapped in Your application, on any step: change it, or
    ask Claude about it. It waits on the run for a checkpoint (spec 033)."""

    step: str = Field(min_length=1, max_length=200)
    q: str = Field(min_length=1, max_length=300)
    # Which one, when a step asks the same question twice (each job's title).
    k: int = Field(default=1, ge=1, le=120)
    to: str | None = Field(default=None, max_length=2000)
    ask: str | None = Field(default=None, max_length=500)


class FixEditIn(BaseModel):
    to: str | None = Field(default=None, max_length=2000)
    ask: str | None = Field(default=None, max_length=500)


class ModeIn(BaseModel):
    mode: Literal["page", "keep"]


class DecisionIn(BaseModel):
    decision: Literal["submit", "fix", "self"]
    note: str | None = Field(default=None, max_length=2000)
    fixes: list[FixIn] | None = Field(default=None, max_length=30)


class LiveIn(BaseModel):
    """Job Catcher's reading of the page being filled (spec 026)."""

    url: str = Field(max_length=2000)
    title: str | None = Field(default=None, max_length=300)
    boxes: list[dict] = Field(default_factory=list, max_length=300)
    # The site's own name for the step on screen (Workday's progress bar).
    step: str | None = Field(default=None, max_length=300)


class RequestResult(BaseModel):
    ok: bool
    reason: str | None = Field(default=None, max_length=60)
    filled: list[str] = Field(default_factory=list, max_length=200)
    need: list[str] = Field(default_factory=list, max_length=200)
    answers: list[dict] = Field(default_factory=list, max_length=200)
    # fill: what happened to the résumé on this page (spec 026), and to the
    # cover letter (spec 037). "unverified": put in, but the page didn't show it.
    resume: Literal["attached", "unverified", "no_box", "no_file", "failed"] | None = (
        None
    )
    cover_letter: (
        Literal["attached", "unverified", "no_box", "no_file", "failed"] | None
    ) = None


class ExtensionEvent(BaseModel):
    kind: Literal[
        "blocked_submit",
        "submit_pressed",
        "submit_failed",
        "confirmation_seen",
        "new_tab",
    ]
    url: str | None = Field(default=None, max_length=2000)
    # The confirmation's own words ("Thank you for applying"), spec 023; for
    # submit_failed, the error the page shows (spec 037).
    # blocked_submit: "pending" = Job Catcher's own hold while a press goes
    # through, never the user's lock (spec 037).
    words: str | None = Field(default=None, max_length=300)
    reason: Literal["pending"] | None = None
    # new_tab: Job Catcher put the tab in the run's tab group (spec 040).
    grouped: bool | None = None


class HelpDoneIn(BaseModel):
    reply: str | None = Field(default=None, max_length=1000)


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


class FactOut(BaseModel):
    id: uuid.UUID
    question: str
    answer: str
    saved_job_id: uuid.UUID | None = None

    model_config = {"from_attributes": True}


class FactIn(BaseModel):
    answer: str = Field(min_length=1, max_length=2000)


# --------------------------------------------------------------------------- #
# Apply for me (spec 045): runs the app drives, no AI
# --------------------------------------------------------------------------- #

FileState = Literal["attached", "unverified", "no_box", "no_file", "failed"]


class AppStart(BaseModel):
    saved_job_id: uuid.UUID
    # Page by page (each step waits for "Looks good") or Keep going.
    mode: Literal["page", "keep"] = "page"


class FilesOkIn(BaseModel):
    """The files OK: the ones shown, or others the user picked."""

    resume_id: uuid.UUID | None = None
    cover_letter_id: uuid.UUID | None = None
    no_letter: bool = False


class StepFixIn(BaseModel):
    """One box and what it should hold. ``step`` defaults to the step being
    looked at (or the one that needs the user)."""

    step: str | None = Field(default=None, max_length=200)
    q: str = Field(min_length=1, max_length=300)
    k: int = Field(default=1, ge=1, le=120)
    to: str = Field(min_length=1, max_length=2000)
    # "Save for next time" (on by default): Job Catcher keeps the answer.
    keep: bool = True


class StepFixesIn(BaseModel):
    fixes: list[StepFixIn] = Field(min_length=1, max_length=30)


class FinalOkIn(BaseModel):
    # OK anyway with items still open (Job Catcher can't read every box): the
    # keys of the items the user looked at. Any other item open → refused.
    accept_open: list[Literal["files", "required", "names", "sensitive", "checks"]] = (
        Field(default_factory=list, max_length=5)
    )


class FixResultIn(BaseModel):
    """What happened to one of the user's fixes on the page (0.55.1)."""

    id: str = Field(min_length=1, max_length=40)
    ok: bool
    # Any short reason Job Catcher gives: one it doesn't name here is "error"
    # (a newer or older Job Catcher never gets a 422, so a fix never stays
    # "sent" for ever).
    reason: str | None = Field(default=None, max_length=40)
    # The box's choices, when no choice matched the answer (extra ones dropped).
    options: list[str] = Field(default_factory=list)

    @field_validator("reason")
    @classmethod
    def _known_reason(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return v if v in FIX_RESULT_REASONS else "error"

    @field_validator("options")
    @classmethod
    def _few_options(cls, v: list[str]) -> list[str]:
        return [str(o)[:200] for o in v[:60]]


class FillResultsIn(BaseModel):
    """Job Catcher on an app run (0.55.1): what happened to the fixes it
    had, and whether filling waits for the application's tab to show."""

    fixes: list[FixResultIn] = Field(default_factory=list, max_length=40)
    hidden: bool | None = None


class StepReportIn(BaseModel):
    """Job Catcher filled the step on screen (an app run's step report).

    ``boxes``: [{q, a, required?, options?, free?, by?, from?, check?}] where
    ``from`` is profile | saved | taught | you | resume and ``check`` is Job
    Catcher's "check this" flag. ``final``: the site's last Submit button is
    on this step."""

    url: str = Field(max_length=2000)
    title: str | None = Field(default=None, max_length=300)
    step: str | None = Field(default=None, max_length=300)
    boxes: list[dict] = Field(default_factory=list, max_length=300)
    final: bool = False
    resume: FileState | None = None
    cover_letter: FileState | None = None
