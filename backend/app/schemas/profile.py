"""The career profile's API shapes (spec 083, contracts section 2)."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool


class AnswerOut(BaseModel):
    id: uuid.UUID | None
    field_key: str
    value: Any
    value_text: str | None
    source: str
    confirmed: bool
    scope: str
    company_key: str | None = None
    saved_job_id: uuid.UUID | None = None
    needs_look: str | None = None
    last_used_at: datetime | None = None
    use_count: int = 0
    updated_at: datetime | None = None


class WordingOut(BaseModel):
    id: uuid.UUID
    text: str
    sites_seen: list[str] = []
    linked_by: str
    field_key: str | None = None


class HistoryOut(BaseModel):
    id: uuid.UUID
    old_value: Any
    old_value_text: str | None
    old_source: str | None
    new_value: Any
    new_source: str | None
    changed_by: str
    reason: str
    created_at: datetime


class FieldView(BaseModel):
    key: str
    label: str
    type: str
    sensitive: bool
    reuse: str
    answer: AnswerOut | None = None
    job_answers: list[AnswerOut] = []
    also_answers: list[WordingOut] = []
    needs_look: str | None = None


class FieldDetail(FieldView):
    history: list[HistoryOut] = []


class SectionView(BaseModel):
    id: str
    label: str
    fields: list[FieldView]


class ProfileView(BaseModel):
    catalog_version: int
    sections: list[SectionView]
    needs_look_count: int


class Hit(BaseModel):
    field_key: str
    label: str
    section: str
    match: str
    matched_text: str
    answer: AnswerOut | None
    score: float


class Hits(BaseModel):
    hits: list[Hit]


class AnswerIn(BaseModel):
    value: Any
    saved_job_id: uuid.UUID | None = None
    company_key: str | None = Field(default=None, max_length=255)
    wording: str | None = Field(default=None, max_length=1000)
    site: str | None = Field(default=None, max_length=255)
    options: list[str] | None = Field(default=None, max_length=200)
    widget: str | None = Field(default=None, max_length=20)


class AnswerChangeOut(BaseModel):
    answer: AnswerOut
    changed: bool
    previous_value: Any = None


class OneAnswer(BaseModel):
    answer: AnswerOut | None


class UsedIn(BaseModel):
    answer_ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    field_keys: list[str] = Field(default_factory=list, max_length=200)
    legacy_keys: list[str] = Field(default_factory=list, max_length=200)


class WordingIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    field_key: str = Field(max_length=80)
    site: str | None = Field(default=None, max_length=255)
    # Spec 084 (D33): how Job Catcher matched a kept fill. Read only with
    # Job Catcher's pass; from the app a link is always the user's own.
    linked_by: Literal["rule", "ai", "you"] | None = None


class WordingPatch(BaseModel):
    field_key: str = Field(max_length=80)


class OneWording(BaseModel):
    wording: WordingOut


class CustomFieldIn(BaseModel):
    label: str = Field(min_length=1, max_length=500)
    type: Literal["text", "long_text", "yes_no", "choice", "number", "date", "essay"]
    reuse: Literal["everywhere", "job", "offer"] | None = None
    options: list[str] | None = Field(default=None, max_length=200)


class CustomFieldOut(BaseModel):
    key: str
    label: str
    type: str
    reuse: str
    sensitive: bool
    merged_into: str | None = None


class OneField(BaseModel):
    field: CustomFieldOut


class MergeIn(BaseModel):
    into: str = Field(max_length=80)


# The scan kinds Job Catcher sends (scan.js; spec 084 matcher.SCAN_KINDS).
ScanKind = Literal[
    "text",
    "textarea",
    "select",
    "combobox",
    "chips",
    "date",
    "month",
    "editable",
    "checkbox",
    "radio",
    "checkbox_list",
    "buttons",
    "file",
]


class AttrsIn(BaseModel):
    """A box's own attributes (084 research D35). Unknown keys are dropped."""

    model_config = ConfigDict(extra="ignore")

    autocomplete: str | None = Field(default=None, max_length=200)
    type: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    id: str | None = Field(default=None, max_length=200)
    automation: str | None = Field(default=None, max_length=200)


class QuestionIn(BaseModel):
    id: str = Field(max_length=100)
    text: str = Field(max_length=1000)
    options: list[str] | None = Field(default=None, max_length=200)
    site: str | None = Field(default=None, max_length=255)
    # Spec 084 (all optional, so 083's callers send what they did). No kind:
    # a select when choices came, else a text box (``Question``); a caller
    # that sends none also gets no answer it would have to negate.
    kind: ScanKind | None = None
    attrs: AttrsIn | None = None
    system: str | None = Field(default=None, pattern=r"^[a-z0-9_]{1,24}$")


class ResolveIn(BaseModel):
    questions: list[QuestionIn] = Field(max_length=100)
    # The page's company: neutral words for strict fields only (084 D50).
    # Never stored, logged or sent to the AI.
    company: str | None = Field(default=None, max_length=200)
    # The job open in the tab: picks the job-scoped answers (083 D13).
    saved_job_id: uuid.UUID | None = None
    company_key: str | None = Field(default=None, max_length=255)
    # Does the caller want the AI fallback (Job Catcher sends false in
    # shadow mode)? It runs only when the switch allows it too.
    ai: bool = True


class MatchOut(BaseModel):
    id: str
    field_key: str | None
    layer: str | None
    answer: AnswerOut | None = None
    # Spec 084 (contracts/api.md section 2).
    score: float = 0.0
    decision: str = "fallback"
    transform: str | None = None
    runner_up: str | None = None
    ai: str | None = None
    # 090 FR-101: the sites the user answered this field's wordings on,
    # newest first, so the fill can say "Your answer on <site>".
    sites_seen: list[str] = []


class ResolveOut(BaseModel):
    matches: list[MatchOut]
    ai: str = "off"  # the AI state for this call
    data_version: str | None = None  # the matcher's data version


class NeedsLookField(BaseModel):
    key: str
    label: str
    section: str
    sensitive: bool


class NeedsLookItem(BaseModel):
    answer: AnswerOut
    field: NeedsLookField
    reason: str


class NeedsLookOut(BaseModel):
    items: list[NeedsLookItem]


class NeedsLookIn(BaseModel):
    action: Literal["keep", "change", "delete"]
    value: Any = None


class ImportSummary(BaseModel):
    counts: dict | None
    finished_at: datetime | None


# ── answers typed on a form (spec 084, contracts section 4) ──────────────
class FormAnswerIn(BaseModel):
    wording: str = Field(min_length=1, max_length=1000)
    kind: ScanKind = "text"
    options: list[str] | None = Field(default=None, max_length=200)
    value: Any = None
    field_key: str | None = Field(default=None, max_length=80)
    widget: str | None = Field(default=None, max_length=20)
    # 090 FR-108: the user tapped "Save for next time?" on a work-rights
    # answer they typed: kept confirmed. Otherwise such an answer waits.
    confirmed: bool | None = None


class FormAnswersIn(BaseModel):
    site: str | None = Field(default=None, max_length=255)
    saved_job_id: uuid.UUID | None = None
    company_key: str | None = Field(default=None, max_length=255)
    items: list[FormAnswerIn] = Field(max_length=50)


class FormAnswerResultOut(BaseModel):
    n: int
    field_key: str | None
    created: bool | None = None
    changed: bool | None = None
    error: str | None = None
    # 090 FR-108: kept as a sensitive profile field waiting for the user's
    # "Save for next time?" tap.
    confirm: bool | None = None


class FormAnswersOut(BaseModel):
    results: list[FormAnswerResultOut]


# ── shadow reports (spec 084, contracts section 5, data-model 1.1) ────────
# Every string is a short id of Job Catcher's own: a value, a question or a
# label has nowhere to go, and any key not listed is a 422.
_SHADOW_ID = r"^[a-z][a-z0-9_]{0,59}$"


class ShadowBoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: str = Field(pattern=r"^[a-z][a-z_]{0,19}$")
    # A profile key or meaning id, ``@m:<meaning>``, ``site``, ``taught``,
    # ``learned``; null when today's path left the box.
    legacy: str | None = Field(default=None, pattern=r"^(@m:)?[a-z][a-z0-9_]{0,59}$")
    # The new path's field, or the word ``custom``.
    field_key: str | None = Field(
        default=None,
        max_length=80,
        pattern=r"^(custom|[a-z][a-z0-9_]{0,39}(\.[a-z0-9_]{1,39}){1,2})$",
    )
    decision: Literal["fill", "check", "ask", "never", "fallback"]
    layer: str | None = Field(default=None, pattern=_SHADOW_ID)
    score: float = Field(ge=0, le=1)
    agree: StrictBool
    # Checked again by ``shadow.record``: kept only for a plain disagreement.
    cleaned: str | None = Field(default=None, max_length=300)


class ShadowIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # fillRecord.systemOf(url); "" when Job Catcher couldn't tell (generic)
    system: str = Field(default="", pattern=r"^[a-z0-9_]{0,24}$")
    # The page's host only: no scheme, port, path or query.
    host: str = Field(
        default="",
        max_length=253,
        pattern=r"^([a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?)?$",
    )
    extension_version: str = Field(default="", pattern=r"^(\d+(\.\d+){1,3})?$")
    # Cut to 200 when kept (``shadow.MAX_BOXES``).
    boxes: list[ShadowBoxIn] = Field(max_length=1000)
