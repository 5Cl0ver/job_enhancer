"""LetterBlock ORM model — one piece of the user's cover letters (spec 047 C).

The user keeps a few short pieces in their own words: **hooks** (an opening
line about why this kind of role), **stories** (one thing they did, tagged by
the skills it shows) and **closes** (the last line before the sign-off). The
letter builder picks the hook and story that fit a posting best and puts them
together with a greeting and the user's name; no AI, nothing invented.
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

KINDS = ("hook", "story", "close")


class LetterBlock(Base):
    __tablename__ = "letter_blocks"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # "hook" | "story" | "close"
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    # A short name the user knows it by ("The migration story").
    title: Mapped[str] = mapped_column(
        String(80), nullable=False, default="", server_default=""
    )
    text: Mapped[str] = mapped_column(Text, nullable=False)
    # Skills it shows ("python", "sql"): found automatically, editable.
    tags: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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
        return f"<LetterBlock kind={self.kind!r} position={self.position}>"
