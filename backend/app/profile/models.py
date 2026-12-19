"""The career profile's tables (spec 083, data-model.md sections 2 to 6).

Only the profile package imports these. Routers and services call
``app.profile.read`` / ``write`` / ``search`` instead (plan.md, Clean
architecture). Every table is deleted with the account (CASCADE) and is in
the data export; shared wording rows (user_id NULL) hold no answer.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base

_EVERYWHERE = text("scope = 'everywhere'")
_JOB = text("scope = 'job'")
_MINE = text("user_id IS NOT NULL")
_SHARED = text("user_id IS NULL")


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _user(nullable: bool = False, index: bool = False) -> Mapped[Any]:
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=nullable,
        index=index,
    )


def _created() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class ProfileCustomField(Base):
    """A question of the user's own that fits no catalog field, or an essay."""

    __tablename__ = "profile_custom_fields"
    __table_args__ = (
        UniqueConstraint("user_id", "key", name="uq_profile_custom_fields_key"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _user(index=True)
    # custom.<8 lowercase base32 characters from the id>
    key: Mapped[str] = mapped_column(String(40), nullable=False)
    label: Mapped[str] = mapped_column(String(500), nullable=False)
    # text, long_text, yes_no, choice, number, date or essay
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    # everywhere, job or offer (essays are offer)
    reuse: Mapped[str] = mapped_column(String(10), nullable=False)
    sensitive: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    options: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # form, app, claude or import
    created_from: Mapped[str] = mapped_column(String(10), nullable=False)
    # Set when merged into another field; the row is kept, hidden.
    merged_into: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    def __repr__(self) -> str:
        return f"<ProfileCustomField {self.key} {self.label[:30]!r}>"


class ProfileAnswer(Base):
    """One answer to one field: everywhere, or for one job (research D13)."""

    __tablename__ = "profile_answers"
    __table_args__ = (
        CheckConstraint(
            "scope in ('everywhere','job')", name="ck_profile_answers_scope"
        ),
        CheckConstraint(
            "scope = 'everywhere' OR company_key IS NOT NULL",
            name="ck_profile_answers_job_company",
        ),
        Index(
            "uq_profile_answers_everywhere",
            "user_id",
            "field_key",
            unique=True,
            postgresql_where=_EVERYWHERE,
            sqlite_where=_EVERYWHERE,
        ),
        Index(
            "uq_profile_answers_job",
            "user_id",
            "field_key",
            "company_key",
            unique=True,
            postgresql_where=_JOB,
            sqlite_where=_JOB,
        ),
        Index("ix_profile_answers_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _user()
    # A catalog id or a custom key
    field_key: Mapped[str] = mapped_column(String(80), nullable=False)
    scope: Mapped[str] = mapped_column(
        String(10), nullable=False, default="everywhere", server_default="everywhere"
    )
    saved_job_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("saved_jobs.id", ondelete="SET NULL"),
        nullable=True,
    )
    # Job scope only: the lowercased company name, else the site
    company_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Typed by the field. Null only when forgotten.
    value: Mapped[Any] = mapped_column(JSON, nullable=True)
    # The value as a form shows it ("Yes", "85,000 USD a year")
    value_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    # you, form, resume, account, claude, import, restore, derived
    source: Mapped[str] = mapped_column(String(12), nullable=False)
    source_detail: Mapped[str | None] = mapped_column(String(300), nullable=True)
    confidence: Mapped[float] = mapped_column(
        Float, nullable=False, default=1.0, server_default="1.0"
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # import_clash, unconfirmed_sensitive, no_match, stale
    needs_look: Mapped[str | None] = mapped_column(String(32), nullable=True)
    options: Mapped[list | None] = mapped_column(JSON, nullable=True)
    widget: Mapped[str | None] = mapped_column(String(20), nullable=True)
    use_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    seen_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    forgotten_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Every legacy custom_answers.question_key this answer replaced
    legacy_keys: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    def __repr__(self) -> str:
        return f"<ProfileAnswer {self.field_key} {self.scope} {self.source}>"


class ProfileAnswerHistory(Base):
    """One earlier value of an answer (up to 50 kept per answer)."""

    __tablename__ = "profile_answer_history"

    id: Mapped[uuid.UUID] = _id()
    answer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("profile_answers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[uuid.UUID] = _user()
    old_value: Mapped[Any] = mapped_column(JSON, nullable=True)
    old_value_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    old_source: Mapped[str | None] = mapped_column(String(12), nullable=True)
    new_value: Mapped[Any] = mapped_column(JSON, nullable=True)
    new_source: Mapped[str | None] = mapped_column(String(12), nullable=True)
    # you, form, claude, import, restore or system
    changed_by: Mapped[str] = mapped_column(String(12), nullable=False)
    # edit, form_change, import, import_clash, forget, restore, merge,
    # confirm, derived
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = _created()


class ProfileWording(Base):
    """One way a form asked a field. user_id NULL = shared (research D9)."""

    __tablename__ = "profile_wordings"
    __table_args__ = (
        Index(
            "uq_profile_wordings_user",
            "user_id",
            "cleaned",
            unique=True,
            postgresql_where=_MINE,
            sqlite_where=_MINE,
        ),
        Index(
            "uq_profile_wordings_shared",
            "cleaned",
            unique=True,
            postgresql_where=_SHARED,
            sqlite_where=_SHARED,
        ),
        Index("ix_profile_wordings_field_key", "field_key"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID | None] = _user(nullable=True)
    cleaned: Mapped[str] = mapped_column(String(255), nullable=False)
    original: Mapped[str] = mapped_column(String(500), nullable=False)
    field_key: Mapped[str] = mapped_column(String(80), nullable=False)
    lang: Mapped[str] = mapped_column(
        String(8), nullable=False, default="en", server_default="en"
    )
    # import, you, form, rule, ai, shared
    linked_by: Mapped[str] = mapped_column(String(10), nullable=False)
    from_form: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Up to 20 hosts, newest last
    sites_seen: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    times_seen: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    # Shared rows: how many distinct people agreed
    people: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Spec 086 A: the choices as that site showed them (null when none or
    # not known). Only the words of the question, never an answer.
    choices: Mapped[list | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    def __repr__(self) -> str:
        return f"<ProfileWording {self.cleaned!r} -> {self.field_key}>"


class ProfileMeaningPair(Base):
    """Spec 086 A: whether a new question means the same as one of the
    user's past answers (``field_key``), and who said so. ``different`` by
    ``ai`` (the user changed a meaning fill) blocks a fill only; by ``you``
    ("Not the same question") it blocks the card too. ``same`` by ``you``
    ("Use it") also links the wording. Never a value."""

    __tablename__ = "profile_meaning_pairs"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "cleaned_question",
            "field_key",
            name="uq_profile_meaning_pairs",
        ),
        CheckConstraint(
            "verdict in ('same','different')", name="ck_profile_meaning_pairs_verdict"
        ),
        CheckConstraint("by in ('ai','you')", name="ck_profile_meaning_pairs_by"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _user(index=True)
    cleaned_question: Mapped[str] = mapped_column(String(255), nullable=False)
    # The question as the page asked it, for the profile page's list.
    question: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    field_key: Mapped[str] = mapped_column(String(80), nullable=False)
    verdict: Mapped[str] = mapped_column(String(10), nullable=False)
    by: Mapped[str] = mapped_column(String(4), nullable=False)
    # Spec 087 PR 4 (learning). How many times the user said "Use it" for
    # this pair, and on which sites (hashed company keys, never the host):
    # a weak link (from an AI card, or a card under 0.50) links only after
    # a second "Use it" on another site (FR-8).
    confirmations: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    confirm_sites: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # A link the user made by typing a past answer into a missed box: a
    # card next time, never a fill.
    soft: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    # The user changed a value filled through this pair: a card from now on.
    card_only: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    # Learned from a card the AI raised.
    from_ai: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    def __repr__(self) -> str:
        return f"<ProfileMeaningPair {self.field_key} {self.verdict} by {self.by}>"


class SharedMeaningPair(Base):
    """Spec 087 PR 4 (FR-21): two sanitized wordings people said mean the
    same. No user id, no value: only the counts. Offered to others as a
    card (never a fill) at 3 or more people and no "not the same"."""

    __tablename__ = "shared_meaning_pairs"
    __table_args__ = (
        UniqueConstraint("cleaned_a", "cleaned_b", name="uq_shared_meaning_pairs"),
    )

    id: Mapped[uuid.UUID] = _id()
    cleaned_a: Mapped[str] = mapped_column(String(255), nullable=False)
    cleaned_b: Mapped[str] = mapped_column(String(255), nullable=False)
    users: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    rejects: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class SharedMeaningVote(Base):
    """One person's word on a shared pair, so the counts are of distinct
    people and go with the account (export, delete). Never a value."""

    __tablename__ = "shared_meaning_pair_votes"
    __table_args__ = (
        UniqueConstraint("pair_id", "user_id", name="uq_shared_meaning_pair_votes"),
        CheckConstraint(
            "verdict in ('same','different')",
            name="ck_shared_meaning_pair_votes_verdict",
        ),
    )

    id: Mapped[uuid.UUID] = _id()
    pair_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("shared_meaning_pairs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[uuid.UUID] = _user(index=True)
    verdict: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class ProfileImportRun(Base):
    """One dry run, import or rollback for one user. The report holds no values."""

    __tablename__ = "profile_import_runs"

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID | None] = _user(nullable=True, index=True)
    # dry_run, apply or rollback
    mode: Mapped[str] = mapped_column(String(8), nullable=False)
    catalog_version: Mapped[int] = mapped_column(Integer, nullable=False)
    code_version: Mapped[str] = mapped_column(String(40), nullable=False)
    counts: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    report: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    started_at: Mapped[datetime] = _created()
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    error: Mapped[str | None] = mapped_column(Text, nullable=True)


class ProfileMatcherShadow(Base):
    """One page Job Catcher filled in shadow mode (spec 084, research D42,
    data-model 1.1): per box the legacy key, the new field, decision, layer,
    score and whether they agree. Never a value; a cleaned wording only for
    a disagreement on a field nobody counts as sensitive (``shadow.record``
    checks it again). Kept 30 days (``shadow.purge``)."""

    __tablename__ = "profile_matcher_shadow"

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID] = _user(index=True)
    # fillRecord.systemOf(url): greenhouse, lever, workday, generic...
    system: Mapped[str] = mapped_column(String(24), nullable=False)
    # The page's host only (no path, query or port)
    host: Mapped[str] = mapped_column(String(255), nullable=False)
    extension_version: Mapped[str] = mapped_column(String(16), nullable=False)
    # At most 200 rows: {kind, legacy, field_key, decision, layer, score,
    # agree, cleaned}
    boxes: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    boxes_seen: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    boxes_agree: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    def __repr__(self) -> str:
        return (
            f"<ProfileMatcherShadow {self.system} {self.boxes_agree}/{self.boxes_seen}>"
        )


class FillMap(Base):
    """Spec 087 PR 6: what a box on a site asks for, as an AI page map
    read it (a recipe), per user or shared. Never a value, never a page id.

    ``scope``: the hiring system's id, or ``h:`` and a hash of the host.
    ``fingerprint``: a hash of the box's kind, label, choices and section
    (``fill_map.fingerprint``). A user's row is a card until they confirm it
    (``confirmed``); then it replays with no AI call. ``rejected``: "Not
    this", never offered again. ``fails``: writes that didn't hold (2 turn
    the recipe off). A shared row (no user) counts the people whose maps
    agree (``agree``) and keeps the sanitized ``label`` for the owner; it is
    a card at 3 or more and fills only once the owner ``promoted`` it.
    Rows expire after 30 days unused."""

    __tablename__ = "fill_maps"
    __table_args__ = (
        Index(
            "uq_fill_maps_mine",
            "user_id",
            "scope",
            "fingerprint",
            unique=True,
            postgresql_where=_MINE,
            sqlite_where=_MINE,
        ),
        Index(
            "uq_fill_maps_shared",
            "scope",
            "fingerprint",
            "key",
            unique=True,
            postgresql_where=_SHARED,
            sqlite_where=_SHARED,
        ),
        Index("ix_fill_maps_scope_fingerprint", "scope", "fingerprint"),
    )

    id: Mapped[uuid.UUID] = _id()
    user_id: Mapped[uuid.UUID | None] = _user(nullable=True, index=True)
    scope: Mapped[str] = mapped_column(String(80), nullable=False)
    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    key: Mapped[str] = mapped_column(String(40), nullable=False)
    widget: Mapped[str] = mapped_column(String(24), nullable=False, default="unknown")
    label: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    confirmed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    rejected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    promoted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    agree: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    fails: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    def __repr__(self) -> str:
        return f"<FillMap {self.scope} {self.key}>"
