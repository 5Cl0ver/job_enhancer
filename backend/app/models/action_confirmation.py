"""ActionConfirmation ORM model — the user's OK on an assistant action (spec 048).

When a connected AI asks for an action that marks a job applied or changes
what the app knows about the user, nothing happens yet: a row is kept here
(``pending``) and the app shows it. Only the user's own tap in the app
(``POST /v1/actions/confirm/{id}``) runs it, once (``done``). Declined and
expired rows stay too: together they are the audit log of what an AI asked
for and what the user said.

``payload`` is the action's small input (ids and short text, never a
password, pass or token); ``payload_hash`` is its SHA-256, checked again
before it runs.
"""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

CONFIRM_PENDING = "pending"
CONFIRM_CONFIRMED = "confirmed"  # the user said OK; the action didn't finish
CONFIRM_DECLINED = "declined"
CONFIRM_EXPIRED = "expired"
CONFIRM_DONE = "done"
CONFIRM_STATUSES = (
    CONFIRM_PENDING,
    CONFIRM_CONFIRMED,
    CONFIRM_DECLINED,
    CONFIRM_EXPIRED,
    CONFIRM_DONE,
)
# Where the user tapped OK (or No): never an AI, never Job Catcher's pass.
CONFIRM_VIA = ("app", "panel", "phone")


class ActionConfirmation(Base):
    __tablename__ = "action_confirmations"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(
        String(12), nullable=False, default=CONFIRM_PENDING
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    via: Mapped[str | None] = mapped_column(String(10))
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    def __repr__(self) -> str:
        return f"<ActionConfirmation action={self.action!r} status={self.status!r}>"
