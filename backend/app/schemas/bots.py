"""Job Bots API shapes (spec 046, contracts/bot-api.md)."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.models.bots import ATS

Remote = Literal["any", "only", "no"]
Period = Literal["hour", "day", "week", "month", "year"]


class BotPlace(BaseModel):
    text: str | None = Field(None, max_length=120)
    country: str | None = Field(None, pattern=r"^[A-Za-z]{2}$")
    region: str | None = Field(None, max_length=80)
    city: str | None = Field(None, max_length=80)
    # "No place for this bot", even when the profile has one (spec 049 D).
    anywhere: bool = Field(False, exclude=True)  # input only


class BotPay(BaseModel):
    amount: float = Field(..., ge=0, le=10_000_000)
    currency: str = Field("USD", pattern=r"^[A-Za-z]{3}$")
    period: Period = "year"


class BotSchedule(BaseModel):
    mode: Literal["off", "daily", "weekdays"] = "off"
    time: str | None = Field(None, max_length=5)
    tz: str | None = Field(None, max_length=64)


def _titles(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    out, seen = [], set()
    for v in values:
        t = " ".join(str(v).split())[:100]
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out[:10]


class BotFields(BaseModel):
    titles: list[str] | None = Field(None, max_length=30)
    place: BotPlace | None = None
    radius: int | None = Field(None, ge=0, le=100_000)
    radius_unit: Literal["mi", "km"] | None = None
    remote: Remote | None = None
    min_pay: BotPay | None = None
    posted_within_days: int | None = Field(None, ge=0, le=10_000)
    sources: dict[str, bool] | None = None
    # LinkedIn turns on only with this, the user's own yes to the risk note.
    linkedin_confirmed: bool = False
    limits: dict[str, dict[str, int]] | None = None
    schedule: BotSchedule | None = None
    paused: bool | None = None

    @field_validator("titles")
    @classmethod
    def _clean_titles(cls, v: list[str] | None) -> list[str] | None:
        return _titles(v)


class BotCreate(BotFields):
    name: str = Field(..., min_length=1, max_length=80)
    resume_track_id: uuid.UUID


class BotUpdate(BotFields):
    name: str | None = Field(None, min_length=1, max_length=80)
    resume_track_id: uuid.UUID | None = None


class BotRunSummary(BaseModel):
    id: uuid.UUID
    status: str
    started_at: datetime | None
    finished_at: datetime | None
    found: int = 0
    kept: int = 0
    # Best + Possible kept (spec 082 C): null for runs from before it was
    # counted.
    for_you: int | None = None
    great: int = 0
    note: str | None = None


class BotOut(BaseModel):
    id: uuid.UUID
    name: str
    resume_track_id: uuid.UUID
    titles: list[str]
    # The bot's own overrides (null = the profile's, spec 049 D) ...
    place: dict | None
    radius: int | None
    radius_unit: str
    remote: str | None
    min_pay: dict | None
    # ... and what it really uses, with where each came from
    # (services/effective_settings.Effective.as_dict).
    effective: dict = Field(default_factory=dict)
    posted_within_days: int
    sources: dict[str, bool]
    # Each source as the user sees it (spec 082, contracts/api.md): key,
    # label, where ("anywhere" | "computer"), on, needs_you; ``ready`` for the
    # admin only. Browser boards only with the account's switch on; APIs the
    # server can't run (no key) are left out of ``parts`` for users.
    sources_view: list[dict] = Field(default_factory=list)
    limits: dict[str, dict[str, int]]
    schedule: dict
    paused: bool
    # The bot's own rules (046 E): excluded words, skipped companies.
    rules: dict = Field(default_factory=dict)
    status: Literal["working", "sleeping", "needs_you", "paused", "idle"]
    next_run_at: datetime | None
    last_run: BotRunSummary | None
    created_at: datetime
    updated_at: datetime


class TitleSuggestionOut(BaseModel):
    """A title the user would be good at (049 B), with why."""

    title: str
    why: str
    occupation: str | None = None


class SetupResume(BaseModel):
    id: uuid.UUID
    filename: str
    master: bool


class BotSetupOut(BaseModel):
    """What bot setup fills in from About me (049 B, FR-006): tap-to-add
    titles, the place and currency from the profile, the résumé read."""

    titles: list[TitleSuggestionOut]
    place: BotPlace
    currency: str | None = None
    resume: SetupResume | None = None
    years: float | None = None
    # With no titles: why ("no_resume", "no_titles", "no_ideas"; 050 F).
    reason: str | None = None


class DropReason(BaseModel):
    reason: str
    label: str
    # How many the run counted, and how many of them are kept to look at
    # (fewer past the storage cap, or once DROP_DAYS have passed).
    count: int
    stored: int = 0


class NeedsYou(BaseModel):
    site: str
    problem: str | None
    since: datetime | None


class BotRunOut(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID | None
    name: str
    status: str
    note: str | None
    started_at: datetime | None
    finished_at: datetime | None
    found: int = 0
    opened: int = 0
    kept: int = 0
    for_you: int | None = None
    great: int = 0
    dropped: list[DropReason] = Field(default_factory=list)
    by_source: dict[str, dict] = Field(default_factory=dict)
    orders: list[dict] = Field(default_factory=list)
    needs_you: list[NeedsYou] = Field(default_factory=list)


class DropOut(BaseModel):
    id: uuid.UUID
    source: str
    stage: str
    reason: str
    label: str
    why: str
    title: str
    company: str
    place: str | None
    pay_text: str | None
    url: str | None
    # The rule's facts, for a one-tap change (046 E): only "word", "tier",
    # "yearly_top", "currency", "minimum", "mode" — never page text.
    detail: dict = Field(default_factory=dict)
    created_at: datetime


class DropPage(BaseModel):
    items: list[DropOut]
    next: int | None = None


RuleKind = Literal[
    "exclude_word",
    "unexclude_word",
    # Undo of "let this word through for this bot" (049 D).
    "unallow_word",
    "skip_company",
    "allow_level_word",
    "block_level_word",
    "min_pay",
    "radius",
    "remote",
    "add_title",
    "dismiss",
]


class RuleIn(BaseModel):
    """One tap's rule change (046 E, FR-028/029). ``value`` is the word,
    company, title, remote rule or offer key; ``amount`` the pay or radius."""

    kind: RuleKind
    value: str | None = Field(None, max_length=100)
    amount: float | None = Field(None, ge=0, le=10_000_000)


class OfferOut(BaseModel):
    """A rule the bot offers after repeated skips; made only on yes."""

    key: str
    kind: str
    value: str
    count: int
    text: str


class SiteHealthOut(BaseModel):
    site: str
    status: str
    last_ok_at: datetime | None
    last_problem_at: datetime | None
    problem: str | None
    failures_in_row: int
    waiting_since: datetime | None


class CompanyIn(BaseModel):
    """A company to follow: a link to one of its jobs or its job list, or the
    applicant system and board."""

    url: str | None = Field(None, max_length=2000)
    company: str = Field("", max_length=255)
    ats: str | None = None
    board: str | None = Field(None, max_length=255)

    @field_validator("ats")
    @classmethod
    def _ats(cls, v: str | None) -> str | None:
        if v is not None and v not in ATS:
            raise ValueError("Unknown applicant system")
        return v


class CompanyFeedOut(BaseModel):
    id: uuid.UUID
    company: str
    ats: str
    board: str
    found_from: str
    last_fetched_at: datetime | None
    last_status: str | None

    model_config = {"from_attributes": True}


# --------------------------------------------------------------------------- #
# Work orders (server ↔ Job Catcher, 046 C)
# --------------------------------------------------------------------------- #
class WorkOrderOut(BaseModel):
    order: dict | None = None
    # Kept in step with Job Catcher's prompts (050): the running bot runs,
    # each board's saved health, and boards a running run left out (and why).
    runs: list[str] = []
    sites: dict[str, str] = {}
    skipped: list[dict] = []


class BoardRow(BaseModel):
    title: str = Field("", max_length=500)
    company: str = Field("", max_length=255)
    url: str = Field("", max_length=2000)
    place: str | None = Field(None, max_length=255)
    pay: str | None = Field(None, max_length=200)
    posted: str | None = Field(None, max_length=60)
    level: str | None = Field(None, max_length=60)


class RowsIn(BaseModel):
    page_url: str | None = Field(None, max_length=2000)
    rows: list[BoardRow] = Field(default_factory=list, max_length=100)
    next_url: str | None = Field(None, max_length=2000)
    total: int | None = Field(None, ge=0)


class RowsOut(BaseModel):
    open: list[int]
    dropped: list[dict]


class PostingCapture(BaseModel):
    title: str = Field(..., min_length=1, max_length=500)
    company: str = Field("", max_length=255)
    location: str | None = Field(None, max_length=255)
    description: str = Field("", max_length=100_000)
    salary_min: int | None = None
    salary_max: int | None = None
    salary_period: Literal["yearly", "hourly"] | None = None
    is_remote: bool = False
    job_type: str | None = Field(None, max_length=50)
    pay: str | None = Field(None, max_length=200)
    posted: str | None = Field(None, max_length=60)


class PostingIn(BaseModel):
    url: str = Field(..., min_length=8, max_length=2000)
    capture: PostingCapture


class ProblemIn(BaseModel):
    kind: Literal["check", "not_reading", "error"]
    site: str = Field(..., max_length=30)
    # The page's structure only (tags, classes, counts): never its words.
    page_shape: dict | None = None


class DoneIn(BaseModel):
    counts: dict[str, int] = Field(default_factory=dict)
