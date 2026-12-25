"""The import: dry run, apply and rollback (spec 083, research D16 and D17).

Per user. ``dry_run`` writes nothing but its run row; ``apply`` moves every
old row into the store and sets ``users.profile_store_since``; ``rollback``
writes the old tables back from the store (``legacy.write_back``) and clears
it. Old rows are never deleted or changed by ``apply`` (only the new
``taught_fields.field_key`` is filled in). Running ``apply`` again gives the
same store: each old row leaves a reference on its answer (``=…`` in
``legacy_keys``), and a row already moved is skipped.

Every old row lands in exactly one place: an answer, an answer's history
(the clash rule, data-model section 9), a custom field, or a counted skip
(a secret or junk). The report says where, and never holds a value.

CLI: ``python -m app.profile.migrate --mode dry_run|apply|rollback [--user UUID]``
"""

import argparse
import asyncio
import logging
import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.ssn_events import number_removed
from app.models.taught_field import TaughtField
from app.models.user import User
from app.profile import catalog, legacy, store, write
from app.profile.clean import clean_question
from app.profile.models import ProfileAnswer, ProfileImportRun
from app.services.resume_reader import has_page_break_words
from app.services.secret_answers import is_secret_answer, is_secret_question
from app.services.ssn_guard import is_ssn_value

log = logging.getLogger(__name__)
MODES = ("dry_run", "apply", "rollback")
COUNT_KEYS = (
    "moved",
    "joined_field",
    "custom",
    "essays",
    "needs_look",
    "skipped_secret",
    "skipped_junk",
    "facts",
    "taught_hints",
    "wordings",
    "already",
)
# Pay (D10): min_pay always wins; desired_salary and any other pay answer
# go to history. Self-ID: the profile's own choice wins over a kept answer.
_LAST = {"application_profiles.min_pay", "application_profiles.sensitive_answers"}
_FIRST = {"application_profiles.desired_salary", "taught_fields"}
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


@dataclass
class Row:
    """One old row, and where it goes."""

    ref: str  # "application_profiles.city", "custom_answers:<key>", …
    tag: str  # the import reference left on the answer
    place: legacy.Placement | None
    value: Any = None
    value_text: str | None = None
    source: str = "import"
    confirmed: bool | None = True
    stamp: datetime = _EPOCH
    legacy_key: str | None = None
    wording: str | None = None
    site: str | None = None
    options: list | None = None
    widget: str | None = None
    saved_job_id: uuid.UUID | None = None
    skip: str | None = None  # secret, junk, hint
    is_fact: bool = False
    taught: TaughtField | None = None
    use_count: int = 0
    last_used_at: datetime | None = None
    action: str = ""
    to_field: str = ""
    extra: dict = field(default_factory=dict)


def _aware(dt: datetime | None) -> datetime:
    if dt is None:
        return _EPOCH
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


# A site's own job search box ("Start your job search here", "Search jobs",
# a bare "Keywords"): page furniture, never an application question, so an
# answer once typed there is never imported (085-E round 2: Hyland's iCIMS
# search box got an old "analyst" kept from another site's search box).
_SITE_SEARCH = re.compile(
    r"\b(start|begin) your (job )?search\b"
    r"|^\W*search (all |our |open )?(jobs|openings|positions|roles|careers|vacancies)\b"
    r"|^\W*(job )?(search|keywords?)\W*$",
    re.IGNORECASE,
)


def site_search(wording: str | None) -> bool:
    """Is this wording a site's own search box, not a question?"""
    return bool(wording) and bool(_SITE_SEARCH.search(str(wording)))


def _empty(value: Any) -> bool:
    return value is None or (isinstance(value, str | list | dict) and not value)


# ── planning: every old row and its place ─────────────────────────────────
async def plan(db, user: User) -> list[Row]:
    uid = user.id
    rows: list[Row] = []
    p = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == uid)
    )
    if p is not None:
        stamp = _aware(p.updated_at)
        for col, f in sorted(catalog.columns().items()):
            if col in legacy.PART_COLUMNS:
                continue
            value = getattr(p, col)
            if _empty(value):
                continue
            if col == "desired_salary":
                value = {"amount": value, "currency": "USD", "period": "year"}
            elif col == "search_radius":
                value = {"value": value, "unit": p.search_radius_unit or "mi"}
            rows.append(
                Row(
                    ref=f"application_profiles.{col}",
                    tag=legacy.ref_tag("col", col, value),
                    place=legacy.Placement(f.id, kind="column"),
                    value=value,
                    stamp=stamp,
                )
            )
        for kind, value in sorted((p.sensitive_answers or {}).items()):
            f = catalog.by_sensitive_kind(kind)
            if f is None or not isinstance(value, dict):
                continue
            rows.append(
                Row(
                    ref="application_profiles.sensitive_answers",
                    tag=legacy.ref_tag("sens", kind, value),
                    place=legacy.Placement(f.id, kind="column"),
                    value=value,
                    stamp=stamp,
                )
            )

    answers = await db.scalars(
        select(CustomAnswer)
        .where(CustomAnswer.user_id == uid)
        .order_by(CustomAnswer.updated_at, CustomAnswer.question_key)
    )
    for a in answers:
        # Spec 092: a Social Security number is never moved, and nothing
        # worked out from it (not even a reference tag) is kept.
        if number_removed(a) or is_ssn_value(a.answer, a.question_text, a.question_key):
            continue
        row = Row(
            ref=f"custom_answers:{a.question_key}",
            tag=legacy.ref_tag("ca", a.question_key, a.answer),
            place=None,
            value=a.answer,
            value_text=a.answer,
            source="claude" if a.source == "claude" else "import",
            confirmed=a.source != "claude",
            stamp=_aware(a.updated_at),
            legacy_key=a.question_key,
            wording=a.question_text,
            site=a.host,
            options=a.options,
            widget=a.widget,
            use_count=a.use_count or 0,
            last_used_at=a.last_used_at,
        )
        if is_secret_answer(a.question_key, a.question_text):
            row.skip = "secret"
        elif (
            not (a.answer or "").strip()
            or has_page_break_words(a.answer)
            or site_search(a.question_text)
        ):
            row.skip = "junk"
        else:
            row.place = await legacy.key_to_field(
                db, uid, a.question_key, a.question_text, options=a.options, host=a.host
            )
            if row.place.flip:
                row.value = row.value_text = legacy.flip_value(a.answer)
        rows.append(row)

    for fact in await db.scalars(
        select(ProfileFact)
        .where(ProfileFact.user_id == uid)
        .order_by(ProfileFact.created_at)
    ):
        if number_removed(fact) or is_ssn_value(fact.answer, fact.question):
            continue  # spec 092
        row = Row(
            ref=f"profile_facts:{fact.id}",
            tag=legacy.ref_tag("fact", str(fact.id), fact.answer),
            place=None,
            value=fact.answer,
            value_text=fact.answer,
            stamp=_aware(fact.updated_at),
            wording=fact.question,
            saved_job_id=fact.saved_job_id,
            is_fact=True,
        )
        if is_secret_question(fact.question):
            row.skip = "secret"
        elif not (fact.answer or "").strip() or has_page_break_words(fact.answer):
            row.skip = "junk"
        else:
            company = await write.company_of(db, fact.saved_job_id, uid)
            row.place = await legacy.key_to_field(
                db, uid, clean_question(fact.question), fact.question, company=company
            )
        rows.append(row)

    for t in await db.scalars(
        select(TaughtField)
        .where(TaughtField.user_id == uid)
        .order_by(TaughtField.created_at)
    ):
        label = str((t.fingerprint or {}).get("label") or "").strip()
        if number_removed(t) or is_ssn_value(t.answer, label):
            continue  # spec 092
        if t.profile_key:
            f = catalog.by_profile_key(t.profile_key)
            rows.append(
                Row(
                    ref=f"taught_fields:{t.id}",
                    tag="",
                    place=None,
                    skip="hint",
                    taught=t,
                    to_field=f.id if f else "",
                )
            )
            continue
        row = Row(
            ref=f"taught_fields:{t.id}",
            tag=legacy.ref_tag("taught", str(t.id), t.answer),
            place=None,
            value=t.answer,
            value_text=t.answer,
            stamp=_EPOCH,
            wording=label or None,
            site=t.site,
            taught=t,
        )
        if is_secret_question(label):
            row.skip = "secret"
        elif (
            not (t.answer or "").strip()
            or has_page_break_words(t.answer or "")
            or site_search(label)
        ):
            row.skip = "junk"
        else:
            row.place = await legacy.key_to_field(
                db,
                uid,
                clean_question(label),
                label or "Taught box",
                host=t.site,
            )
        rows.append(row)
    return rows


def _target(row: Row) -> tuple:
    p = row.place
    if p.field_key is not None:
        return (p.field_key, p.scope, p.company_key)
    return (
        "custom",
        clean_question(p.custom.label),
        p.custom.type,
        p.scope,
        p.company_key,
    )


def _order(row: Row) -> tuple:
    if row.ref in _LAST:
        rank = 2
    elif row.ref in _FIRST or row.ref.startswith("taught_fields:"):
        rank = 0
    else:
        rank = 1
    return (rank, row.stamp, row.ref)


def _norm(v: Any) -> str:
    return (
        " ".join(str(v).split()).casefold()
        if not isinstance(v, dict | list)
        else repr(v)
    )


# An answer that names no choice of its own ("Other", "None of the above"):
# it never replaces a field's concrete value, whichever is newer (085-E, W6:
# an education list answered "Other" though the level was known).
_CATCH_ALL = re.compile(
    r"^(other|others|other \(?please specify\)?|none of the above|not listed"
    r"|something else|n/?a|not applicable)$"
)


def catch_all(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    words = " ".join(value.replace(":", " ").split()).strip(" .").casefold()
    return bool(_CATCH_ALL.match(words))


def _concrete_last(members: list[Row]) -> list[Row]:
    """The rows of one catalog field in order, with any catch-all answer
    moved before the concrete ones, so a concrete value is the one kept and
    the catch-all goes to its history."""
    if not any(not catch_all(r.value) for r in members):
        return members
    return [r for r in members if catch_all(r.value)] + [
        r for r in members if not catch_all(r.value)
    ]


def decide(rows: list[Row]) -> dict[tuple, list[Row]]:
    """Group rows by target and name each row's action (the same for a dry
    run and an apply)."""
    groups: dict[tuple, list[Row]] = {}
    for row in rows:
        if row.skip == "secret":
            row.action = "skipped_secret"
        elif row.skip == "junk":
            row.action = "skipped_junk"
        elif row.skip == "hint":
            row.action = "taught_hint"
        else:
            groups.setdefault(_target(row), []).append(row)
    for target, members in groups.items():
        members.sort(key=_order)
        if target[0] != "custom":
            members[:] = _concrete_last(members)
        for i, row in enumerate(members):
            if row.place.custom is not None:
                row.action = "essay" if row.place.custom.type == "essay" else "custom"
                row.to_field = "custom"
            else:
                row.action = "moved" if i == len(members) - 1 else "joined_field"
                row.to_field = row.place.field_key
    return groups


def _report(rows: list[Row]) -> list[dict]:
    out = []
    for r in rows:
        p = r.place
        out.append(
            {
                "from": r.ref
                if not r.ref.startswith("custom_answers:")
                or not (p and (p.custom and p.custom.sensitive))
                else "custom_answers:(sensitive)",
                "to_field": r.to_field or (p.field_key if p and p.field_key else ""),
                "scope": p.scope if p else None,
                "action": r.action,
                "reason": (p.kind if p else r.skip) or "",
            }
        )
    return out


def _counts(rows: list[Row]) -> dict:
    c = dict.fromkeys(COUNT_KEYS, 0)
    for r in rows:
        if r.action == "essay":
            c["essays"] += 1
        elif r.action == "taught_hint":
            c["taught_hints"] += 1
        elif r.action in c:
            c[r.action] += 1
        if r.is_fact and r.action not in {"skipped_secret", "skipped_junk"}:
            c["facts"] += 1
    return c


# ── apply ─────────────────────────────────────────────────────────────────
async def _all_refs(db, uid: uuid.UUID) -> set[str]:
    refs: set[str] = set()
    for a in await store.user_answers(db, uid, include_forgotten=True):
        refs.update(k for k in a.legacy_keys or [] if k.startswith(legacy.REF))
    return refs


async def _field_for(db, uid, row: Row, made: dict[tuple, str]) -> str:
    """The field key a row goes to, making its custom field once."""
    p = row.place
    if p.field_key is not None:
        return p.field_key
    key = _target(row)
    if key not in made:
        known = await store.wording_for(db, uid, key[1])
        cf = await store.get_custom_field(db, uid, known.field_key) if known else None
        if cf is not None and cf.merged_into is None and cf.type == p.custom.type:
            made[key] = cf.key
            return cf.key
        cf = await write.create_custom_field(
            db,
            uid,
            p.custom.label,
            type=p.custom.type,
            reuse=p.custom.reuse,
            sensitive=p.custom.sensitive,
            options=list(p.custom.options) if p.custom.options else None,
            created_from="import",
        )
        made[key] = cf.key
    return made[key]


async def _keep_in_history(db, answer: ProfileAnswer, row: Row) -> None:
    await store.add_history(
        db,
        answer,
        old_value=row.value,
        old_value_text=row.value_text,
        old_source=row.source,
        changed_by="import",
        reason="import_clash",
    )


async def _place_row(db, uid, row: Row, field_key: str) -> ProfileAnswer | None:
    p = row.place
    try:
        change = await write.set_answer(
            db,
            uid,
            field_key,
            row.value,
            source=row.source,
            company_key=p.company_key if p.scope == "job" else None,
            saved_job_id=row.saved_job_id,
            options=row.options,
            widget=row.widget,
            legacy_key=row.legacy_key,
            source_detail=row.ref[:300],
            confirmed=row.confirmed,
            value_text=row.value_text if isinstance(row.value_text, str) else None,
        )
    except write.SecretAnswer:
        row.action, row.to_field = "skipped_secret", ""
        return None
    except (write.NotSaved, write.NeedsJob, write.UnknownField, write.JunkAnswer):
        row.action, row.to_field = "skipped_junk", ""
        return None
    except write.BadValue:
        # Not this field's kind of value: kept in its history when the field
        # has an answer, else in a custom field of its own (Needs a look).
        existing = await store.get_answer(
            db, uid, field_key, company_key=p.company_key if p.scope == "job" else None
        )
        if existing is not None:
            await _keep_in_history(db, existing, row)
            _add_ref(existing, row.tag)
            return existing
        cf = await write.create_custom_field(
            db,
            uid,
            row.wording or field_key,
            type="text",
            reuse="everywhere",
            sensitive=bool(
                catalog.field(field_key) and catalog.field(field_key).sensitive
            ),
            created_from="import",
        )
        change = await write.set_answer(
            db,
            uid,
            cf.key,
            str(row.value),
            source=row.source,
            legacy_key=row.legacy_key,
            source_detail=row.ref[:300],
            confirmed=row.confirmed,
        )
        change.answer.needs_look = "no_match"
        row.action, row.to_field = "custom", "custom"
    answer = change.answer
    if not change.changed and not _same(answer, row):
        # Claude's answer never replaces the user's: kept in history instead.
        await _keep_in_history(db, answer, row)
    _add_ref(answer, row.tag)
    if row.use_count or row.last_used_at:
        answer.use_count = max(answer.use_count or 0, row.use_count)
        if row.last_used_at and (
            answer.last_used_at is None
            or _aware(row.last_used_at) > _aware(answer.last_used_at)
        ):
            answer.last_used_at = row.last_used_at
    return answer


def _same(answer: ProfileAnswer, row: Row) -> bool:
    """Does an old row hold the value the answer already has (as stored, or
    as a form shows it)?"""
    if answer.value == row.value:
        return True
    return _norm(answer.value_text) == _norm(row.value_text or row.value)


def _add_ref(answer: ProfileAnswer, tag: str) -> None:
    if tag and tag not in (answer.legacy_keys or []):
        answer.legacy_keys = [*(answer.legacy_keys or []), tag]


async def _apply(db, user: User, rows: list[Row], groups) -> dict:
    uid = user.id
    counts = _counts(rows)
    done = await _all_refs(db, uid)
    made: dict[tuple, str] = {}
    words_before = len(await store.user_wordings(db, uid))
    for members in groups.values():
        fresh = [r for r in members if r.tag not in done]
        for r in members:
            if r.tag in done:
                r.action = "already"
        if not fresh:
            continue
        field_key = await _field_for(db, uid, fresh[0], made)
        place = fresh[0].place
        before = await store.get_answer(
            db,
            uid,
            field_key,
            company_key=place.company_key if place.scope == "job" else None,
        )
        # The answer as it was before this run, to judge a re-apply's rows by.
        prior = (
            SimpleNamespace(value=before.value, value_text=before.value_text)
            if before is not None and before.value is not None
            else None
        )
        answer = None
        for row in fresh:
            if row.wording:
                await store.upsert_wording(
                    db,
                    uid,
                    row.wording,
                    field_key,
                    linked_by="import",
                    site=row.site,
                    from_form=bool(row.site),
                )
            answer = await _place_row(db, uid, row, field_key)
            if row.taught is not None:
                row.taught.field_key = answer.field_key if answer else field_key
        if prior is not None:
            # The field had an answer before this run (a re-apply): only a row
            # that brings another value is a clash, judged against the answer
            # as it was, so a write-back's own copy never is and a newer old
            # value that replaced a settled answer still is (083 live test).
            clash = any(not _same(prior, r) for r in fresh)
        else:
            clash = len({_norm(r.value) for r in members}) > 1
        if answer is not None and clash and answer.needs_look is None:
            answer.needs_look = "import_clash"
    for row in rows:
        if row.skip == "hint" and row.taught is not None and row.to_field:
            row.taught.field_key = row.to_field

    # D11: no profile email or name → the account's, unconfirmed.
    await _account_defaults(db, user, groups)
    await _forgotten(db, user)
    await db.flush()
    counts = _counts(rows)
    answers = await store.user_answers(db, uid)
    counts["needs_look"] = sum(1 for a in answers if a.needs_look)
    counts["wordings"] = len(await store.user_wordings(db, uid)) - words_before
    return counts


async def _account_defaults(db, user: User, groups) -> None:
    targeted = {t[0] for t in groups}
    first, _, last = (user.name or "").strip().partition(" ")
    for key, value in (
        ("contact.email", user.email),
        ("contact.first_name", first),
        ("contact.last_name", last.strip()),
    ):
        if not value or key in targeted:
            continue
        current = await store.get_answer(db, user.id, key)
        if current is None or (
            current.source == "account"
            and current.confirmed_at is None
            and (current.value != value)
        ):
            await write.set_answer(
                db, user.id, key, value, source="account", source_detail="users"
            )


async def _forgotten(db, user: User) -> None:
    """``users.forgotten_answers``: the matching answer is forgotten, or a
    forgotten empty answer keeps the promise (D15)."""
    for key in user.forgotten_answers or []:
        place = await legacy.key_to_field(db, user.id, key, "")
        if place.field_key is None or place.scope != "everywhere":
            continue
        a = await store.get_answer(db, user.id, place.field_key)
        if a is None:
            db.add(
                ProfileAnswer(
                    id=uuid.uuid4(),
                    user_id=user.id,
                    field_key=place.field_key,
                    scope="everywhere",
                    value=None,
                    source="import",
                    source_detail="users.forgotten_answers",
                    legacy_keys=[key],
                    forgotten_at=store.now(),
                    created_at=store.now(),
                    updated_at=store.now(),
                )
            )
        elif a.forgotten_at is None and key in (a.legacy_keys or []):
            await store.forget(db, a, changed_by="import")


# ── runs ──────────────────────────────────────────────────────────────────
_RUNNING = asyncio.Lock()


def sessions():
    """Where background runs get their sessions (tests point it elsewhere)."""
    from app.database import AsyncSessionLocal

    return AsyncSessionLocal


async def run_user(
    db, user: User, mode: str, *, run_id: uuid.UUID | None = None
) -> ProfileImportRun:
    """One run for one user. Flushes; the caller commits."""
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    from app.version import api_version

    run = ProfileImportRun(
        id=run_id or uuid.uuid4(),
        user_id=user.id,
        mode=mode,
        catalog_version=catalog.VERSION,
        code_version=api_version()[:40],
        counts={},
        report=[],
        started_at=store.now(),
    )
    uid = user.id
    try:
        if mode == "rollback":
            run.counts = await legacy.write_back(db, user)
        else:
            rows = await plan(db, user)
            groups = decide(rows)
            if mode == "apply":
                run.counts = await _apply(db, user, rows, groups)
                user.profile_store_since = user.profile_store_since or store.now()
            else:
                done = await _all_refs(db, user.id)
                for r in rows:
                    if r.tag and r.tag in done and r.skip is None:
                        r.action = "already"
                run.counts = _counts(rows)
            run.report = _report(rows)
    except Exception as exc:  # noqa: BLE001 — the run row says what failed
        log.exception("profile import %s failed for %s", mode, uid)
        await db.rollback()
        run.error = f"{type(exc).__name__}: {exc}"[:2000]
        run.report = []
    run.finished_at = store.now()
    db.add(run)
    await db.flush()
    return run


async def user_ids(db, user_id: uuid.UUID | None = None) -> list[uuid.UUID]:
    q = select(User.id).where(User.deleted_at.is_(None)).order_by(User.created_at)
    if user_id is not None:
        q = q.where(User.id == user_id)
    return list(await db.scalars(q))


async def run_all(
    mode: str, plan_ids: list[tuple[uuid.UUID, uuid.UUID]] | None = None
) -> list[uuid.UUID]:
    """One run per user, each in its own session and commit. ``plan_ids``:
    (user id, run id) pairs chosen ahead, so the admin route can hand the run
    ids back before the runs finish."""
    maker = sessions()
    if plan_ids is None:
        async with maker() as db:
            plan_ids = [(uid, uuid.uuid4()) for uid in await user_ids(db)]
    done = []
    async with _RUNNING:
        for uid, run_id in plan_ids:
            try:
                async with maker() as db:
                    user = await db.get(User, uid)
                    if user is None:
                        continue
                    run = await run_user(db, user, mode, run_id=run_id)
                    await db.commit()
                    done.append(run.id)
            except Exception:  # noqa: BLE001 — the next user still runs
                log.exception("profile import %s: user %s failed", mode, uid)
    return done


async def apply_pending() -> list[uuid.UUID]:
    """Spec 088: the store is on for everyone, so every account not yet on it
    gets the import's ``apply`` once (old rows are only read, never changed).
    Run at server start; an account already on the store is skipped."""
    maker = sessions()
    async with maker() as db:
        q = select(User.id).where(
            User.deleted_at.is_(None), User.profile_store_since.is_(None)
        )
        ids = list(await db.scalars(q))
    if not ids or busy():
        return []
    return await run_all("apply", [(uid, uuid.uuid4()) for uid in ids])


def busy() -> bool:
    """Is a run for everyone going in this server?"""
    return _RUNNING.locked()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--mode", choices=MODES, required=True)
    parser.add_argument("--user", type=uuid.UUID, default=None)
    args = parser.parse_args()

    async def go() -> list[uuid.UUID]:
        async with sessions()() as db:
            ids = await user_ids(db, args.user)
        return await run_all(args.mode, [(uid, uuid.uuid4()) for uid in ids])

    run_ids = asyncio.run(go())
    print(f"{args.mode}: {len(run_ids)} run(s)")  # noqa: T201
    for rid in run_ids:
        print(rid)  # noqa: T201


if __name__ == "__main__":
    main()
