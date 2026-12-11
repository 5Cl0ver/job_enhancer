"""StageChange ORM model: one move of a saved job between stages (spec 070 A).

Written in ONE place (``services/tracker.move_job_to_stage``) on every real
stage change, plus a first row when the job is saved. The stage names are
copied onto the row, so a stage renamed or deleted later still reads the
way it did. ``source`` says what moved it (see ``SOURCES``); ``detail`` is
the why when there is one (an email's subject, an Apply for me run id).
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

SOURCE_YOU = "you"  # the user, in the app (the board, the stage picker…)
SOURCE_EMAIL = "email"  # an email update (moved by the scan, or approved)
SOURCE_JOB_CATCHER = "job_catcher"  # Job Catcher saw the application sent
SOURCE_APPLY_FOR_ME = "apply_for_me"  # an Apply for me / Apply with Claude run
SOURCE_ASSISTANT = "assistant"  # the Ask bar or a connected AI
SOURCE_SYNC = "sync"  # read off a job board's "My jobs" list
SOURCE_UNDO = "undo"  # an Undo put it back
SOURCE_BOT = "bot"  # saved by a bot (Claude Scout)
SOURCES = (
    SOURCE_YOU,
    SOURCE_EMAIL,
    SOURCE_JOB_CATCHER,
    SOURCE_APPLY_FOR_ME,
    SOURCE_ASSISTANT,
    SOURCE_SYNC,
    SOURCE_UNDO,
    SOURCE_BOT,
)


class StageChange(Base):
    __tablename__ = "stage_changes"
    __table_args__ = (Index("ix_stage_changes_job_at", "saved_job_id", "at"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    saved_job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("saved_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Null from_stage_id = no stage (a new job, shown in the first stage).
    from_stage_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("pipeline_stages.id", ondelete="SET NULL")
    )
    to_stage_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("pipeline_stages.id", ondelete="SET NULL")
    )
    from_name: Mapped[str | None] = mapped_column(String(100))
    to_name: Mapped[str | None] = mapped_column(String(100))
    # A move from no stage names the stage the job showed in (the first);
    # only the first row, "Saved", has no from_name.
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC)
    )

    def __repr__(self) -> str:
        return (
            f"<StageChange job={self.saved_job_id} {self.from_name!r}->"
            f"{self.to_name!r} by {self.source}>"
        )
