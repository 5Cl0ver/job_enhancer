"""Low-level reads and writes of the profile tables (spec 083).

The only module that writes ``profile_answers``, ``profile_answer_history``,
``profile_wordings`` and ``profile_custom_fields``. ``save_answer`` applies
the store's own rules (contracts 1.2, research D14 and D15):

- Claude never replaces the user's answer, and nothing but the user (or the
  import) brings back a forgotten one;
- typing a value confirms it; Claude's, the résumé's and the account's
  values stay unconfirmed;
- the same value again only counts (``seen_count``), with no history;
- every change keeps the old value in history (50 per answer; the import's
  own rows are never trimmed).

Type checks, scopes and secrets are ``write.py``'s job. Functions only
flush; the caller owns the commit.

One rule is the store's own too (spec 092): a Social Security number is
never written (``save_answer`` raises ``Refused``, history keeps a blank)
and never read back (``user_answers`` and ``get_answer`` leave such a row
out), whatever the caller checked.
"""

import base64
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select

from app.models.ssn_events import ssn_removed
from app.profile import catalog
from app.profile.clean import clean_question
from app.profile.models import (
    ProfileAnswer,
    ProfileAnswerHistory,
    ProfileCustomField,
    ProfileWording,
)
from app.services.ssn_guard import is_ssn_value

HISTORY_KEPT = 50
SITES_KEPT = 20
# Sources that are the user's own word: Claude never overwrites these.
USER_SOURCES = frozenset({"you", "form", "import", "restore"})
# Sources that confirm a value by saving it (D14).
CONFIRMING = frozenset({"you", "form", "restore"})
# Sources that may not bring back a forgotten answer (D15).
NO_UNFORGET = frozenset({"claude", "resume", "account", "derived"})
_KEEP_FOREVER = frozenset({"import", "import_clash"})
# Links a person made or confirmed (085-E, W2): typed in the app, on a form,
# or brought in by the import. Only these are the user's own wording to the
# matcher; a link Job Catcher made from a kept fill (``rule``, ``ai``) is
# only a note, and never moves one of these to another field.
TRUSTED_LINKS = frozenset({"you", "form", "import"})


def trusted_link(linked_by: str | None) -> bool:
    return linked_by in TRUSTED_LINKS


_CHANGED_BY = {
    "you": "you",
    "form": "form",
    "claude": "claude",
    "import": "import",
    "restore": "restore",
}
_REASON = {
    "you": "edit",
    "form": "form_change",
    "claude": "edit",
    "import": "import",
    "restore": "restore",
    "derived": "derived",
}


def now() -> datetime:
    return datetime.now(UTC)


class Refused(Exception):
    """An answer the store never keeps (spec 092: a Social Security number)."""


def _words(answer: ProfileAnswer, labels: dict[str, str] | None = None) -> list:
    """What an answer's box said: its old keys and its custom field's label
    (never the field key: "id.first_name" is not an ID box)."""
    return [*(answer.legacy_keys or []), (labels or {}).get(answer.field_key)]


def kind_of(field_key: str | None) -> list[str] | None:
    """What a catalog field is, for the nine-digit rule (spec 093): only a
    phone, a postal code or pay may be nine digits. Its key and its label;
    never read as an ID box's words. None for a custom field (its label is
    its words)."""
    if not field_key or catalog.is_custom(field_key):
        return None
    try:
        return [field_key, catalog.field(field_key).label]
    except Exception:  # noqa: BLE001 - a key the catalog no longer has
        return [field_key]


def holds_ssn(answer: ProfileAnswer, labels: dict[str, str] | None = None) -> bool:
    """A stored answer that is a Social Security number (or was, and came
    back blank): never handed to any reader."""
    if ssn_removed(answer):
        return True
    words = _words(answer, labels)
    kind = kind_of(answer.field_key)
    return is_ssn_value(answer.value, *words, kind=kind) or is_ssn_value(
        answer.value_text, *words, kind=kind
    )


async def _labels(db, user_id: uuid.UUID) -> dict[str, str]:
    rows = await db.execute(
        select(ProfileCustomField.key, ProfileCustomField.label).where(
            ProfileCustomField.user_id == user_id
        )
    )
    return {key: label for key, label in rows.all()}


@dataclass(frozen=True)
class AnswerChange:
    answer: ProfileAnswer
    changed: bool
    previous_value: Any = None
    history_id: uuid.UUID | None = None


# ── answers ───────────────────────────────────────────────────────────────
async def get_answer(
    db,
    user_id: uuid.UUID,
    field_key: str,
    *,
    company_key: str | None = None,
) -> ProfileAnswer | None:
    """The everywhere answer, or with ``company_key`` that job's answer.
    Never one that holds a Social Security number (spec 092)."""
    a = await _answer_row(db, user_id, field_key, company_key=company_key)
    if a is None or ssn_removed(a):
        return None
    if a.value is None:
        return a
    if holds_ssn(a, await _label_of(db, user_id, field_key)):
        return None
    return a


async def _label_of(db, user_id: uuid.UUID, field_key: str) -> dict[str, str]:
    """A custom field's label, as ``holds_ssn`` wants it ({} for a catalog
    field: its key says what it is)."""
    if not field_key.startswith("custom."):
        return {}
    label = await db.scalar(
        select(ProfileCustomField.label).where(
            ProfileCustomField.user_id == user_id,
            ProfileCustomField.key == field_key,
        )
    )
    return {field_key: label} if label else {}


async def _answer_row(
    db,
    user_id: uuid.UUID,
    field_key: str,
    *,
    company_key: str | None = None,
) -> ProfileAnswer | None:
    """The stored row itself, whatever it holds (the store's own use)."""
    q = select(ProfileAnswer).where(
        ProfileAnswer.user_id == user_id, ProfileAnswer.field_key == field_key
    )
    if company_key is None:
        q = q.where(ProfileAnswer.scope == "everywhere")
    else:
        q = q.where(
            ProfileAnswer.scope == "job", ProfileAnswer.company_key == company_key
        )
    return (await db.execute(q)).scalar_one_or_none()


async def answer_by_id(db, user_id: uuid.UUID, answer_id: uuid.UUID):
    a = await db.get(ProfileAnswer, answer_id)
    if a is None or a.user_id != user_id or ssn_removed(a):
        return None
    return a


async def user_answers(
    db, user_id: uuid.UUID, *, include_forgotten: bool = False
) -> list[ProfileAnswer]:
    q = select(ProfileAnswer).where(ProfileAnswer.user_id == user_id)
    if not include_forgotten:
        q = q.where(ProfileAnswer.forgotten_at.is_(None))
    rows = list((await db.execute(q.order_by(ProfileAnswer.field_key))).scalars())
    # Spec 092: a Social Security number saved by an older version is never
    # read back, by any reader (they all load through here).
    labels = (
        await _labels(db, user_id)
        if any(r.field_key.startswith("custom.") and r.value is not None for r in rows)
        else {}
    )
    return [r for r in rows if not holds_ssn(r, labels)]


async def add_history(
    db,
    answer: ProfileAnswer,
    *,
    old_value: Any,
    old_source: str | None,
    changed_by: str,
    reason: str,
    old_value_text: str | None = None,
    new_value: Any = None,
    new_source: str | None = None,
) -> ProfileAnswerHistory:
    # Spec 092: history never holds a Social Security number either.
    words = _words(answer, await _label_of(db, answer.user_id, answer.field_key))
    kind = kind_of(answer.field_key)
    if is_ssn_value(old_value, *words, kind=kind) or is_ssn_value(
        old_value_text, *words, kind=kind
    ):
        old_value = old_value_text = None
    if is_ssn_value(new_value, *words, kind=kind):
        new_value = None
    row = ProfileAnswerHistory(
        id=uuid.uuid4(),
        answer_id=answer.id,
        user_id=answer.user_id,
        old_value=old_value,
        old_value_text=old_value_text,
        old_source=old_source,
        new_value=new_value,
        new_source=new_source,
        changed_by=changed_by,
        reason=reason,
        created_at=now(),
    )
    db.add(row)
    await db.flush()
    await _trim(db, answer.id)
    return row


async def _trim(db, answer_id: uuid.UUID) -> None:
    rows = (
        await db.execute(
            select(ProfileAnswerHistory.id, ProfileAnswerHistory.reason)
            .where(ProfileAnswerHistory.answer_id == answer_id)
            .order_by(
                ProfileAnswerHistory.created_at.desc(), ProfileAnswerHistory.id.desc()
            )
        )
    ).all()
    trimmable = [i for i, reason in rows if reason not in _KEEP_FOREVER]
    keep = HISTORY_KEPT - (len(rows) - len(trimmable))
    drop = trimmable[max(keep, 0) :]
    if drop:
        await db.execute(
            delete(ProfileAnswerHistory).where(ProfileAnswerHistory.id.in_(drop))
        )


async def save_answer(
    db,
    user_id: uuid.UUID,
    field_key: str,
    value: Any,
    *,
    source: str,
    value_text: str | None = None,
    scope: str = "everywhere",
    company_key: str | None = None,
    saved_job_id: uuid.UUID | None = None,
    source_detail: str | None = None,
    confirmed: bool | None = None,
    sensitive: bool = False,
    options: list | None = None,
    widget: str | None = None,
    legacy_key: str | None = None,
    reason: str | None = None,
) -> AnswerChange:
    """Insert or change one answer. ``confirmed`` overrides D14 (the import
    says what the legacy row implied)."""
    if value_text is None and value is not None:
        value_text = str(value)
    # Spec 092: never a Social Security number, whoever the caller is. The
    # box's words (for the nine-digit rule): the key it came under and the
    # custom field's own label.
    words = [legacy_key, *(await _label_of(db, user_id, field_key)).values()]
    kind = kind_of(field_key)
    if is_ssn_value(value, *words, kind=kind) or is_ssn_value(
        value_text, *words, kind=kind
    ):
        raise Refused(field_key)
    answer = await _answer_row(
        db, user_id, field_key, company_key=company_key if scope == "job" else None
    )
    stamp = now()
    confirms = confirmed if confirmed is not None else source in CONFIRMING

    if answer is None:
        answer = ProfileAnswer(
            id=uuid.uuid4(),
            user_id=user_id,
            field_key=field_key,
            scope=scope,
            company_key=company_key if scope == "job" else None,
            saved_job_id=saved_job_id,
            value=value,
            value_text=value_text,
            source=source,
            source_detail=source_detail,
            confirmed_at=stamp if confirms else None,
            needs_look=(
                "unconfirmed_sensitive" if sensitive and not confirms else None
            ),
            options=options,
            widget=widget,
            use_count=0,
            seen_count=1,
            legacy_keys=[legacy_key] if legacy_key else [],
            created_at=stamp,
            updated_at=stamp,
        )
        db.add(answer)
        await db.flush()
        return AnswerChange(answer, True)

    if answer.forgotten_at is not None and source in NO_UNFORGET:
        return AnswerChange(answer, False)
    if (
        source == "claude"
        and answer.source in USER_SOURCES
        and answer.forgotten_at is None
        and answer.value is not None
    ):
        return AnswerChange(answer, False)

    if legacy_key and legacy_key not in (answer.legacy_keys or []):
        answer.legacy_keys = [*(answer.legacy_keys or []), legacy_key]
    if saved_job_id and not answer.saved_job_id:
        answer.saved_job_id = saved_job_id
    if options is not None:
        answer.options = options
    if widget is not None:
        answer.widget = widget

    if answer.value == value and answer.forgotten_at is None:
        answer.seen_count = (answer.seen_count or 0) + 1
        if confirms and answer.confirmed_at is None:
            answer.confirmed_at = stamp
            if answer.needs_look == "unconfirmed_sensitive":
                answer.needs_look = None
        answer.updated_at = stamp
        await db.flush()
        return AnswerChange(answer, False, answer.value)

    previous, previous_text, previous_source = (
        answer.value,
        answer.value_text,
        answer.source,
    )
    answer.value = value
    answer.value_text = value_text
    answer.source = source
    answer.source_detail = source_detail
    answer.forgotten_at = None
    answer.confirmed_at = stamp if confirms else None
    if confirms:
        answer.needs_look = None
    elif sensitive:
        answer.needs_look = "unconfirmed_sensitive"
    answer.updated_at = stamp
    await db.flush()
    history = await add_history(
        db,
        answer,
        old_value=previous,
        old_value_text=previous_text,
        old_source=previous_source,
        new_value=value,
        new_source=source,
        changed_by=_CHANGED_BY.get(source, "system"),
        reason=reason or _REASON.get(source, "edit"),
    )
    return AnswerChange(answer, True, previous, history.id)


async def forget(db, answer: ProfileAnswer, *, changed_by: str) -> None:
    """D15: the value goes to history; the row stays, marked forgotten."""
    if answer.forgotten_at is not None:
        return
    previous, previous_text, previous_source = (
        answer.value,
        answer.value_text,
        answer.source,
    )
    answer.value = None
    answer.value_text = None
    answer.forgotten_at = now()
    answer.updated_at = answer.forgotten_at
    answer.needs_look = None
    await db.flush()
    await add_history(
        db,
        answer,
        old_value=previous,
        old_value_text=previous_text,
        old_source=previous_source,
        changed_by=changed_by,
        reason="forget",
    )


async def history_by_id(db, user_id: uuid.UUID, history_id: uuid.UUID):
    row = await db.get(ProfileAnswerHistory, history_id)
    return row if row is not None and row.user_id == user_id else None


async def history_for(db, answer_id: uuid.UUID, limit: int = 20):
    rows = await db.execute(
        select(ProfileAnswerHistory)
        .where(ProfileAnswerHistory.answer_id == answer_id)
        .order_by(
            ProfileAnswerHistory.created_at.desc(), ProfileAnswerHistory.id.desc()
        )
        .limit(limit)
    )
    return list(rows.scalars())


async def restore(db, user_id: uuid.UUID, history_id: uuid.UUID):
    """Put a history row's old value back (source ``restore``)."""
    row = await history_by_id(db, user_id, history_id)
    if row is None:
        return None
    answer = await db.get(ProfileAnswer, row.answer_id)
    if answer is None:
        return None
    try:
        await save_answer(
            db,
            user_id,
            answer.field_key,
            row.old_value,
            value_text=row.old_value_text,
            source="restore",
            scope=answer.scope,
            company_key=answer.company_key,
        )
    except Refused:
        return None  # a Social Security number never comes back (spec 092)
    return answer


async def mark_used(db, answers: list[ProfileAnswer]) -> None:
    stamp = now()
    for a in answers:
        a.use_count = (a.use_count or 0) + 1
        a.last_used_at = stamp
    await db.flush()


# ── custom fields ─────────────────────────────────────────────────────────
def _custom_key(row_id: uuid.UUID) -> str:
    return "custom." + base64.b32encode(row_id.bytes).decode()[:8].lower()


async def create_custom_field(
    db,
    user_id: uuid.UUID,
    label: str,
    *,
    type: str,
    reuse: str,
    created_from: str,
    sensitive: bool = False,
    options: list | None = None,
) -> ProfileCustomField:
    while True:
        row_id = uuid.uuid4()
        key = _custom_key(row_id)
        if await get_custom_field(db, user_id, key) is None:
            break
    stamp = now()
    row = ProfileCustomField(
        id=row_id,
        user_id=user_id,
        key=key,
        label=(label or "").strip()[:500] or "Question",
        type=type,
        reuse=reuse,
        sensitive=sensitive,
        options=options,
        created_from=created_from,
        created_at=stamp,
        updated_at=stamp,
    )
    db.add(row)
    await db.flush()
    return row


async def get_custom_field(db, user_id: uuid.UUID, key: str):
    return (
        await db.execute(
            select(ProfileCustomField).where(
                ProfileCustomField.user_id == user_id, ProfileCustomField.key == key
            )
        )
    ).scalar_one_or_none()


async def custom_fields(db, user_id: uuid.UUID, *, include_merged: bool = False):
    q = select(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
    if not include_merged:
        q = q.where(ProfileCustomField.merged_into.is_(None))
    return list((await db.execute(q.order_by(ProfileCustomField.created_at))).scalars())


# ── wordings ──────────────────────────────────────────────────────────────
async def wording_for(db, user_id: uuid.UUID | None, cleaned: str):
    q = select(ProfileWording).where(ProfileWording.cleaned == cleaned)
    q = q.where(
        ProfileWording.user_id.is_(None)
        if user_id is None
        else ProfileWording.user_id == user_id
    )
    return (await db.execute(q)).scalar_one_or_none()


async def user_wordings(db, user_id: uuid.UUID) -> list[ProfileWording]:
    rows = await db.execute(
        select(ProfileWording)
        .where(ProfileWording.user_id == user_id)
        .order_by(ProfileWording.created_at)
    )
    return list(rows.scalars())


async def shared_wordings(db) -> list[ProfileWording]:
    rows = await db.execute(
        select(ProfileWording).where(ProfileWording.user_id.is_(None))
    )
    return list(rows.scalars())


CHOICES_KEPT = 40


def _choices(choices) -> list[str] | None:
    """At most 40 choices, each at most 120 characters; None when none."""
    if not isinstance(choices, list | tuple):
        return None
    out = [" ".join(str(c).split())[:120] for c in choices if str(c or "").strip()]
    return out[:CHOICES_KEPT] or None


async def upsert_wording(
    db,
    user_id: uuid.UUID,
    text: str,
    field_key: str,
    *,
    linked_by: str,
    site: str | None = None,
    from_form: bool = False,
    lang: str = "en",
    choices: list | None = None,
) -> ProfileWording | None:
    """One field per wording per user: linking again moves it. A wording
    that reads a yes/no field's opposite is never linked (spec 084,
    ``matcher.plain_link``): None, as for a wording with no words.
    ``choices`` (spec 086 A): the choices as the site showed them, kept on
    the wording (the newest site's)."""
    from app.profile.matcher import plain_link

    cleaned = clean_question(text, lang)
    if not cleaned or not plain_link(cleaned, field_key):
        return None
    original = " ".join(str(text).split())[:500]
    row = await wording_for(db, user_id, cleaned)
    stamp = now()
    if row is None:
        row = ProfileWording(
            id=uuid.uuid4(),
            user_id=user_id,
            cleaned=cleaned,
            original=original,
            field_key=field_key,
            lang=lang,
            linked_by=linked_by,
            from_form=from_form,
            sites_seen=[site] if site else [],
            times_seen=1,
            choices=_choices(choices),
            created_at=stamp,
            updated_at=stamp,
        )
        db.add(row)
    else:
        if (
            row.field_key != field_key
            and trusted_link(row.linked_by)
            and not trusted_link(linked_by)
        ):
            # A kept fill's guess never moves a link a person made (085-E).
            return row
        if row.field_key != field_key:
            row.field_key = field_key
            row.linked_by = linked_by
            # Only the new link's own origin counts (a move in the app is
            # never a form vote, D9).
            row.from_form = from_form
        row.original = original
        if _choices(choices):
            row.choices = _choices(choices)
        row.times_seen = (row.times_seen or 0) + 1
        row.from_form = row.from_form or from_form
        if site:
            sites = [s for s in (row.sites_seen or []) if s != site]
            row.sites_seen = [*sites, site][-SITES_KEPT:]
        row.updated_at = stamp
    await db.flush()
    return row


async def delete_wording(db, user_id: uuid.UUID, wording_id: uuid.UUID) -> bool:
    row = await db.get(ProfileWording, wording_id)
    if row is None or row.user_id != user_id:
        return False  # shared rows (user_id NULL) can't be deleted by users
    await db.delete(row)
    await db.flush()
    return True
