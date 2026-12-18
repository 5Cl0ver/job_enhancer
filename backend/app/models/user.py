"""User ORM model."""

import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    name: Mapped[str | None] = mapped_column(String(255))
    image: Mapped[str | None] = mapped_column(String(2048))
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="user")
    email_verified: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    follow_up_days: Mapped[int] = mapped_column(Integer, nullable=False, default=7)
    # The user's Claude Project link — shared source of truth so the extension
    # and the web app both open drafts/research in the same place (edit either).
    claude_project_url: Mapped[str | None] = mapped_column(String(2048))
    # When Job Catcher turned this account's one-site answers into answers for
    # every site (spec 020): once per account, so a deleted one stays deleted.
    learn_promoted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Questions whose remembered answer the user deleted (spec 029): never
    # learned again from Claude's runs. Question keys, newest last, ≤500.
    forgotten_answers: Mapped[list | None] = mapped_column(JSON)
    # Apply with Claude pauses at "Review your résumé" after Claude writes it
    # (spec 025). On unless the user turns it off.
    review_resumes: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    # Smart boost (spec 049 US9): small AI suggestions through NVIDIA, off
    # until the person turns it on. Turning it on records when they agreed
    # to what is sent; off stops every call at once.
    smart_boost: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    smart_boost_consented_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    # Job boards in your browser (spec 082): Indeed, ZipRecruiter and LinkedIn,
    # read by Job Catcher in the user's own Chrome. Their terms forbid it, so
    # it's off until the person turns it on; off, no bot makes board searches
    # (each bot's own board choices are kept for when it's back on).
    browser_boards: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # The one-time "Job boards in your browser are now off" note: set by the
    # 082 migration for accounts whose bots used a board, cleared when they
    # dismiss it or touch the switch.
    browser_boards_notice: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Real use of the app or Job Catcher (spec 019 R10), touched at most every
    # 15 minutes by auth. The admin's "active" counts and user list read it.
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Career profile (spec 083): when this user's answers moved into the one
    # store. Set by the import's apply, cleared by its rollback, and set at
    # sign-up for a new account (spec 088: nothing old to move). The store
    # serves them only while this is set AND the profile_store switch is on.
    profile_store_since: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # Relationships
    collections: Mapped[list["Collection"]] = relationship(  # type: ignore[name-defined]
        "Collection", back_populates="user", cascade="all, delete-orphan"
    )
    saved_jobs: Mapped[list["SavedJob"]] = relationship(  # type: ignore[name-defined]
        "SavedJob", back_populates="user", cascade="all, delete-orphan"
    )
    pipeline_stages: Mapped[list["PipelineStage"]] = relationship(  # type: ignore[name-defined]
        "PipelineStage", back_populates="user", cascade="all, delete-orphan"
    )
    resumes: Mapped[list["Resume"]] = relationship(  # type: ignore[name-defined]
        "Resume", back_populates="user", cascade="all, delete-orphan"
    )
    generated_documents: Mapped[list["GeneratedDocument"]] = relationship(  # type: ignore[name-defined]
        "GeneratedDocument", back_populates="user", cascade="all, delete-orphan"
    )
    application_profile: Mapped["ApplicationProfile | None"] = relationship(  # type: ignore[name-defined]
        "ApplicationProfile", back_populates="user", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<User id={self.id} email={self.email} role={self.role}>"
