"""WorkFollowUp ORM model: answers kept for ONE past job (spec 085 part C).

Applications ask more about each past job than a résumé says: "Reason for
leaving", "Supervisor", "Supervisor's phone", "May we contact?". Job Catcher
asks each once per job of the user's résumé and keeps the answer here, so
the next application fills it into that job's block, and only that job's.

Never a custom answer (those fill a question on any site, for any job), never
sent to an AI, never logged: a supervisor's name and phone are another
person's details. ``job_key`` is an opaque key Job Catcher makes from the
résumé's job (company, title, start year, normalized): the same job on two
résumés shares its answers; an edited title or start year asks again.

One row per (user, job_key). In the data export; deleted with the account
(FK cascade).
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class WorkFollowUp(Base):
    __tablename__ = "work_follow_ups"
    __table_args__ = (
        UniqueConstraint("user_id", "job_key", name="uq_work_follow_ups_user_job"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    job_key: Mapped[str] = mapped_column(String(255), nullable=False)
    # "Data Analyst at Kelso Labs": shown back so the user knows which job.
    job_label: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    # reason_leaving, supervisor, supervisor_phone, may_contact: short strings.
    answers: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    def __repr__(self) -> str:  # never the answers
        return f"<WorkFollowUp id={self.id} user_id={self.user_id}>"
