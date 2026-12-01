"""Smart boost answers kept for 7 days (spec 049 US9, research R6).

Keyed on a hash of the helper and its PII-stripped input, so no user id or
personal detail is part of the key, and the same question asked again (by
anyone) costs no call. Rows past ``expires_at`` are never read and are
swept daily.
"""

from datetime import datetime

from sqlalchemy import JSON, BigInteger, DateTime, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class AiCache(Base):
    __tablename__ = "ai_cache"
    __table_args__ = (
        UniqueConstraint("helper", "input_hash", name="uq_ai_cache_helper_input"),
    )

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    helper: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    input_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    output: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
