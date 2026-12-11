"""EmailForward ORM model — a user's private forwarding address (spec 070).

For anyone who can't (or won't) give the app a mailbox password: Outlook,
Proton, a work address. The user forwards job emails (by hand, or with a
forwarding rule) to ``jobs-<token>@<INBOUND_DOMAIN>``. The mail service in
front of the app (Cloudflare Email Routing + a Worker, see
``specs/070-forward-inbox``) POSTs each message to ``/v1/email/inbound``, and
the token in the recipient says whose it is.

The token is random (``secrets``), never derived from the user id, and can be
replaced ("New address"): the old address then stops working at once. The
updates found keep pointing at this row, so a new address never loses them.
Nothing of the email itself is stored here: only when the last one came and
what became of it.
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

# What the provider key reads for a forwarded email (mail links, the scan).
FORWARD_PROVIDER = "forward"


class EmailForward(Base):
    __tablename__ = "email_forwards"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # One forwarding address per user.
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    # The private part of the address: 10 random lowercase letters and digits.
    token: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    # Move jobs by themselves when sure (used only while no inbox is connected;
    # a connected inbox's own switch decides otherwise — one setting per user).
    auto_move: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    last_received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # What became of the last email: update | nothing_new | duplicate |
    # no_text | confirmation (shown as one plain line).
    last_result: Mapped[str | None] = mapped_column(String(20))
    received_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # A mail service asking to confirm this address (Gmail, Yahoo forwarding):
    # its code and, from a known mail host only, its link. Cleared once a
    # normal email arrives.
    confirm_code: Mapped[str | None] = mapped_column(String(40))
    confirm_link: Mapped[str | None] = mapped_column(String(500))
    confirm_from: Mapped[str | None] = mapped_column(String(255))
    confirm_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Read by the scan, which treats a forward like an inbox (email_scan).
    provider = FORWARD_PROVIDER

    def __repr__(self) -> str:
        return f"<EmailForward user_id={self.user_id}>"
