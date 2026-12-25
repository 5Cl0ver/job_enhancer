"""The profile's write API (spec 083, contracts 1.2).

Every writer in the app goes through ``set_answer`` and the functions below;
``store.save_answer`` does the persistence and the store's own rules. The
nine rules of ``set_answer``:

1. The scope comes from the field (``reuse``): ``job`` answers need a saved
   job or a company; ``never`` fields are not saved (research D1, D13).
2. Claude never replaces the user's answer, nor brings back a forgotten one.
3. Typing (you, form, restore) confirms; Claude, résumé and account don't.
4. A sensitive answer saved unconfirmed waits in Needs a look (D14).
5. The same value again only counts.
6. Saving a value brings a forgotten answer back (D15).
7. A birth date works out over 18 and over 21 (D5).
8. Secrets, a Social Security number (by its shape, spec 092) and résumé
   page-break junk are refused.
9. Values are checked against the field's type; ``value_text`` is computed.

Functions only flush; the caller owns the commit.
"""

import contextlib
import json
import re
import uuid
from dataclasses import dataclass
from datetime import date
from typing import Any, Literal

from sqlalchemy import select

from app.profile import catalog, store
from app.profile.models import ProfileAnswer, ProfileWording
from app.services.bots.config import PER_YEAR
from app.services.resume_reader import has_page_break_words
from app.services.secret_answers import is_secret_answer, is_secret_question
from app.services.ssn_guard import has_ssn_shape, is_ssn_value

Source = Literal[
    "you", "form", "claude", "resume", "account", "import", "restore", "derived"
]
AnswerChange = store.AnswerChange
CUSTOM_TYPES = frozenset(
    {
        "text",
        "long_text",
        "yes_no",
        "choice",
        "multi_choice",  # spec 084: a check list or chips on a form
        "number",
        "date",
        "essay",
    }
)
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CURRENCY = re.compile(r"^[A-Z]{3}$")
_YES = {"yes", "y", "true", "1", "on"}
_NO = {"no", "n", "false", "0", "off"}
_PERIOD_WORDS = {
    "year": "a year",
    "hour": "an hour",
    "month": "a month",
    "week": "a week",
    "day": "a day",
}


class ProfileError(Exception):
    code = "PROFILE_ERROR"


class UnknownField(ProfileError):
    code = "UNKNOWN_FIELD"


class NotSaved(ProfileError):
    code = "NOT_SAVED"


class NeedsJob(ProfileError):
    code = "NEEDS_JOB"


class SecretAnswer(ProfileError):
    code = "SECRET_ANSWER"


class JunkAnswer(ProfileError):
    code = "JUNK_ANSWER"


class NegatedWording(ProfileError):
    """The wording asks the field's opposite ("Are you under 18?" for over
    18): a plain link would fill the wrong answer (spec 084, Notes from the
    build). The pattern layer matches it each time, with its transform."""

    code = "NEGATED_WORDING"


class BadValue(ProfileError):
    code = "BAD_VALUE"

    def __init__(self, field: str, expected: str):
        super().__init__(f"{field} expects {expected}")
        self.field = field
        self.expected = expected


@dataclass(frozen=True)
class FieldSpec:
    """What set_answer needs to know of a catalog or custom field."""

    key: str
    label: str
    type: str
    reuse: str
    sensitive: bool
    store: bool = True


async def field_spec(db, user_id: uuid.UUID, key: str) -> FieldSpec:
    """The field for a key; a merged custom field leads to its target."""
    f = catalog.field(key)
    if f is not None:
        return FieldSpec(f.id, f.label, f.type, f.reuse, f.sensitive, f.store)
    if catalog.is_custom(key):
        seen = set()
        cf = await store.get_custom_field(db, user_id, key)
        while cf is not None and cf.merged_into and cf.key not in seen:
            seen.add(cf.key)
            target = cf.merged_into
            if catalog.field(target) is not None:
                return await field_spec(db, user_id, target)
            cf = await store.get_custom_field(db, user_id, target)
        if cf is not None:
            t = "long_text" if cf.type == "essay" else cf.type
            return FieldSpec(cf.key, cf.label, t, cf.reuse, cf.sensitive)
    raise UnknownField(key)


# ── values ────────────────────────────────────────────────────────────────
def _number(raw: Any) -> int | float | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int | float):
        return raw
    text = str(raw or "").replace(",", "").strip()
    try:
        n = float(text)
    except ValueError:
        return None
    return int(n) if n.is_integer() else n


def _money(key: str, raw: Any) -> tuple[dict, str]:
    if not isinstance(raw, dict):
        raw = {"amount": raw}
    amount = _number(raw.get("amount"))
    if amount is None or amount <= 0:
        raise BadValue(key, "money")
    currency = str(raw.get("currency") or "USD").strip().upper()
    period = str(raw.get("period") or "year").strip().lower()
    if not _CURRENCY.match(currency) or period not in PER_YEAR:
        raise BadValue(key, "money")
    amount = round(amount)
    text = f"{amount:,} {currency} {_PERIOD_WORDS.get(period, 'a ' + period)}"
    return {"amount": amount, "currency": currency, "period": period}, text


def _strings(raw: Any) -> list[str]:
    items = raw if isinstance(raw, list | tuple) else [raw]
    return [str(v).strip() for v in items if v is not None and str(v).strip()]


_LANGUAGE_SPLIT = re.compile(r"\s*[,;/]\s*")
LANGUAGES_MAX = 10


def _languages(key: str, raw: Any) -> list[dict]:
    """Languages as the profile keeps them: a list of ``{"language": …}``
    entries (spec 020's shape). A name, a list of names or a box's ticks
    ("English, Spanish") become entries; anything else is BadValue, never a
    plain string kept as it is (085-E: that one broke every fill)."""
    from pydantic import ValidationError

    from app.schemas.user import LanguageEntry

    items = raw if isinstance(raw, list | tuple) else [raw]
    out: list[dict] = []
    for item in items:
        if isinstance(item, dict):
            entries = [dict(item)]
        elif isinstance(item, str):
            entries = [{"language": n} for n in _LANGUAGE_SPLIT.split(item.strip())]
        else:
            raise BadValue(key, "languages")
        for entry in entries:
            name = str(entry.get("language") or "").strip()
            if not name or name == "None":
                continue
            entry["language"] = name
            try:
                LanguageEntry.model_validate(entry)
            except ValidationError as e:
                raise BadValue(key, "languages") from e
            if all(o["language"].casefold() != name.casefold() for o in out):
                out.append(entry)
    if not out or len(out) > LANGUAGES_MAX:
        raise BadValue(key, "languages")
    return out


def check_column(key: str, stored: Any) -> None:
    """A field kept in a profile column must fit that column as the app reads
    it back (``ApplicationProfileSchema``), or every read of the profile and
    the autofill bundle would fail (085-E). BadValue when it doesn't."""
    from pydantic import ValidationError

    from app.schemas.user import ApplicationProfileSchema

    f = catalog.field(key)
    col = f.legacy.column if f is not None else None
    if not col or key in _OWN_SHAPE or col not in ApplicationProfileSchema.model_fields:
        return
    try:
        ApplicationProfileSchema.model_validate({col: stored})
    except ValidationError as e:
        raise BadValue(key, f.type) from e


# Kept in their columns their own way (``read.row_from``).
_OWN_SHAPE = frozenset({"pay.expected", "wants.radius"})


def coerce(key: str, ftype: str, raw: Any) -> tuple[Any, str]:
    """(stored value, value_text) for a field type, or BadValue."""
    if raw is None:
        raise BadValue(key, ftype)
    if ftype == "yes_no":
        if isinstance(raw, bool):
            value = raw
        else:
            words = str(raw).strip().lower()
            first = re.split(r"[\s,.;:!-]+", words, maxsplit=1)[0]
            if words in _YES or first in {"yes", "y"}:
                value = True
            elif words in _NO or first in {"no", "n"}:
                value = False
            else:
                raise BadValue(key, ftype)
            # "Yes, I am authorized" is a yes; the form's own words are kept.
            if words not in _YES | _NO:
                return value, str(raw).strip()
        return value, "Yes" if value else "No"
    if ftype == "money":
        return _money(key, raw)
    if ftype == "number":
        if isinstance(raw, dict):  # a number with its unit (wants.radius)
            n = _number(raw.get("value"))
            unit = str(raw.get("unit") or "").strip()
            if n is None:
                raise BadValue(key, ftype)
            return {"value": n, "unit": unit}, f"{n} {unit}".strip()
        n = _number(raw)
        if n is None:
            raise BadValue(key, ftype)
        return n, str(n)
    if ftype in {"multi_choice", "list"}:
        items = _strings(raw)
        if not items:
            raise BadValue(key, ftype)
        return items, ", ".join(items)
    if ftype == "place":
        if isinstance(raw, dict):
            text = str(raw.get("text") or "").strip()
            value = {k: v for k, v in raw.items() if v not in (None, "")}
        else:
            text = str(raw).strip()
            value = {"text": text}
        if not text:
            raise BadValue(key, ftype)
        return value, text
    if ftype == "self_id":
        # 091 FR-202: the user's own pick on a form arrives as the choice's
        # words (or a list of ticks). It is their answer: kept as
        # ``{on: true, choices: [...]}``. (It used to be refused, 422, while
        # the panel said "Saved": nothing was ever kept.)
        # Only who the person is (``selfid.*``): a consent kept in this
        # shape ("SMS: No") is never switched on by its own words.
        if key.startswith("selfid.") and isinstance(raw, str | list | tuple):
            choices = [c[:200] for c in _strings(raw)][:20]
            if not choices:
                raise BadValue(key, ftype)
            return {"on": True, "choices": choices}, ", ".join(choices)
        if not isinstance(raw, dict):
            raise BadValue(key, ftype)
        on = bool(raw.get("on"))
        choices = _strings(raw.get("choices") or [])
        return {"on": on, "choices": choices}, ", ".join(choices) if on else ""
    if ftype == "languages":
        items = _languages(key, raw)
        return items, ", ".join(i["language"] for i in items)
    if ftype == "date":
        if isinstance(raw, date):
            raw = raw.isoformat()
        text = str(raw).strip()
        if not text or isinstance(raw, dict | list):
            raise BadValue(key, ftype)
        if _ISO_DATE.match(text):
            try:
                date.fromisoformat(text)
            except ValueError as e:
                raise BadValue(key, ftype) from e
        # Words ("Two weeks after an offer") stay as typed: today's column
        # holds them, and the import is lossless (Notes from the build).
        return text, text
    # text, long_text, choice, file
    if isinstance(raw, dict):
        raise BadValue(key, ftype)
    text = (
        ", ".join(_strings(raw)) if isinstance(raw, list | tuple) else str(raw).strip()
    )
    if not text:
        raise BadValue(key, ftype)
    return text, text


# ── scope ─────────────────────────────────────────────────────────────────
async def company_of(
    db, saved_job_id: uuid.UUID | None, user_id: uuid.UUID | None = None
) -> str | None:
    """A saved job's company, lowercased; None for a job that isn't the
    user's (``user_id`` given) or doesn't exist."""
    if saved_job_id is None:
        return None
    from app.models.job_listing import JobListing
    from app.models.saved_job import SavedJob

    row = (
        await db.execute(
            select(SavedJob.custom_company, JobListing.company)
            .join(JobListing, JobListing.id == SavedJob.job_listing_id)
            .where(
                SavedJob.id == saved_job_id,
                *([SavedJob.user_id == user_id] if user_id is not None else []),
            )
        )
    ).first()
    if row is None:
        return None
    name = (row[0] or row[1] or "").strip().lower()
    return name[:255] or None


def _age(birth: date, today: date) -> int:
    return (
        today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
    )


async def _derive_age(db, user_id: uuid.UUID, birth_answer: ProfileAnswer) -> None:
    try:
        born = date.fromisoformat(str(birth_answer.value))
    except ValueError:
        return
    years = _age(born, date.today())
    confirmed = birth_answer.confirmed_at is not None
    for key, flag in (("age.over_18", years >= 18), ("age.over_21", years >= 21)):
        current = await store.get_answer(db, user_id, key)
        if (
            not confirmed
            and current is not None
            and current.value is not None
            and current.source in store.USER_SOURCES
        ):
            continue  # an unconfirmed birth date never overrides the user
        await store.save_answer(
            db,
            user_id,
            key,
            flag,
            value_text="Yes" if flag else "No",
            source="derived",
            confirmed=confirmed,
            sensitive=True,
            source_detail="age.birth_date",
        )


# ── the write API ─────────────────────────────────────────────────────────
async def set_answer(
    db,
    user_id: uuid.UUID,
    field_key: str,
    value: Any,
    *,
    source: Source,
    saved_job_id: uuid.UUID | None = None,
    company_key: str | None = None,
    wording: str | None = None,
    site: str | None = None,
    options: list[str] | None = None,
    widget: str | None = None,
    legacy_key: str | None = None,
    source_detail: str | None = None,
    confirmed: bool | None = None,
    value_text: str | None = None,
) -> AnswerChange:
    """``value_text`` keeps the words a legacy row showed (the import and the
    legacy adapters); otherwise it is worked out from the value."""
    spec = await field_spec(db, user_id, field_key)
    # A wording a rule takes away from this field (085-E round 3: a Yes
    # typed on "eligible to obtain a clearance", named the clearance held
    # by an older match) is kept as the field the rule names instead.
    if wording:
        from app.profile.clean import clean_question
        from app.profile.matcher import moved_by_wording

        moved = moved_by_wording(clean_question(wording), spec.key)
        if moved is not None:
            spec = await field_spec(db, user_id, moved)
    if spec.reuse == "never" or not spec.store:
        raise NotSaved(spec.key)
    if is_secret_answer(legacy_key, wording) or is_secret_question(spec.label):
        raise SecretAnswer(spec.key)
    # Spec 092: a Social Security number is never kept, whatever the box was
    # called ("Identification Number"): refused by the answer's own shape.
    words = (wording, spec.label, legacy_key)
    if is_ssn_value(value, *words) or is_ssn_value(value_text, *words):
        raise SecretAnswer(spec.key)
    # Spec 093: nor under words that hold one ("Is 123-45-6789 correct?").
    if any(has_ssn_shape(w) for w in words if w):
        raise SecretAnswer(spec.key)
    stored, text = coerce(spec.key, spec.type, value)
    check_column(spec.key, stored)
    if value_text is not None and value_text.strip():
        text = value_text.strip()
    if is_ssn_value(stored, *words) or is_ssn_value(text, *words):
        raise SecretAnswer(spec.key)
    if isinstance(text, str) and has_page_break_words(text):
        raise JunkAnswer(spec.key)

    scope = "everywhere"
    if spec.reuse == "job":
        scope = "job"
        mine = await company_of(db, saved_job_id, user_id)
        if saved_job_id is not None and mine is None:
            saved_job_id = None  # not this user's job: never linked
        company_key = (company_key or "").strip().lower()[:255] or mine
        if not company_key:
            raise NeedsJob(spec.key)
    else:
        saved_job_id = None
        company_key = None

    try:
        change = await store.save_answer(
            db,
            user_id,
            spec.key,
            stored,
            value_text=text,
            source=source,
            scope=scope,
            company_key=company_key,
            saved_job_id=saved_job_id,
            source_detail=source_detail,
            confirmed=confirmed,
            sensitive=spec.sensitive,
            options=options,
            widget=widget,
            legacy_key=legacy_key,
        )
    except store.Refused:
        raise SecretAnswer(spec.key) from None
    if wording and source in {"you", "form", "import"}:
        await store.upsert_wording(
            db,
            user_id,
            wording,
            spec.key,
            linked_by="form" if source == "form" else source,
            site=site,
            from_form=source == "form" or bool(site),
            choices=options,
        )
    if spec.key == "age.birth_date" and change.answer.value is not None:
        await _derive_age(db, user_id, change.answer)
    return change


async def forget_answer(
    db,
    user_id: uuid.UUID,
    field_key: str,
    *,
    saved_job_id: uuid.UUID | None = None,
    company_key: str | None = None,
    changed_by: str = "you",
) -> ProfileAnswer | None:
    spec = await field_spec(db, user_id, field_key)
    if spec.reuse == "job":
        company_key = (company_key or "").strip().lower()[:255] or await company_of(
            db, saved_job_id, user_id
        )
        if not company_key:
            return None
    else:
        company_key = None
    answer = await store.get_answer(db, user_id, spec.key, company_key=company_key)
    if answer is not None:
        await store.forget(db, answer, changed_by=changed_by)
    return answer


async def confirm_answer(db, user_id: uuid.UUID, answer_id: uuid.UUID):
    answer = await store.answer_by_id(db, user_id, answer_id)
    if answer is None or answer.value is None:
        return answer
    if answer.confirmed_at is None:
        answer.confirmed_at = store.now()
        await store.add_history(
            db,
            answer,
            old_value=answer.value,
            old_value_text=answer.value_text,
            old_source=answer.source,
            new_value=answer.value,
            new_source=answer.source,
            changed_by="you",
            reason="confirm",
        )
    if answer.needs_look in {
        "unconfirmed_sensitive",
        "import_clash",
        "stale",
        "no_match",
    }:
        answer.needs_look = None
    answer.updated_at = store.now()
    await db.flush()
    return answer


async def restore(db, user_id: uuid.UUID, history_id: uuid.UUID):
    """Put an old value back through ``set_answer`` (types, secrets, the
    birth date's flags). An empty old value means it was forgotten then."""
    row = await store.history_by_id(db, user_id, history_id)
    if row is None:
        return None
    answer = await db.get(ProfileAnswer, row.answer_id)
    if answer is None:
        return None
    if row.old_value is None:
        await store.forget(db, answer, changed_by="restore")
        return answer
    change = await set_answer(
        db,
        user_id,
        answer.field_key,
        row.old_value,
        source="restore",
        company_key=answer.company_key if answer.scope == "job" else None,
        value_text=row.old_value_text,
    )
    return change.answer


async def mark_used(
    db,
    user_id: uuid.UUID,
    *,
    answer_ids=(),
    legacy_keys=(),
    field_keys=(),
) -> int:
    answers = await store.user_answers(db, user_id)
    ids, lkeys, fkeys = set(answer_ids), set(legacy_keys), set(field_keys)
    hit = [
        a
        for a in answers
        if a.id in ids
        or a.field_key in fkeys
        or lkeys.intersection(a.legacy_keys or [])
    ]
    await store.mark_used(db, hit)
    return len(hit)


async def link_wording(
    db,
    user_id: uuid.UUID,
    text: str,
    field_key: str,
    *,
    site: str | None = None,
    from_form: bool,
    linked_by: str,
):
    spec = await field_spec(db, user_id, field_key)
    _plain(text, spec.key)
    return await store.upsert_wording(
        db, user_id, text, spec.key, linked_by=linked_by, site=site, from_form=from_form
    )


def _plain(text: str, field_key: str) -> None:
    from app.profile.clean import clean_question
    from app.profile.matcher import plain_link

    if not plain_link(clean_question(text), field_key):
        raise NegatedWording(field_key)


async def unlink_wording(db, user_id: uuid.UUID, wording_id: uuid.UUID) -> bool:
    return await store.delete_wording(db, user_id, wording_id)


async def create_custom_field(
    db,
    user_id: uuid.UUID,
    label: str,
    *,
    type: str,
    reuse: str | None = None,
    sensitive: bool = False,
    options: list[str] | None = None,
    created_from: str,
):
    if type not in CUSTOM_TYPES:
        raise BadValue("type", "one of " + ", ".join(sorted(CUSTOM_TYPES)))
    reuse = "offer" if type == "essay" else (reuse or "everywhere")
    if reuse not in {"everywhere", "job", "offer"}:
        raise BadValue("reuse", "everywhere, job or offer")
    return await store.create_custom_field(
        db,
        user_id,
        label,
        type=type,
        reuse=reuse,
        sensitive=sensitive,
        options=options,
        created_from=created_from,
    )


async def merge_fields(db, user_id: uuid.UUID, from_key: str, into_key: str):
    """Move a custom field's wordings and answers into another field. A clash
    keeps the newer answer; the other goes to history (reason ``merge``)."""
    if not catalog.is_custom(from_key) or from_key == into_key:
        raise UnknownField(from_key)
    source_field = await store.get_custom_field(db, user_id, from_key)
    if source_field is None or source_field.merged_into:
        raise UnknownField(from_key)
    target = await field_spec(db, user_id, into_key)
    if target.key == from_key:
        raise BadValue("into", "another field (this one is merged into it)")
    if target.reuse == "never" or not target.store:
        raise NotSaved(target.key)
    if (target.reuse == "job") != (source_field.reuse == "job"):
        raise BadValue("into", "a field kept the same way (per job or everywhere)")

    words = await db.execute(
        select(ProfileWording).where(
            ProfileWording.user_id == user_id, ProfileWording.field_key == from_key
        )
    )
    for w in words.scalars():
        w.field_key = target.key
    moving = (
        (
            await db.execute(
                select(ProfileAnswer).where(
                    ProfileAnswer.user_id == user_id,
                    ProfileAnswer.field_key == from_key,
                )
            )
        )
        .scalars()
        .all()
    )
    for a in moving:
        existing = await store.get_answer(
            db,
            user_id,
            target.key,
            company_key=a.company_key if a.scope == "job" else None,
        )
        if existing is None:
            a.field_key = target.key
            continue
        newer, older = (
            (a, existing) if a.updated_at >= existing.updated_at else (existing, a)
        )
        if newer is a and a.value is not None:
            # A Social Security number is never carried over (spec 092).
            with contextlib.suppress(store.Refused):
                await store.save_answer(
                    db,
                    user_id,
                    target.key,
                    a.value,
                    value_text=a.value_text,
                    source=a.source,
                    scope=existing.scope,
                    company_key=existing.company_key,
                    reason="merge",
                    confirmed=a.confirmed_at is not None,
                )
        elif older is a and a.value is not None:
            await store.add_history(
                db,
                existing,
                old_value=a.value,
                old_value_text=a.value_text,
                old_source=a.source,
                changed_by="you",
                reason="merge",
            )
        for k in a.legacy_keys or []:
            if k not in (existing.legacy_keys or []):
                existing.legacy_keys = [*(existing.legacy_keys or []), k]
        await store.forget(db, a, changed_by="you")
    source_field.merged_into = target.key
    source_field.updated_at = store.now()
    await db.flush()
    return await store.get_custom_field(db, user_id, target.key) or target


async def resolve_needs_look(
    db,
    user_id: uuid.UUID,
    answer_id: uuid.UUID,
    action: Literal["keep", "change", "delete"],
    value: Any = None,
):
    answer = await store.answer_by_id(db, user_id, answer_id)
    if answer is None:
        return None
    if action == "keep":
        return await confirm_answer(db, user_id, answer_id)
    if action == "change":
        change = await set_answer(
            db,
            user_id,
            answer.field_key,
            value,
            source="you",
            company_key=answer.company_key if answer.scope == "job" else None,
            saved_job_id=answer.saved_job_id,
        )
        return change.answer
    if action == "delete":
        await store.forget(db, answer, changed_by="you")
        return None
    raise BadValue("action", "keep, change or delete")


async def relink_wording(db, user_id: uuid.UUID, wording_id: uuid.UUID, field_key: str):
    """Point one of the user's wordings at another field."""
    from app.profile.matcher import plain_link

    row = await db.get(ProfileWording, wording_id)
    if row is None or row.user_id != user_id:
        return None
    spec = await field_spec(db, user_id, field_key)
    if not plain_link(row.cleaned, spec.key):
        raise NegatedWording(spec.key)
    row.field_key = spec.key
    row.linked_by = "you"
    row.from_form = False  # moved in the app: never a form vote (D9)
    row.updated_at = store.now()
    await db.flush()
    return row


# ── answers typed on a form (spec 084, research D40) ─────────────────────
# The box kind a new question came in → its custom field's type
# (contracts/api.md 1.5). A file box is never saved.
KIND_TYPES = {
    "text": "text",
    "textarea": "long_text",
    "editable": "long_text",
    "date": "date",
    "month": "date",
    "select": "choice",
    "combobox": "choice",
    "radio": "choice",
    "buttons": "choice",
    "checkbox_list": "multi_choice",
    "chips": "multi_choice",
    "checkbox": "yes_no",
}
_FORM_ERRORS = {
    SecretAnswer: "SECRET",
    JunkAnswer: "JUNK",
    BadValue: "BAD_VALUE",
    UnknownField: "UNKNOWN_FIELD",
}


@dataclass(frozen=True)
class FormAnswer:
    wording: str
    kind: str
    value: Any
    options: list[str] | None = None
    field_key: str | None = None
    widget: str | None = None
    # 090 FR-108: the user's "Save for next time?" tap on a work-rights answer.
    confirmed: bool | None = None


@dataclass(frozen=True)
class FormAnswerResult:
    n: int
    field_key: str | None
    created: bool = False
    changed: bool = False
    error: str | None = None
    # 090 FR-108: a sensitive field kept waiting for the user's tap.
    confirm: bool = False


async def _own_field(db, user_id: uuid.UUID, cleaned: str) -> str | None:
    """The field this question already has: the user's own link of the
    wording (a catalog field or a custom one), or a custom field whose label
    cleans the same (083 D19: one field per question, never two). A link
    that reads its field's opposite is no answer's home (``NegatedWording``):
    the question then gets a custom field of its own."""
    from app.profile.clean import clean_question
    from app.profile.matcher import plain_link
    from app.profile.models import ProfileCustomField

    w = await store.wording_for(db, user_id, cleaned)
    # A link the AI made (spec 086 A: an answer-once fill kept without a
    # look) is no answer's home: a changed answer there is the new
    # question's own, never written over the past answer it was matched to.
    if w is not None and w.linked_by != "ai" and plain_link(cleaned, w.field_key):
        return w.field_key
    rows = await db.scalars(
        select(ProfileCustomField)
        .where(ProfileCustomField.user_id == user_id)
        .order_by(ProfileCustomField.created_at)
    )
    for cf in rows:
        if clean_question(cf.label) == cleaned:
            return cf.key
    return None


# 090 FR-108: the work-rights fields a typed answer may settle on (the user's
# own answer, waiting for their tap). Never pay, age, self-ID or health.
# 090 FR-108: work rights. 091 FR-204: who the person is and their age gates
# too. Each is the user's OWN typed or picked answer, kept on its catalog
# field (so every site's wording of the question finds it), unconfirmed until
# their "Save for next time?" tap, never sent to the AI. Not here on purpose:
# a criminal record, a birth date, a consent.
# 090's four: what settles while admin has the 091 switch off (FR-1005).
SETTLE_SENSITIVE_090 = frozenset(
    {"auth.authorized", "auth.sponsorship", "auth.citizen", "auth.citizenship_country"}
)
SETTLE_SENSITIVE = frozenset(
    {
        "auth.authorized",
        "auth.sponsorship",
        "auth.citizen",
        "auth.citizenship_country",
        "auth.status",
        "auth.visa_type",
        "auth.clearance",
        "auth.clearance_eligible",
        "auth.government_employee",
        "selfid.gender",
        "selfid.pronouns",
        "selfid.race",
        "selfid.hispanic",
        "selfid.veteran",
        "selfid.disability",
        "age.over_18",
        "age.over_21",
    }
)


async def settled_field(
    db,
    user_id: uuid.UUID,
    wording: str,
    *,
    kind: str | None,
    options: list[str] | None,
    value: Any,
    site: str | None = None,
    sensitive_ok: bool = False,
    wide: bool = True,
) -> str | None:
    """The catalog field the rules matcher settles on for a question, when
    an answer typed under it can be kept as that field's (085-E: an answer
    kept under the page's own wording never fills another site's wording of
    the same question). Only a plain fill or check (no ``negate``, no AI),
    of a non-sensitive catalog field kept for everywhere, that takes the
    value; anything else is None and the question keeps a field of its own.
    A sensitive field only with ``sensitive_ok`` (090 FR-108: the user's own
    typed work-rights answer, kept waiting for their tap, never for the AI)."""
    from app.profile.interfaces import Question
    from app.profile.matcher import RulesMatcher

    text = (wording or "").strip()
    if not text or is_ssn_value(value, text):  # never a field's answer (092)
        return None
    q = Question(
        id="0",
        text=text,
        options=tuple(str(o) for o in options or ()),
        site=site,
        kind=kind,
        attrs={},
        system=None,
        company=None,
    )
    (m,) = await RulesMatcher().match(db, user_id, [q])
    if m.decision not in {"fill", "check"} or m.transform or not m.field_key:
        return None
    f = catalog.field(m.field_key)
    if f is None or not f.store or f.reuse != "everywhere":
        return None
    # ``wide`` False: admin turned the 091 carry switch off (090's four only).
    may = SETTLE_SENSITIVE if wide else SETTLE_SENSITIVE_090
    if f.sensitive and not (sensitive_ok and f.id in may):
        return None
    try:
        stored, _ = coerce(f.id, f.type, value)
        check_column(f.id, stored)
    except BadValue:
        return None
    # 087 PR 3: a box that asks something else than the field ("hourly
    # rate", "most recent employer") never becomes that field's answer.
    from app.profile import carry_guard

    if carry_guard.check(f.id, text, kind=kind, options=options or (), value=stored):
        return None
    # Only a field with nothing kept yet, or one already saying the same: a
    # different value would replace the user's own without the "Update your
    # profile?" tap (D49), and a forgotten one stays forgotten. ("City of the
    # office you're applying to" reads as the home city.)
    kept = await store.get_answer(db, user_id, f.id)
    if kept is not None and (
        kept.forgotten_at is not None or not _same_stored(kept.value, stored)
    ):
        return None
    return f.id


def _same_stored(a: Any, b: Any) -> bool:
    """Two kept values that say the same (case and spacing aside)."""

    def norm(v: Any) -> str:
        if isinstance(v, dict | list):
            return json.dumps(v, sort_keys=True, default=str).casefold()
        return " ".join(str(v).split()).casefold()

    return norm(a) == norm(b)


async def save_form_answers(
    db,
    user_id: uuid.UUID,
    items: list[FormAnswer],
    *,
    site: str | None,
    saved_job_id: uuid.UUID | None = None,
    company_key: str | None = None,
    source: Source = "form",
    settle: bool = False,
    wide_sensitive: bool = True,
) -> list[FormAnswerResult]:
    """Answers the user typed into boxes on a form, in one batch (D40).

    A named field is saved as ``set_answer`` does it, with the box's wording
    linked. A question no field covers gets a custom field of its own (or
    the one it already has), its wording linked, then the answer. A secret,
    junk or a bad value is refused for that item only; the rest are saved.
    With ``settle`` (the user's matcher is on, 085-E) a question the rules
    matcher settles on a catalog field is kept as that field's answer
    (``settled_field``), so it fills that field's every wording.
    """
    from app.profile import interfaces
    from app.profile.clean import clean_question
    from app.profile.legacy import _company_question, _sensitive_question

    out: list[FormAnswerResult] = []
    for n, item in enumerate(items):
        key = item.field_key
        created = False
        confirm_tap: bool | None = None
        try:
            if item.kind == "file":
                out.append(FormAnswerResult(n, None, error="FILE"))
                continue
            if key is None:
                ctype = KIND_TYPES.get(item.kind, "text")
                cleaned = clean_question(item.wording)
                if not cleaned:
                    raise BadValue("wording", "words")
                # A secret by its words, or (spec 092) a Social Security
                # number by its shape, whatever the box was called.
                if is_secret_question(item.wording) or is_ssn_value(
                    item.value, item.wording
                ):
                    raise SecretAnswer("custom")
                # Checked before a field is made, so a refusal leaves nothing.
                _, text = coerce("custom", ctype, item.value)
                if has_page_break_words(text):
                    raise JunkAnswer("custom")
                key = await _own_field(db, user_id, cleaned)
                if key is None and settle:
                    key = await settled_field(
                        db,
                        user_id,
                        item.wording,
                        kind=item.kind,
                        options=item.options,
                        value=item.value,
                        site=site,
                        sensitive_ok=True,
                        wide=wide_sensitive,
                    )
                    if key is not None and key in SETTLE_SENSITIVE:
                        # 090 FR-108: kept as the user's own work-rights
                        # answer; confirmed only by their tap.
                        confirm_tap = bool(item.confirmed)
                if key is None:
                    # A company's own question is kept for that job when
                    # there is one, else only offered, never filled (083
                    # D13, as the import does it).
                    reuse = None
                    if _company_question(item.wording):
                        has_job = (company_key or "").strip() or await company_of(
                            db, saved_job_id, user_id
                        )
                        reuse = "job" if has_job else "offer"
                    cf = await create_custom_field(
                        db,
                        user_id,
                        item.wording,
                        type=ctype,
                        reuse=reuse,
                        sensitive=_sensitive_question(item.wording),
                        options=list(item.options)
                        if item.options and ctype in {"choice", "multi_choice"}
                        else None,
                        created_from="form",
                    )
                    key, created = cf.key, True
            change = await set_answer(
                db,
                user_id,
                key,
                item.value,
                source=source,
                saved_job_id=saved_job_id,
                company_key=company_key,
                wording=item.wording,
                site=site,
                options=item.options,
                widget=item.widget,
                confirmed=confirm_tap,
            )
        except ProfileError as exc:
            code = next(
                (c for t, c in _FORM_ERRORS.items() if isinstance(exc, t)), exc.code
            )
            out.append(
                FormAnswerResult(
                    n, None if code == "UNKNOWN_FIELD" else key, error=code
                )
            )
            continue
        out.append(
            FormAnswerResult(
                n,
                change.answer.field_key,
                created,
                change.changed,
                confirm=confirm_tap is False,
            )
        )
        # Keys only, never a value (083 FR-007).
        await interfaces.emit(
            db, user_id, "wording_linked", {"field_key": change.answer.field_key}
        )
        if change.changed:
            await interfaces.emit(
                db,
                user_id,
                "answer_saved",
                {"field_key": change.answer.field_key, "source": source},
            )
    return out
