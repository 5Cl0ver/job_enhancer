"""Pydantic schemas for job listings — search responses and pagination."""

import uuid
from datetime import datetime

from pydantic import BaseModel, computed_field, field_validator

from app.services import job_facts
from app.utils.company_name import clean_company


class JobListingBase(BaseModel):
    """Every listing field except the (often large) description."""

    id: uuid.UUID
    external_id: str
    source: str
    title: str
    company: str
    location: str
    is_remote: bool
    salary_min: int | None
    salary_max: int | None
    salary_period: str | None = None  # "yearly" (also when null) or "hourly"
    currency: str | None
    job_type: str | None
    apply_url: str
    posted_at: datetime | None
    is_expired: bool
    created_at: datetime
    # Read from the posting (spec 053): "remote" | "hybrid" | "onsite" |
    # "unknown"; null for a listing not read since (the app falls back to
    # is_remote).
    workplace: str | None = None
    # "posting" (the posting's own words state the pay) or "listing" (a job
    # site's number); null when there's no pay or it wasn't read.
    salary_source: str | None = None

    model_config = {"from_attributes": True}

    @field_validator("company")
    @classmethod
    def _clean_company(cls, v: str) -> str:
        # Rows stored before 069 A still carry a feed's junk number in front.
        return clean_company(v)


class JobListingSchema(JobListingBase):
    """A listing with its full description (detail views, search, exports)."""

    description: str | None
    # Search with a country (spec 082 R3): its place couldn't be read, so it
    # was kept and is marked "Place unclear".
    place_unclear: bool = False

    @computed_field  # type: ignore[prop-decorator]
    @property
    def places(self) -> list[str]:
        """Every place a multi-city posting names ([] for one place)."""
        return job_facts.places(self.location, self.description)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def remote_states(self) -> list[str]:
        """The US states a remote posting says it's open in ([] if none)."""
        return job_facts.remote_states(self.description)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def pay_said(self) -> str | None:
        """The pay as the posting's own words state it, when they do."""
        said = job_facts.stated_pay(self.description)
        return said.text if said else None


class JobListingSummarySchema(JobListingBase):
    """A listing for list views: a short preview instead of the description.
    The full text is loaded only by the job detail view (``GET /jobs/{id}``)."""

    description_preview: str | None = None
    has_description: bool = False


class PaginatedMeta(BaseModel):
    page: int
    page_size: int
    total: int
    total_pages: int


class JobSearchResponse(BaseModel):
    results: list[JobListingSchema]
    meta: PaginatedMeta
    # False when a live fetch was wanted but today's live searches are used up
    # (spec 019): the results are from jobs already in the app, and ``note``
    # says so.
    live: bool = True
    note: str | None = None
    # The country results are kept to (spec 082 R3): the one asked for, else
    # the profile's when no place was typed; null for anywhere. Jobs whose
    # named places are all outside it are left out.
    country: str | None = None


class MatchResponse(BaseModel):
    """Resume ↔ job keyword coverage for the match score UI."""

    has_resume: bool
    has_description: bool
    score: int  # 0-100; meaningful only when both flags are true
    matched: list[str] = []
    missing: list[str] = []


class JobSearchParams(BaseModel):
    q: str
    location: str | None = None
    remote_only: bool = False
    salary_min: int | None = None
    job_type: str | None = None
    page: int = 1
    page_size: int = 20
