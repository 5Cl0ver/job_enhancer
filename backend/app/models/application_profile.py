"""ApplicationProfile ORM model — the user's "profile vault".

One row per user holding the answers every job application asks for (contact
info, links, work authorization, preferences). Filled once in Settings; the
extension's autofill consumes it to fill ATS forms (Greenhouse/Lever).

Everything is nullable by design — the user shares only what they want. The
row is included in the user's data export and dies with the account (FK
cascade), same self-managed model as the rest of their data.
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models import Base


class ApplicationProfile(Base):
    __tablename__ = "application_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )

    # Contact — ATS forms want first/last split (users.name is one string).
    first_name: Mapped[str | None] = mapped_column(String(100))
    last_name: Mapped[str | None] = mapped_column(String(100))
    # One name rule (spec 044): each name to its own box on every site.
    middle_name: Mapped[str | None] = mapped_column(String(100))
    preferred_name: Mapped[str | None] = mapped_column(String(100))
    preferred_last_name: Mapped[str | None] = mapped_column(String(100))
    # The email applications get; null = the account's email.
    email: Mapped[str | None] = mapped_column(String(320))
    phone: Mapped[str | None] = mapped_column(String(50))
    phone_country: Mapped[str | None] = mapped_column(String(2))  # ISO, "US"
    # The phone's kind (spec 056): "mobile" | "home" | "work"; null = mobile.
    phone_type: Mapped[str | None] = mapped_column(String(10))
    address_line1: Mapped[str | None] = mapped_column(String(255))
    address_line2: Mapped[str | None] = mapped_column(String(255))
    city: Mapped[str | None] = mapped_column(String(100))
    state: Mapped[str | None] = mapped_column(String(100))
    postal_code: Mapped[str | None] = mapped_column(String(20))
    country: Mapped[str | None] = mapped_column(String(100))

    # Links
    linkedin_url: Mapped[str | None] = mapped_column(String(500))
    github_url: Mapped[str | None] = mapped_column(String(500))
    portfolio_url: Mapped[str | None] = mapped_column(String(500))

    # Work authorization — tri-state on purpose: True/False/unanswered.
    authorized_to_work: Mapped[bool | None] = mapped_column(Boolean)
    requires_sponsorship: Mapped[bool | None] = mapped_column(Boolean)
    willing_to_relocate: Mapped[bool | None] = mapped_column(Boolean)
    # Spec 057: a citizen of the profile's country; living in it (null: the
    # address's country says so). Job Catcher answers "Are you a U.S.
    # citizen?" / "Are you based in the U.S.?" from these.
    citizen: Mapped[bool | None] = mapped_column(Boolean)
    based_in_country: Mapped[bool | None] = mapped_column(Boolean)

    # Preferences
    desired_salary: Mapped[int | None] = mapped_column(Integer)  # yearly USD
    notice_period: Mapped[str | None] = mapped_column(String(100))  # "2 weeks"
    # Spec 044: a date ("2026-12-15") or words; the usual "how did you hear".
    start_date: Mapped[str | None] = mapped_column(String(100))
    how_heard: Mapped[str | None] = mapped_column(String(100))
    over_18: Mapped[bool | None] = mapped_column(Boolean)
    # Sensitive answers (spec 044): {kind: {on, choices}} for gender, hispanic,
    # race, veteran, disability, sms_consent. Off unless the user turns one on.
    sensitive_answers: Mapped[dict | None] = mapped_column(JSON)

    # What I'm looking for (spec 049 D): the ONE place each of these is set.
    # Résumé types and bots hold only overrides (null = use these). Read them
    # through ``services/effective_settings.py``.
    # {"amount", "currency", "period"}; null = no minimum.
    min_pay: Mapped[dict | None] = mapped_column(JSON)
    # Where I want to work: {"text", "country"}; null = the address above.
    search_place: Mapped[dict | None] = mapped_column(JSON)
    search_radius: Mapped[int | None] = mapped_column(Integer)
    search_radius_unit: Mapped[str | None] = mapped_column(String(2))  # mi / km
    remote_rule: Mapped[str | None] = mapped_column(String(4))  # any/only/no
    # Words that rule a job out; companies I never want to see.
    avoid_words: Mapped[list | None] = mapped_column(JSON)
    skip_companies: Mapped[list | None] = mapped_column(JSON)

    # Languages (spec 020): [{language, native, comprehension, reading,
    # speaking, writing, overall}], levels 1-5; Workday asks for them.
    languages: Mapped[list | None] = mapped_column(JSON)

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    user: Mapped["User"] = relationship("User", back_populates="application_profile")  # type: ignore[name-defined]

    def __repr__(self) -> str:
        return f"<ApplicationProfile user_id={self.user_id}>"
