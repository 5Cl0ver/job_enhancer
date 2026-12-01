"""ResumeBlock ORM model — one piece of the master résumé (spec 047).

The master résumé is kept as pieces the user can see and edit: the header,
summary openers, each job's header and bullets, skills rows, education lines,
certifications and projects (services/resume_blocks.py reads them out of the
master and puts them back together). Facts — the name and contact header, job
headers (title, employer, dates), education lines and the work-authorization
line — are ``locked``: nothing changes their text. Bullets carry the skills
they show (``tags``), found automatically and editable.

``text_hash`` is the hash of the text as it was read from the master, never
updated by an edit, so reading the master again finds the same piece (and
keeps the user's edits and tags) instead of adding a copy.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

#: Every kind of piece. ``group`` is a sub-heading inside a job ("### Cloud"),
#: ``line`` anything else the master holds (a project's paragraph, an award).
KINDS = (
    "header",
    "opener",
    "role",
    "group",
    "bullet",
    "skills_row",
    "education",
    "cert",
    "project",
    "line",
)


class ResumeBlock(Base):
    __tablename__ = "resume_blocks"
    # One row per user and piece: two reads at once never store a copy.
    __table_args__ = (
        UniqueConstraint("user_id", "text_hash", name="uq_resume_blocks_user_hash"),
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
    # The résumé it was read from; null once that résumé is deleted.
    source_resume_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("resumes.id", ondelete="SET NULL"),
        nullable=True,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    # The "## SECTION" it sits under, as written ("" for the header).
    section: Mapped[str] = mapped_column(
        String(80), nullable=False, default="", server_default=""
    )
    # The Markdown in front of the text: "- " for a list line, "### " for a
    # sub-heading, "" otherwise. Kept apart so the text is plain words.
    prefix: Mapped[str] = mapped_column(
        String(8), nullable=False, default="", server_default=""
    )
    # The text_hash of the job, project or school a bullet belongs to.
    role_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    # Skills this piece shows ("python", "sql"): a list of short strings.
    tags: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    locked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Used in a built résumé unless the user turns it off for one job.
    default_on: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    # The user changed its text or skills: never removed without asking.
    edited: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # False once its line left the master and the user had edited it: kept
    # aside, shown as "not in your master anymore" with a Remove button.
    in_master: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    text_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    def __repr__(self) -> str:
        return f"<ResumeBlock kind={self.kind!r} position={self.position}>"
