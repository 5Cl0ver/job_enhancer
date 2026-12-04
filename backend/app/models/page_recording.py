"""Saved test pages (spec 053): a real application page, recorded by Job
Catcher's "Save this page for testing" so fixes are proven on real markup.

One row is one recording: the page's rendered HTML (every frame Job Catcher
could reach) and what Job Catcher read and did on each box, with every
personal detail already replaced by a placeholder in the browser. The body is
kept gzip-compressed (``data``, deferred) and only the owner can list, download
or delete it. ``user_id`` is who sent it (their recordings go with their
account).
"""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, LargeBinary, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class PageRecording(Base):
    __tablename__ = "page_recordings"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    # The page's site and path (never its query or fragment).
    place: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    job_catcher: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    frames: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    boxes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # How many personal details were replaced before it was sent.
    replaced: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    size: Mapped[int] = mapped_column(Integer, nullable=False)  # compressed bytes
    raw_size: Mapped[int] = mapped_column(Integer, nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    def __repr__(self) -> str:
        return f"<PageRecording {self.place[:40]!r} {self.size}B>"
