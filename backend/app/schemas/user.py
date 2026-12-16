"""Pydantic schemas for User endpoints."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, StrictInt, field_validator


class UserProfile(BaseModel):
    id: uuid.UUID
    email: EmailStr
    name: str | None = None
    image: str | None = None
    role: str
    follow_up_days: int
    claude_project_url: str | None = None
    review_resumes: bool = True
    created_at: datetime

    model_config = {"from_attributes": True}


class AdminJobCatcher(BaseModel):
    version: str
    last_seen_at: datetime
    outdated: bool


class AdminUserRow(UserProfile):
    """A row of the owner's user list (spec 019 part C, US7)."""

    last_active_at: datetime | None = None
    # welcome_done, resume, profile, job_catcher, first_job, email, claude
    onboarding: dict[str, bool]
    job_catcher: AdminJobCatcher | None = None
    usage_today: dict[str, int]
    usage_month: dict[str, int]


class AllowancesIn(BaseModel):
    """The owner's allowance numbers (validated in services/allowance)."""

    model_config = {"extra": "forbid"}

    ai_document: StrictInt | None = Field(None, ge=0, le=10_000)
    ai_read: StrictInt | None = Field(None, ge=0, le=10_000)
    ai_autofill: StrictInt | None = Field(None, ge=0, le=10_000)
    live_search: StrictInt | None = Field(None, ge=0, le=10_000)
    jsearch_month_cap: StrictInt | None = Field(None, ge=0, le=10_000)
    jsearch_owner_reserve: StrictInt | None = Field(None, ge=0, le=10_000)
    jsearch_person_month: StrictInt | None = Field(None, ge=0, le=10_000)
    # Smart boost (spec 049): each helper a day per person, and the app's day.
    boost_titles: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_look: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_answer: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_reword: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_suggest: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_letter: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_fill: StrictInt | None = Field(None, ge=0, le=10_000)
    # The career profile's AI fallback (spec 084): calls a day per person.
    boost_match: StrictInt | None = Field(None, ge=0, le=10_000)
    boost_app_day: StrictInt | None = Field(None, ge=0, le=10_000)


CLAUDE_URL_PREFIX = "https://claude.ai/"


class UserUpdate(BaseModel):
    name: str | None = None
    follow_up_days: int | None = Field(None, ge=1, le=90)
    claude_project_url: str | None = Field(None, max_length=2048)
    review_resumes: bool | None = None

    @field_validator("claude_project_url")
    @classmethod
    def _http_or_empty(cls, v: str | None) -> str | None:
        # Empty string clears it; otherwise only a claude.ai address (it's
        # opened from the app and Job Catcher, so nothing else may ride in).
        if not v:
            return None
        if not v.startswith(CLAUDE_URL_PREFIX) or any(c.isspace() for c in v):
            raise ValueError("Claude project link must start with https://claude.ai/")
        return v


class ClaudeProjectUpdate(BaseModel):
    """Just the Claude Project link (Job Catcher's one account setting)."""

    claude_project_url: str | None = Field(None, max_length=2048)

    _http_or_empty = field_validator("claude_project_url")(
        UserUpdate._http_or_empty.__func__  # type: ignore[attr-defined]
    )


class AdminUserUpdate(BaseModel):
    """Admin-only change to another user's role (promote/demote)."""

    role: Literal["user", "admin"]


class LanguageEntry(BaseModel):
    """One language the user speaks (spec 020): fluent/native, and levels from
    1 (beginner) to 5 (fluent) per ability. Unset levels stay unset."""

    language: str = Field(min_length=1, max_length=60)
    native: bool = False
    comprehension: int | None = Field(None, ge=1, le=5)
    reading: int | None = Field(None, ge=1, le=5)
    speaking: int | None = Field(None, ge=1, le=5)
    writing: int | None = Field(None, ge=1, le=5)
    overall: int | None = Field(None, ge=1, le=5)

    @field_validator("language")
    @classmethod
    def _named(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Name the language")
        return v


SENSITIVE_KINDS = ("gender", "hispanic", "race", "veteran", "disability", "sms_consent")


class SensitiveAnswer(BaseModel):
    """One sensitive question the user lets Job Catcher answer (spec 044): off
    until turned on; its choices in order (the first one a site offers is
    picked). A "decline" choice is only ever the user's own."""

    on: bool = False
    choices: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("choices")
    @classmethod
    def _short(cls, items: list[str]) -> list[str]:
        out = [" ".join(i.split()) for i in items if i and i.strip()]
        if any(len(i) > 120 for i in out):
            raise ValueError("Each choice must be 120 characters or fewer")
        return out


PHONE_TYPES = ("mobile", "home", "work")


class ApplicationProfileSchema(BaseModel):
    """The "profile vault": answers job applications always ask for. Everything
    optional — the user shares only what they want. Consumed by ATS autofill."""

    first_name: str | None = Field(None, max_length=100)
    last_name: str | None = Field(None, max_length=100)
    # Spec 044: one name rule — legal first / middle / last / preferred.
    middle_name: str | None = Field(None, max_length=100)
    preferred_name: str | None = Field(None, max_length=100)
    preferred_last_name: str | None = Field(None, max_length=100)
    # The email applications get (empty = the account's email).
    email: str | None = Field(None, max_length=320)
    phone: str | None = Field(None, max_length=50)
    phone_country: str | None = Field(None, max_length=2)
    # Mobile, home or work (spec 056); empty = mobile.
    phone_type: str | None = Field(None, max_length=10)
    address_line1: str | None = Field(None, max_length=255)
    address_line2: str | None = Field(None, max_length=255)
    city: str | None = Field(None, max_length=100)
    state: str | None = Field(None, max_length=100)
    postal_code: str | None = Field(None, max_length=20)
    country: str | None = Field(None, max_length=100)
    linkedin_url: str | None = Field(None, max_length=500)
    github_url: str | None = Field(None, max_length=500)
    portfolio_url: str | None = Field(None, max_length=500)
    authorized_to_work: bool | None = None
    requires_sponsorship: bool | None = None
    willing_to_relocate: bool | None = None
    # Spec 057: a citizen of the profile's country; living in it.
    citizen: bool | None = None
    based_in_country: bool | None = None
    desired_salary: int | None = Field(None, ge=0)
    notice_period: str | None = Field(None, max_length=100)
    languages: list[LanguageEntry] | None = Field(None, max_length=10)
    start_date: str | None = Field(None, max_length=100)
    how_heard: str | None = Field(None, max_length=100)
    over_18: bool | None = None
    sensitive_answers: dict[str, SensitiveAnswer] | None = None

    @field_validator(
        "middle_name",
        "preferred_name",
        "preferred_last_name",
        "how_heard",
        "start_date",
    )
    @classmethod
    def _blank_is_none(cls, v: str | None) -> str | None:
        v = " ".join((v or "").split())
        return v or None

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        v = (v or "").strip()
        if not v:
            return None
        if "@" not in v or " " in v or "." not in v.rsplit("@", 1)[-1]:
            raise ValueError("Enter a real email address")
        return v

    @field_validator("phone_country")
    @classmethod
    def _iso(cls, v: str | None) -> str | None:
        v = (v or "").strip().upper()
        if not v:
            return None
        if len(v) != 2 or not v.isalpha():
            raise ValueError("Use the two-letter country code, like US")
        return v

    @field_validator("phone_type")
    @classmethod
    def _phone_type(cls, v: str | None) -> str | None:
        v = (v or "").strip().lower()
        if not v:
            return None
        if v not in PHONE_TYPES:
            raise ValueError("The phone type is mobile, home or work")
        return v

    @field_validator("sensitive_answers")
    @classmethod
    def _known_kinds(
        cls, v: dict[str, SensitiveAnswer] | None
    ) -> dict[str, SensitiveAnswer] | None:
        if not v:
            return None
        unknown = [k for k in v if k not in SENSITIVE_KINDS]
        if unknown:
            raise ValueError(f"Unknown sensitive question: {unknown[0]}")
        return v

    @field_validator("linkedin_url", "github_url", "portfolio_url")
    @classmethod
    def _http_only(cls, v: str | None) -> str | None:
        # Empty string means "clear the field"; anything else must be a URL.
        if not v:
            return None
        if not v.startswith(("http://", "https://")):
            raise ValueError("URL must start with http:// or https://")
        return v

    @field_validator("phone")
    @classmethod
    def _dialable(cls, v: str | None) -> str | None:
        # The frontend formats/validates properly (libphonenumber); this is the
        # backstop: a phone must at least be 7-15 digits (E.164 range).
        if not v:
            return None
        digits = sum(c.isdigit() for c in v)
        if not 7 <= digits <= 15:
            raise ValueError("Enter a real phone number")
        return v

    model_config = {"from_attributes": True}


# A kept answer's choices (spec 060), bounded like Job Catcher bounds them
# (extension/src/autofill/classify/optionMatch.js).
ANSWER_OPTIONS_MAX = 40
ANSWER_OPTION_CHARS = 120


class CustomAnswerSchema(BaseModel):
    """One learned answer to a question the profile vault can't map."""

    question_key: str = Field(min_length=1, max_length=255)
    question_text: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1)
    # Optional so the extension's upserts (which omit these) still validate; the
    # GET populates them from the row for the Answer Library / insights view.
    updated_at: datetime | None = None
    use_count: int = 0
    last_used_at: datetime | None = None
    # "claude": learned from an answer Claude gave (spec 029). Read-only: a
    # save from the user makes the answer theirs.
    source: str | None = None
    # Spec 060: the choices the answer was picked from (at most 40, 120
    # characters each), the kind of box, the site, and how often the same
    # question got the same answer (read-only).
    options: list[str] | None = None
    widget: str | None = Field(default=None, max_length=20)
    host: str | None = Field(default=None, max_length=255)
    seen_count: int = 1

    @field_validator("options", mode="before")
    @classmethod
    def _bounded_options(cls, v: object) -> object:
        """Real choices only, bounded: never a wall of text in the answer memory."""
        if v is None:
            return None
        if not isinstance(v, list) or len(v) > 400:
            raise ValueError("options must be a short list of choices")
        out: list[str] = []
        for item in v:
            text = " ".join(str(item).split())[:ANSWER_OPTION_CHARS]
            if text and text not in out:
                out.append(text)
            if len(out) >= ANSWER_OPTIONS_MAX:
                break
        return out or None

    model_config = {"from_attributes": True}


class CustomAnswerIn(CustomAnswerSchema):
    """One answer as Job Catcher (or the app) sends it."""

    # Job Catcher filled this box from the kept answer and the user left it
    # as it was (spec 060): the answer is seen once more — never created,
    # never changed, and whose it is (``source``) stays as it was.
    confirmed: bool = False


class CustomAnswersUsed(BaseModel):
    """Question keys autofill just reused — bump their usage insights."""

    question_keys: list[str] = Field(default_factory=list, max_length=200)


class CustomAnswersUpsert(BaseModel):
    """Bulk save of answers the user just taught us (learn-as-you-go)."""

    answers: list[CustomAnswerIn] = Field(default_factory=list, max_length=200)


class ProfileFillResult(BaseModel):
    """Outcome of 'Fill from resume': the updated vault + which fields the
    resume was able to fill (empty ones only — user answers are never touched)."""

    profile: ApplicationProfileSchema
    filled: list[str]
