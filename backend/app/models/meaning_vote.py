"""MeaningVote ORM model — one person's word on what a question asks (072 D4).

When Job Catcher sees the user answer a question with their own profile
answer (or its fill from a rule stays as it was), it says so: "on this
applicant system, the question whose words hash to THIS (with choices that
hash to THAT) asks for the profile's github_url". Only hashes and ids: the
question's words, its choices and the answer never leave the browser.
Enough people agreeing promotes a meaning into the shared rule map
(services/fill_rules/service.py). Deleted with the account; in the export.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class MeaningVote(Base):
    __tablename__ = "meaning_votes"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "system",
            "label_sha",
            "options_sha",
            "kind",
            "meaning",
            name="uq_meaning_votes_user_question_meaning",
        ),
        Index("ix_meaning_votes_question", "label_sha", "options_sha"),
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
    # The applicant system's short id ("ashby", "generic").
    system: Mapped[str] = mapped_column(String(32), nullable=False)
    # sha256 of the normalized question; of its sorted normalized choices, or "".
    label_sha: Mapped[str] = mapped_column(String(64), nullable=False)
    options_sha: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    # A profile key from the rule map's allowlist (schema.ALLOWED_MEANINGS).
    meaning: Mapped[str] = mapped_column(String(40), nullable=False)
    # +1: it asks for this; -1: a fill from it was changed by the user.
    polarity: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    def __repr__(self) -> str:
        return f"<MeaningVote {self.system} {self.meaning} {self.polarity:+d}>"
