"""Shared title links (spec 049 G, US7): anonymous, for everyone.

One row is a pair of job titles in a field: people who searched ``title_a``
kept or applied to jobs titled ``title_b``. Counts only — no user ids, no job
text. ``people_sketch`` is a 62-bit sketch of keyed hashes: the bits set are a
lower bound on how many different people made the link, and a link is used
only from ``K_FLOOR`` people up (``services/bots/title_learning.py``).
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    DateTime,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class TitleLink(Base):
    __tablename__ = "title_links"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # The searcher's field ("" until fields are known).
    field: Mapped[str] = mapped_column(
        String(80), nullable=False, default="", server_default=""
    )
    # Plain title keys ("help desk analyst"), never a person's words.
    title_a: Mapped[str] = mapped_column(String(100), nullable=False)
    title_b: Mapped[str] = mapped_column(String(100), nullable=False)
    keeps: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    applies: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    people_sketch: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=0, server_default="0"
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint("field", "title_a", "title_b", name="uq_title_links_pair"),
        Index("ix_title_links_title_b", "title_b"),
    )
