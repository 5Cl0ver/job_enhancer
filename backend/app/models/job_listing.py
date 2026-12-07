"""JobListing ORM model — shared across all users, deduplicated at insert."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, Integer, String, Text, event, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import (
    Mapped,
    mapped_column,
    query_expression,
    relationship,
    validates,
)

from app.models import Base
from app.utils.text import unescape


class JobListing(Base):
    __tablename__ = "job_listings"

    # Pages and job APIs hand titles over HTML-escaped ("Microsoft 365 &amp;
    # Copilot"): every save, from any source, keeps the plain words (spec 023).
    @validates("title", "company", "location")
    def _plain(self, _key, value):
        return unescape(value)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    external_id: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(50), nullable=False)  # adzuna | jsearch
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    company: Mapped[str] = mapped_column(String(255), nullable=False)
    location: Mapped[str] = mapped_column(String(255), nullable=False)
    is_remote: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    description: Mapped[str | None] = mapped_column(Text)
    salary_min: Mapped[int | None] = mapped_column(Integer)
    salary_max: Mapped[int | None] = mapped_column(Integer)
    # "yearly" (also the meaning of null, for legacy rows) or "hourly" —
    # hourly listings ($50-$100/hr) must not display as annual figures.
    salary_period: Mapped[str | None] = mapped_column(String(20))
    currency: Mapped[str | None] = mapped_column(String(10), default="USD")
    job_type: Mapped[str | None] = mapped_column(String(50))
    apply_url: Mapped[str] = mapped_column(Text, nullable=False)
    posted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_expired: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Read from the posting when it's written (spec 053, ``job_facts.fill``):
    # "remote" | "hybrid" | "onsite" | "unknown" (null: written before 053).
    workplace: Mapped[str | None] = mapped_column(String(10))
    # The job page's own workplace field (spec 055: "Work Pattern: Hybrid",
    # LinkedIn's "On-site" pill), as Job Catcher read it: "remote" | "hybrid"
    # | "onsite", or null when the page didn't say. ``workplace`` uses it.
    stated_workplace: Mapped[str | None] = mapped_column(String(10))
    # Where the pay shown comes from: "posting" (its own words state it) or
    # "listing" (a job site's number). Null: no pay, or written before 053.
    salary_source: Mapped[str | None] = mapped_column(String(20))

    # Deduplication fields
    content_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    company_normalized: Mapped[str] = mapped_column(String(255), nullable=False)
    title_normalized: Mapped[str] = mapped_column(String(500), nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Query-only (no column, no migration): filled by SQL when a list view asks
    # for a short preview instead of the full description — see
    # ``app.services.saved_jobs.listing_loader``. None when not requested.
    description_preview: Mapped[str | None] = query_expression()
    has_description: Mapped[bool | None] = query_expression()

    # Relationships
    saved_by: Mapped[list["SavedJob"]] = relationship(  # type: ignore[name-defined]
        "SavedJob", back_populates="job_listing"
    )

    __table_args__ = (
        Index("ix_job_listings_dedup", "company_normalized", "title_normalized"),
        Index("ix_job_listings_posted_at", "posted_at"),
        Index("ix_job_listings_is_expired", "is_expired"),
    )

    def __repr__(self) -> str:
        return (
            f"<JobListing id={self.id} title={self.title!r} company={self.company!r}>"
        )


# What the reading depends on: an update that changes none of these leaves
# the listing as it is.
_READ_FROM = (
    "title",
    "location",
    "description",
    "is_remote",
    "stated_workplace",
    "salary_min",
    "salary_max",
)


@event.listens_for(JobListing, "before_insert")
def _read_new(_mapper, _connection, listing: JobListing) -> None:
    """A new listing records its workplace and where its pay comes from
    (spec 053, ``job_facts.fill``). Nothing the saver gave is changed."""
    from app.services import job_facts

    job_facts.fill(listing)


@event.listens_for(JobListing, "before_update")
def _read_again(_mapper, _connection, listing: JobListing) -> None:
    """Read again only when what the reading depends on changed."""
    from sqlalchemy import inspect

    from app.services import job_facts

    state = inspect(listing)
    if any(state.attrs[name].history.has_changes() for name in _READ_FROM):
        job_facts.fill(listing)
