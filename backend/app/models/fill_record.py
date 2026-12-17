"""Fill records: what happened to every box on one Fill press (spec 060).

One ``FillRecord`` per fill pass of one step, with one ``FillBoxOutcome`` per
box Job Catcher wrote or left. They measure the real fill rate per site and
per version. They NEVER hold what was typed, a question's words, a label or a
choice's text: only short ids from Job Catcher's own vocabulary (a box's
meaning such as ``phone`` or the literal ``custom``, its kind, where the
answer came from, what happened; since 084 the catalog field and the match
layer). The API schema enforces that
(``api/v1/fill_records.py``: ``extra="forbid"``, enum-shaped strings only).
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models import Base


class FillRecord(Base):
    __tablename__ = "fill_records"
    __table_args__ = (
        # A record sent twice (a retry after a sleeping server) is one record.
        UniqueConstraint(
            "user_id",
            "install_id",
            "client_record_id",
            name="uq_fill_records_install_client",
        ),
        Index("ix_fill_records_user_created", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    install_id: Mapped[str] = mapped_column(String(64), nullable=False)
    client_record_id: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    saved_job_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("saved_jobs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # linked (the tab's saved job) | asked (the user picked it) | none
    job_confidence: Mapped[str] = mapped_column(
        String(16), nullable=False, default="none"
    )
    # workday | greenhouse | … | generic
    system: Mapped[str] = mapped_column(String(32), nullable=False)
    # The site's domain only: never a path, never a query.
    host: Mapped[str] = mapped_column(String(255), nullable=False)
    step_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    step_kind: Mapped[str] = mapped_column(String(16), nullable=False, default="other")
    # press | next_step
    trigger: Mapped[str] = mapped_column(String(16), nullable=False, default="press")
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Counts, worked out from the boxes when the record is stored.
    boxes_seen: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    answer_known: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    verified: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    did_not_stick: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    invalid: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Left for the user: no answer, or never Job Catcher's to answer.
    left_for_user: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Left with something to check (the page's own value differs, a suggestion).
    left_unsure: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    changed_by_user: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Whether the person shared when this record was made (085-D: Job
    # Catcher's "Help others fill faster" in its Settings). Only records that
    # say True ever feed what everyone learns (shared know-how); None is a
    # Job Catcher before 085-D, which never said.
    shared: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    boxes: Mapped[list["FillBoxOutcome"]] = relationship(
        back_populates="record",
        cascade="all, delete-orphan",
        order_by="FillBoxOutcome.position",
        # Never loaded by itself: a list of records reads no boxes
        # (services/fill_records asks with selectinload when it needs them).
        lazy="raise",
    )

    def __repr__(self) -> str:
        return f"<FillRecord {self.system} {self.version} user_id={self.user_id}>"


class FillBoxOutcome(Base):
    __tablename__ = "fill_box_outcomes"
    __table_args__ = (
        Index("ix_fill_box_outcomes_record", "fill_record_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    fill_record_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("fill_records.id", ondelete="CASCADE"),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # A meaning id from Job Catcher's vocabulary ("phone", "how_heard") or "custom".
    meaning: Mapped[str] = mapped_column(String(40), nullable=False)
    widget: Mapped[str] = mapped_column(String(16), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    outcome: Mapped[str] = mapped_column(String(24), nullable=False)
    reason_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Which rung of Job Catcher's write ladder put the answer in (071 A):
    # set | typed | repicked | trusted (071 B: Chrome's own keys); None for a
    # box it didn't fill (or a Job Catcher before 0.68.0).
    method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Which widget driver the box is (072 D2): react_select | rc_select |
    # workday_list | … — a short id of Job Catcher's own; None for a box no
    # driver knows (or a Job Catcher before 0.72.0).
    driver: Mapped[str | None] = mapped_column(String(24), nullable=True)
    # Spec 084 (data-model 1.2): the catalog field the new path filled from
    # ("contact.email") or the word "custom", and the match layer that named
    # it (user_wording … ai, chosen, legacy). None on today's path (or a Job
    # Catcher before 0.83.0); anything not in the catalog or the list is
    # stored as None (api/v1/fill_records.py).
    field_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    match_layer: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # 085-D: True when the box was typed first because a shared know-how hint
    # said so. Such a box says nothing about whether the hint is right (it is
    # its own echo), so the know-how tally never counts it.
    hinted: Mapped[bool | None] = mapped_column(Boolean, nullable=True)

    record: Mapped[FillRecord] = relationship(back_populates="boxes")
