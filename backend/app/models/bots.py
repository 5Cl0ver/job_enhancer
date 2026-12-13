"""Job Bots ORM models (spec 046): the app's own job-hunting bots.

A **bot** is a saved hunting setup: a résumé type, titles, a place or remote
rule, a minimum pay, sources and a schedule. Each run is a Scout run with
``driver = "bot"`` (``scout_runs``), so results and history stay in one place.

A **drop** is one job a bot run left out, with the rule's reason, so the user
can see every one ("Filtered out"). **Site health** is, per user and site,
whether the bot can read it now. A **company feed** is one company's public
job list on its applicant system (Greenhouse, Lever, …), which the bot reads
first: no job board in between, often hours before the boards have it.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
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
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

# The sources a bot can use, in the order a run tries them (FR-002). Feeds and
# APIs run on the server; the boards only in the user's own browser (046 C).
FEEDS = "feeds"
APIS = "apis"
# Employers near the bot's place, found by code (FR-023, 046 D).
LOCAL = "local_companies"
BOARDS = ("indeed", "ziprecruiter", "linkedin")
SOURCE_ORDER = (FEEDS, APIS, LOCAL, *BOARDS)
# LinkedIn is off unless the user turns it on themselves (FR-032). Local
# companies is off until the user turns it on: it visits companies' own sites.
# Indeed and ZipRecruiter are off too (spec 082): their terms forbid automated
# reading, and they run only with the account's "Job boards in your browser".
DEFAULT_SOURCES = {
    FEEDS: True,
    APIS: True,
    LOCAL: False,
    "indeed": False,
    "ziprecruiter": False,
    "linkedin": False,
}

# The applicant systems whose public job lists a bot reads (FR-015).
ATS = ("greenhouse", "lever", "ashby", "smartrecruiters", "recruitee", "workday")
FOUND_FROM = ("saved_job", "scout", "user", "local")

# Site health states (data-model "State: SiteHealth").
HEALTH_OK = "ok"
HEALTH_NEEDS_YOU = "needs_you"
HEALTH_NOT_READING = "not_reading"
HEALTH_LIMIT = "limit_reached"
HEALTH_OFF = "off"
HEALTH_STATES = (
    HEALTH_OK,
    HEALTH_NEEDS_YOU,
    HEALTH_NOT_READING,
    HEALTH_LIMIT,
    HEALTH_OFF,
)

# Where in a run a job was dropped.
STAGE_ROW = "row"
STAGE_POSTING = "posting"

# How long drops are kept.
DROP_DAYS = 90


def _now_col() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


def _user_col() -> Mapped[uuid.UUID]:
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )


class Bot(Base):
    """A saved hunting setup (FR-001)."""

    __tablename__ = "bots"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = _user_col()
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    resume_track_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("resume_tracks.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Empty: the résumé type's own titles.
    titles: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # Overrides only (spec 049 D): null = the profile's setting, read through
    # ``services/effective_settings.py``.
    # {"text", "country", "region", "city"}; {"anywhere": true} = no place.
    place: Mapped[dict | None] = mapped_column(JSON)
    # 0 = the job board's own default.
    radius: Mapped[int | None] = mapped_column(Integer)
    radius_unit: Mapped[str] = mapped_column(
        String(2), nullable=False, default="mi", server_default="mi"
    )
    # "any" / "only" / "no"
    remote: Mapped[str | None] = mapped_column(String(4))
    # {"amount", "currency", "period"}; null = the résumé type's, else the
    # profile's; amount 0 = no minimum for this bot.
    min_pay: Mapped[dict | None] = mapped_column(JSON)
    posted_within_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=7, server_default="7"
    )
    sources: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=lambda: dict(DEFAULT_SOURCES)
    )
    # Per site: {"postings_per_day", "pages_per_run"}; empty = the defaults.
    limits: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    # {"mode": "off" | "daily" | "weekdays", "time": "08:00", "tz": "…"}
    schedule: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=lambda: {"mode": "off"}
    )
    paused: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Rules the user added from the Filtered-out bin or a skip suggestion
    # (046 E): {"exclude": [words], "skip_companies": [names], "dismissed":
    # [suggestion keys]}. Null: none.
    rules: Mapped[dict | None] = mapped_column(JSON)
    # The scheduled time the bot last ran for: each one runs once.
    last_scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class ScoutDrop(Base):
    """One job a bot run left out, and why (FR-009). Kept ``DROP_DAYS``."""

    __tablename__ = "scout_drops"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("scout_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = _user_col()
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    stage: Mapped[str] = mapped_column(String(10), nullable=False)
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    # The rule's plain words ("why") and the facts behind it.
    detail: Mapped[dict | None] = mapped_column(JSON)
    title: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    company: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    place: Mapped[str | None] = mapped_column(String(255))
    pay_text: Mapped[str | None] = mapped_column(String(120))
    url: Mapped[str | None] = mapped_column(String(2000))
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (Index("ix_scout_drops_run_reason", "run_id", "reason"),)


class SiteHealth(Base):
    """Whether the bot can read one site for one user right now."""

    __tablename__ = "site_health"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = _user_col()
    site: Mapped[str] = mapped_column(String(30), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=HEALTH_OK, server_default=HEALTH_OK
    )
    last_ok_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_problem_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Short plain words, never page text.
    problem: Mapped[str | None] = mapped_column(String(200))
    failures_in_row: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    waiting_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("user_id", "site", name="uq_site_health_user_site"),
    )


ORDER_QUEUED = "queued"
ORDER_WORKING = "working"
# The site showed a check: waits for the user's Continue.
ORDER_WAITING = "waiting"
ORDER_DONE = "done"
ORDER_SKIPPED = "skipped"
ORDER_STOPPED = "stopped"
ORDER_OPEN = (ORDER_QUEUED, ORDER_WORKING, ORDER_WAITING)


class BotWorkOrder(Base):
    """One board search a bot run hands to Job Catcher (046 C reads it): a
    row of its own, so Job Catcher's reports and the engine never write over
    each other."""

    __tablename__ = "bot_work_orders"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("scout_runs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[uuid.UUID] = _user_col()
    site: Mapped[str] = mapped_column(String(20), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    search_url: Mapped[str] = mapped_column(String(2000), nullable=False)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default=ORDER_QUEUED, server_default=ORDER_QUEUED
    )
    # Why it ended without being read ("Job Catcher wasn't open"), short.
    why: Mapped[str | None] = mapped_column(String(200))
    # {"page_limit", "posting_limit", "min_wait_ms_page", "min_wait_ms_posting"}
    limits: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    # What Job Catcher reported: {"pages", "opened", "total", …}
    counts: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    polled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class CompanyFeed(Base):
    """One company's public job list on its applicant system."""

    __tablename__ = "company_feeds"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = _user_col()
    company: Mapped[str] = mapped_column(String(255), nullable=False)
    ats: Mapped[str] = mapped_column(String(20), nullable=False)
    # The board's name on the applicant system (Workday: "tenant|wdN|site").
    board: Mapped[str] = mapped_column(String(255), nullable=False)
    found_from: Mapped[str] = mapped_column(String(20), nullable=False)
    last_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # "ok", "empty", "not_found", "error"
    last_status: Mapped[str | None] = mapped_column(String(20))
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        UniqueConstraint("user_id", "ats", "board", name="uq_company_feed_board"),
    )


class LocalCache(Base):
    """Public answers a "Local companies" run reads (a place's map point, the
    businesses near it per category, a search engine's results), kept a week:
    OpenStreetMap's usage policy asks for caching. Keyed by place and
    category, never by user."""

    __tablename__ = "bot_local_cache"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # "geo", "map" or "search".
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    key: Mapped[str] = mapped_column(String(255), nullable=False)
    data: Mapped[dict] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        UniqueConstraint("kind", "key", name="uq_bot_local_cache_kind_key"),
    )
