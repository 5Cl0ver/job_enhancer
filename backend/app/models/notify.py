"""Notification ORM models (spec 046 E, plan "Groundwork"): the morning
summary's settings per user, and each device that said yes to web push.

Reused by Apply for me (045) and the assistant (048) for their own notes.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

DEFAULT_TIME = "08:00"
DEFAULT_TZ = "UTC"


class NotifyPrefs(Base):
    """When and how a user gets the morning summary. One row per user; no row
    means the defaults (in the app only)."""

    __tablename__ = "notify_prefs"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    # "HH:MM" in the user's own time zone.
    digest_time: Mapped[str] = mapped_column(
        String(5), nullable=False, default=DEFAULT_TIME, server_default=DEFAULT_TIME
    )
    tz: Mapped[str] = mapped_column(
        String(64), nullable=False, default=DEFAULT_TZ, server_default=DEFAULT_TZ
    )
    push_on: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    email_on: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # The user's local date the last summary went out for: once a day.
    last_sent_on: Mapped[date | None] = mapped_column(Date)
    # When the summary last went out: the next one covers what came after.
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class PushSubscription(Base):
    """One browser or phone that said yes to web push. The endpoint is the
    push service's address for that device; the keys encrypt what we send."""

    __tablename__ = "push_subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    endpoint: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    p256dh: Mapped[str] = mapped_column(String(200), nullable=False)
    auth: Mapped[str] = mapped_column(String(100), nullable=False)
    # A short device label ("Chrome on Android"), never the full user agent.
    label: Mapped[str | None] = mapped_column(String(60))
    failures: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_ok_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
