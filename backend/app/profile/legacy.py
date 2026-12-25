"""Legacy shapes ↔ the store (spec 083, data-model section 9).

Three users of one mapping:

- the import (``migrate.py``): ``key_to_field`` says where an old row lands;
- the old endpoints, kept as adapters (research D8): ``profile_schema``,
  ``custom_answer_rows`` and ``fact_rows`` serve today's shapes from the
  store;
- the rollback (research D17): ``write_back`` rewrites the old tables from
  the store, so changes made after the move are kept.

``ProfileAnswer.legacy_keys`` holds every ``custom_answers.question_key`` an
answer replaced, plus the import's own references, which start with ``=``
(``=col:min_pay:…``, ``=ca:…``, ``=fact:<id>:…``, ``=taught:<id>:…``) and
are never served: a real key never starts with ``=``.
"""

import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import delete, select

from app.models.application_profile import ApplicationProfile
from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.user import User
from app.profile import catalog, read, store
from app.profile.clean import clean_question, legacy_key
from app.services.secret_answers import is_secret_answer
from app.services.ssn_guard import is_ssn_value

# Job Catcher's profile keys that say the opposite of their field.
FLIPS = frozenset(
    {
        "not_authorized_to_work",
        "no_sponsorship_needed",
        "not_citizen",
        "not_based_in_country",
    }
)
# A column that is part of another column's value (wants.radius's unit).
PART_COLUMNS = frozenset({"search_radius_unit"})
REF = "="
MAX_FORGOTTEN = 500


@dataclass(frozen=True)
class CustomSpec:
    label: str
    type: str
    reuse: str
    sensitive: bool = False
    options: tuple[str, ...] | None = None


@dataclass(frozen=True)
class Placement:
    """Where one old row lands: a field (catalog or the user's own custom
    field), or a custom field still to be made (``custom``)."""

    field_key: str | None
    scope: str = "everywhere"
    company_key: str | None = None
    flip: bool = False
    custom: CustomSpec | None = None
    kind: str = "plain"
    question: str = ""


def flip_value(value: Any) -> Any:
    """Yes ↔ No for a ``not_…`` key; anything else stays as it is."""
    if isinstance(value, bool):
        return not value
    text = str(value or "").strip()
    low = text.lower()
    if low in {"yes", "y", "true"}:
        return "No" if text[:1].isupper() or low == "yes" else "no"
    if low in {"no", "n", "false"}:
        return "Yes" if text[:1].isupper() or low == "no" else "yes"
    return value


def _sensitive_question(text: str) -> bool:
    from app.services.apply_learn import _PRIVATE, _SELF_ID

    if _SELF_ID.search(text or "") or _PRIVATE.search(text or ""):
        return True
    # Legal, age and SMS-consent questions too (083 live test, US3.5).
    return read.private_question(text)


def _company_question(text: str) -> bool:
    from app.services.apply_learn import _COMPANY

    return bool(_COMPANY.search(text or ""))


def _custom_type(options: list[str] | None, kind: str) -> str:
    if kind == "essay":
        return "essay"
    opts = {str(o).strip().lower() for o in options or []}
    if opts and opts <= {"yes", "no"}:
        return "yes_no"
    return "choice" if opts else "text"


def _storable(field_key: str) -> bool:
    f = catalog.field(field_key)
    return f is None or (f.store and f.reuse != "never")


async def _exact(db, user_id: uuid.UUID, cleaned: str) -> str | None:
    """The user's own wording, then a shared one, then a catalog example."""
    if not cleaned:
        return None
    for owner in (user_id, None):
        w = await store.wording_for(db, owner, cleaned)
        # An AI link (spec 086 A, a meaning fill kept without a look) is no
        # answer's home: a changed answer there is the new question's own.
        if w is not None and w.linked_by != "ai":
            return w.field_key
    return catalog.example_field(cleaned)


async def key_to_field(
    db,
    user_id: uuid.UUID,
    question_key: str,
    question_text: str = "",
    *,
    options: list[str] | None = None,
    host: str | None = None,
    company: str | None = None,
) -> Placement:
    """Where an old answer's key goes (data-model section 9). Nothing is
    guessed: anything without an exact home becomes a custom field."""
    key = str(question_key or "")
    text = (question_text or "").strip() or key
    if key.startswith("@own:"):
        q = key[5:]
        hit = await _exact(db, user_id, clean_question(question_text or q))
        if hit and _storable(hit):
            return Placement(hit, kind="own", question=text)
        return Placement(
            None,
            custom=CustomSpec(
                text,
                _custom_type(options, ""),
                "everywhere",
                True,
                tuple(options) if options else None,
            ),
            kind="own",
            question=text,
        )
    if key.startswith("@m:"):
        meaning, _, detail = key[3:].partition("#")
        f = catalog.by_meaning(meaning)
        if f is not None and not detail and _storable(f.id):
            return _scoped(
                f.id, kind="meaning", question=text, host=host, company=company
            )
        return _custom_placement(
            text,
            options,
            kind="meaning",
            host=host,
            company=company,
            sensitive=bool(f and f.sensitive),
        )
    if key.startswith("@"):
        f = catalog.by_legacy_key(key)
        flip = False
        if f is None:
            name = key[1:]
            f = catalog.by_profile_key(name)
            flip = name in FLIPS
        if f is None and key.startswith("@sensitive_"):
            f = catalog.by_sensitive_kind(key[len("@sensitive_") :])
        if f is not None and _storable(f.id):
            p = _scoped(f.id, kind="key", question=text, host=host, company=company)
            return Placement(
                p.field_key, p.scope, p.company_key, flip, p.custom, p.kind, p.question
            )
        return _custom_placement(
            text,
            options,
            kind="key",
            host=host,
            company=company,
            sensitive=bool(f and f.sensitive),
        )
    prefix, sep, rest = key.partition("|")
    if sep and prefix == "essay":
        return Placement(
            None, custom=CustomSpec(text, "essay", "offer"), kind="essay", question=text
        )
    if sep:
        host = prefix
        hit = await _exact(db, user_id, clean_question(question_text or rest))
        company_q = _company_question(text)
        if hit and _storable(hit):
            # A catalog field's own reuse rule decides (D13); pay is never
            # per site (D2), whatever the words.
            f = catalog.field(hit)
            if f is not None and f.reuse == "job":
                return Placement(hit, "job", host[:255], kind="site", question=text)
            if f is None and company_q:
                return Placement(hit, "job", host[:255], kind="site", question=text)
            return Placement(hit, kind="site", question=text)
        if company_q:
            return Placement(
                None,
                "job",
                host[:255],
                custom=CustomSpec(text, _custom_type(options, ""), "job"),
                kind="site",
                question=text,
            )
        return _custom_placement(text, options, kind="site", host=None, company=None)
    hit = await _exact(db, user_id, clean_question(question_text or key))
    if hit and _storable(hit):
        return _scoped(hit, kind="plain", question=text, host=host, company=company)
    return _custom_placement(text, options, kind="plain", host=host, company=company)


def _scoped(field_key, *, kind, question, host, company) -> Placement:
    f = catalog.field(field_key)
    if f is not None and f.reuse == "job":
        where = (company or host or "").strip().lower()[:255]
        if where:
            return Placement(field_key, "job", where, kind=kind, question=question)
        # A company question with no company: offered, never filled.
        return Placement(
            None,
            custom=CustomSpec(question, "text", "offer"),
            kind=kind,
            question=question,
        )
    return Placement(field_key, kind=kind, question=question)


def _custom_placement(
    text, options, *, kind, host, company, sensitive=False
) -> Placement:
    ctype = _custom_type(options, kind)
    opts = tuple(options) if options else None
    sensitive = sensitive or _sensitive_question(text)
    if _company_question(text):
        where = (company or host or "").strip().lower()[:255]
        if where:
            return Placement(
                None,
                "job",
                where,
                custom=CustomSpec(text, ctype, "job", sensitive, opts),
                kind=kind,
                question=text,
            )
        return Placement(
            None,
            custom=CustomSpec(text, ctype, "offer", sensitive, opts),
            kind=kind,
            question=text,
        )
    return Placement(
        None,
        custom=CustomSpec(text, ctype, "everywhere", sensitive, opts),
        kind=kind,
        question=text,
    )


# ── adapters: today's shapes from the store ──────────────────────────────
async def profile_schema(db, user):
    """``GET /users/me/application-profile`` from the store."""
    row = await read.profile_row(db, user)
    return read.profile_model(row)  # a bad-shaped column never fails it (085-E)


def _computed_key(a, f, question: str, custom) -> str | None:
    if a.scope == "job":
        return f"{a.company_key}|{legacy_key(question)}"[:255]
    if custom is not None and custom.type == "essay":
        return f"essay|{legacy_key(custom.label)}"[:255]
    if f is not None:
        if f.legacy.column or f.legacy.sensitive_kind:
            # A profile column (or the profile's self-ID choices): not an
            # answer row, as today.
            return None
        if f.legacy.keys:
            return f.legacy.keys[0]
        if f.legacy.profile_keys:
            return "@" + f.legacy.profile_keys[0]
        if f.legacy.meanings:
            return "@m:" + f.legacy.meanings[0]
    return legacy_key(question) or None


def _question_for(key: str, words: list, fallback: str) -> str:
    """The question a key was asked with: the wording whose own key is the
    key's question part, else the newest wording, else the field's label."""
    part = key.split("|", 1)[1] if "|" in key else key
    part = part[5:] if part.startswith("@own:") else part
    for w in words:
        if legacy_key(w.original) == part:
            return w.original
    return words[-1].original if words else fallback


async def custom_answer_rows(db, user_id: uuid.UUID) -> list[dict]:
    """``GET /users/me/custom-answers`` from the store: one row per answer
    and legacy key, in ``CustomAnswerSchema``'s shape."""
    loaded = await read._load(db, user_id)
    words: dict[str, list] = {}
    for w in sorted(
        loaded.wordings, key=lambda w: read._aware(w.updated_at or w.created_at)
    ):
        words.setdefault(w.field_key, []).append(w)
    out: list[dict] = []
    for a in loaded.answers:
        if a.value is None or a.forgotten_at is not None or a.source == "account":
            continue
        f = catalog.field(a.field_key)
        custom = loaded.custom.get(a.field_key)
        label = read.label_of(a.field_key, loaded.custom)
        fw = words.get(a.field_key, [])
        keys = [k for k in a.legacy_keys or [] if not k.startswith(REF)]
        if a.scope == "everywhere":
            # An old one-site key now answers everywhere (D13): it is served
            # by its everywhere key, never as one site's (bundle rule 4).
            keys = [k for k in keys if "|" not in k or k.startswith("essay|")]
        if not keys and _from_facts(a):
            continue  # a fact: served by fact_rows, as today
        if not keys:
            computed = _computed_key(a, f, _question_for("", fw, label), custom)
            keys = [computed] if computed else []
        for k in keys:
            question = _question_for(k, fw, label)
            name = k[1:] if k.startswith("@") else ""
            text = a.value_text or ""
            # A secret by its question, or an SSN by its shape (spec 092).
            if is_secret_answer(k, question, text):
                continue
            if name in FLIPS:
                text = str(flip_value(text))
            if not text.strip():
                continue
            sites = fw[-1].sites_seen if fw else []
            out.append(
                {
                    "question_key": k,
                    "question_text": question[:500],
                    "answer": text,
                    "updated_at": a.updated_at,
                    "use_count": a.use_count or 0,
                    "last_used_at": a.last_used_at,
                    "source": "claude" if a.source == "claude" else None,
                    "options": a.options,
                    "widget": a.widget,
                    "host": (sites[-1] if sites else None),
                    "seen_count": a.seen_count or 1,
                }
            )
    return out


def _from_facts(a) -> bool:
    return any(k.startswith(f"{REF}fact:") for k in a.legacy_keys or []) or (
        a.source_detail or ""
    ).startswith("profile_facts:")


def _ref_ids(a, prefix: str) -> list[str]:
    out = []
    for k in a.legacy_keys or []:
        if k.startswith(prefix):
            out.append(k[len(prefix) :].split(":", 1)[0])
    return out


async def fact_rows(db, user_id: uuid.UUID) -> list[dict]:
    """``GET /profile-facts`` from the store: answers that came from a fact,
    or from the user's own words in Apply with Claude."""
    loaded = await read._load(db, user_id)
    newest = read._newest_wording(loaded.wordings)
    out = []
    for a in loaded.answers:
        if a.value is None or a.forgotten_at is not None:
            continue
        ids = _ref_ids(a, "=fact:")
        from_chat = (a.source_detail or "").startswith("profile_facts:")
        if not ids and not from_chat:
            continue
        question = newest.get(a.field_key) or read.label_of(a.field_key, loaded.custom)
        for fid in dict.fromkeys(ids or [str(a.id)]):
            try:
                fact_id = uuid.UUID(fid)
            except ValueError:
                continue
            out.append(
                {
                    "id": fact_id,
                    "answer_id": a.id,
                    "question": question,
                    "answer": a.value_text or "",
                    "saved_job_id": a.saved_job_id,
                    "created_at": a.created_at,
                }
            )
    return out


async def answer_for_fact(db, user_id: uuid.UUID, fact_or_answer_id: uuid.UUID):
    """An answer by its own id, or by an old fact id it replaced."""
    a = await store.answer_by_id(db, user_id, fact_or_answer_id)
    if a is not None:
        return a
    ref = f"=fact:{fact_or_answer_id}"
    for a in await store.user_answers(db, user_id, include_forgotten=True):
        if any(k == ref or k.startswith(ref + ":") for k in a.legacy_keys or []):
            return a
    return None


# ── write-back (rollback, research D17) ──────────────────────────────────
async def write_back(db, user: User) -> dict:
    """Rewrite the user's old rows from the store and clear the cutover mark.
    Rows the store has no home for are left as they were."""
    counts = {
        "profile_columns": 0,
        "answers": 0,
        "answers_deleted": 0,
        "facts": 0,
        "facts_deleted": 0,
    }
    row = await read.profile_row(db, user)
    owned = set(catalog.columns()) | {"sensitive_answers"} | PART_COLUMNS
    p = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    if p is None and any(getattr(row, c) is not None for c in owned):
        p = ApplicationProfile(user_id=user.id)
        db.add(p)
    if p is not None:
        # Self-ID kinds with no catalog field were never moved: kept.
        kept = {
            k: v
            for k, v in (p.sensitive_answers or {}).items()
            if catalog.by_sensitive_kind(k) is None
        }
        if kept:
            row.sensitive_answers = {**kept, **(row.sensitive_answers or {})}
        for col in sorted(owned):
            new = getattr(row, col)
            if getattr(p, col) != new:
                setattr(p, col, new)
                counts["profile_columns"] += 1

    existing = {
        r.question_key: r
        for r in await db.scalars(
            select(CustomAnswer).where(CustomAnswer.user_id == user.id)
        )
    }
    for item in await custom_answer_rows(db, user.id):
        r = existing.get(item["question_key"])
        if r is None:
            r = CustomAnswer(user_id=user.id, question_key=item["question_key"])
            db.add(r)
            existing[item["question_key"]] = r
        changed = False
        for attr in (
            "question_text",
            "answer",
            "source",
            "options",
            "widget",
            "host",
            "seen_count",
            "use_count",
            "last_used_at",
        ):
            if getattr(r, attr, None) != item[attr]:
                setattr(r, attr, item[attr])
                changed = True
        if changed and item.get("updated_at") is not None:
            r.updated_at = item["updated_at"]
        counts["answers"] += changed

    facts = {
        f.id: f
        for f in await db.scalars(
            select(ProfileFact).where(ProfileFact.user_id == user.id)
        )
    }
    for item in await fact_rows(db, user.id):
        f = facts.get(item["id"])
        if f is None:
            f = ProfileFact(
                id=item["id"],
                user_id=user.id,
                question=item["question"],
                answer=item["answer"],
                saved_job_id=item["saved_job_id"],
            )
            db.add(f)
            counts["facts"] += 1
        elif (f.question, f.answer) != (item["question"], item["answer"]):
            f.question, f.answer = item["question"], item["answer"]
            counts["facts"] += 1

    # What the user forgot after the move: gone from the old tables, and
    # never learned again (spec 029), as the old delete did.
    forgotten = list(user.forgotten_answers or [])
    for a in await store.user_answers(db, user.id, include_forgotten=True):
        if a.forgotten_at is None:
            continue
        keys = [k for k in a.legacy_keys or [] if not k.startswith(REF)]
        if not keys:
            computed = _computed_key(a, catalog.field(a.field_key), "", None)
            keys = [computed] if computed else []
        if keys:
            res = await db.execute(
                delete(CustomAnswer).where(
                    CustomAnswer.user_id == user.id, CustomAnswer.question_key.in_(keys)
                )
            )
            counts["answers_deleted"] += res.rowcount or 0
            forgotten = [k for k in forgotten if k not in keys] + keys
        fact_ids = []
        for fid in _ref_ids(a, "=fact:"):
            try:
                fact_ids.append(uuid.UUID(fid))
            except ValueError:
                continue
        if fact_ids:
            res = await db.execute(
                delete(ProfileFact).where(
                    ProfileFact.user_id == user.id, ProfileFact.id.in_(fact_ids)
                )
            )
            counts["facts_deleted"] += res.rowcount or 0
    if forgotten != list(user.forgotten_answers or []):
        user.forgotten_answers = forgotten[-MAX_FORGOTTEN:]
    user.profile_store_since = None
    await db.flush()
    return counts


def ref_tag(kind: str, ident: str, value: Any) -> str:
    """An import reference: which old row, and a short hash of its value, so
    a second apply skips rows already moved and takes rows changed since."""
    import hashlib

    digest = hashlib.sha256(repr(value).encode()).hexdigest()[:10]
    ident_hash = hashlib.sha256(str(ident).encode()).hexdigest()[:12]
    if kind == "fact":
        return f"{REF}fact:{ident}:{digest}"
    return f"{REF}{kind}:{ident_hash}:{digest}"


# ── writers behind the old endpoints (spec 083 PR 3, readers-writers.md) ─
_EMPTY = (None, "", [], {})


async def _set_or_forget(db, user_id: uuid.UUID, key: str, value: Any, source: str):
    from app.profile import write

    if value in _EMPTY:
        a = await store.get_answer(db, user_id, key)
        if a is not None and a.forgotten_at is None:
            await store.forget(db, a, changed_by="you" if source == "you" else "form")
        return None
    return await write.set_answer(db, user_id, key, value, source=source)


async def save_profile_fields(db, user: User, values: dict, *, source: str) -> None:
    """PUT application-profile and PUT looking-for (W1, W3): each column sent
    goes to its field; a cleared one is forgotten. Pay is one figure (D2)."""
    uid = user.id
    done: set[str] = set()
    if "min_pay" in values:
        await _set_or_forget(db, uid, "pay.expected", values["min_pay"] or None, source)
        done |= {"min_pay", "desired_salary"}
    elif "desired_salary" in values:
        amount = values["desired_salary"]
        pay = (
            {"amount": amount, "currency": "USD", "period": "year"} if amount else None
        )
        await _set_or_forget(db, uid, "pay.expected", pay, source)
        done.add("desired_salary")
    if "search_radius" in values or "search_radius_unit" in values:
        current = await store.get_answer(db, uid, "wants.radius")
        cur = (
            current.value
            if current is not None and isinstance(current.value, dict)
            else {}
        )
        radius = values.get("search_radius", cur.get("value"))
        unit = values.get("search_radius_unit", cur.get("unit")) or "mi"
        value = {"value": radius, "unit": unit} if radius else None
        await _set_or_forget(db, uid, "wants.radius", value, source)
        done |= {"search_radius", "search_radius_unit"}
    if "sensitive_answers" in values:
        chosen = values["sensitive_answers"] or {}
        for f in catalog.FIELDS.values():
            kind = f.legacy.sensitive_kind
            if kind:
                value = chosen.get(kind) if isinstance(chosen.get(kind), dict) else None
                await _set_or_forget(db, uid, f.id, value, source)
        done.add("sensitive_answers")
    for col, value in values.items():
        f = catalog.by_column(col)
        if col in done or f is None:
            continue
        await _set_or_forget(db, uid, f.id, value, source)


async def fill_from_resume(db, user: User, extracted: dict) -> list[str]:
    """W2: only empty fields, from the résumé (unconfirmed, D14)."""
    from app.profile import write

    filled = []
    for col, value in extracted.items():
        f = catalog.by_column(col)
        if f is None or value in _EMPTY:
            continue
        current = await store.get_answer(db, user.id, f.id)
        if current is not None and current.value is not None:
            continue
        try:
            await write.set_answer(
                db, user.id, f.id, value, source="resume", source_detail="resume"
            )
        except write.ProfileError:
            continue
        filled.append(col)
    return filled


async def _place_answer(
    db,
    user_id,
    place: Placement,
    value: Any,
    *,
    source: str,
    legacy_key_: str | None,
    wording: str | None,
    site: str | None = None,
    options=None,
    widget=None,
    saved_job_id=None,
):
    """Save one old-style answer where its key lands, making its custom field
    when it has none; a value its field can't take goes to a custom field."""
    from app.profile import write

    # Spec 092: a Social Security number is never kept, and no field is made
    # for it (checked before anything is written).
    if is_ssn_value(value, wording, legacy_key_, place.question):
        return None
    field_key = place.field_key
    if field_key is None:
        c = place.custom
        cf = await write.create_custom_field(
            db,
            user_id,
            c.label,
            type=c.type,
            reuse=c.reuse,
            sensitive=c.sensitive,
            options=list(c.options) if c.options else None,
            created_from="claude" if source == "claude" else "form",
        )
        field_key = cf.key
    if place.flip:
        value = flip_value(value)
    text = value if isinstance(value, str) else None
    try:
        return await write.set_answer(
            db,
            user_id,
            field_key,
            value,
            source=source,
            company_key=place.company_key if place.scope == "job" else None,
            saved_job_id=saved_job_id,
            wording=wording,
            site=site,
            options=options,
            widget=widget,
            legacy_key=legacy_key_,
            value_text=text,
        )
    except write.BadValue:
        cf = await write.create_custom_field(
            db,
            user_id,
            wording or field_key,
            type="text",
            reuse="everywhere",
            created_from="form",
        )
        try:
            return await write.set_answer(
                db,
                user_id,
                cf.key,
                str(value),
                source=source,
                wording=wording,
                site=site,
                legacy_key=legacy_key_,
            )
        except write.ProfileError:
            return None
    except write.ProfileError:
        # A secret, page-break junk, or a field that is never saved: left
        # out quietly, as the old endpoints did (spec 055).
        return None


async def save_custom_answers(
    db, user: User, items, *, source: str, settle: bool = False
) -> None:
    """PUT custom-answers (W4). ``confirmed`` items only count as seen. With
    ``settle`` (the user's matcher is on, 085-E) a question with no home of
    its own that the rules matcher settles on a catalog field is kept as that
    field's answer (``write.settled_field``), not under the page's wording,
    so it fills every site's wording of it."""
    from app.profile import write

    uid = user.id
    known = await keyed_answers(db, uid)
    for item in items:
        a = known.get(item.question_key)
        if item.confirmed:
            if a is not None:
                a.seen_count = (a.seen_count or 1) + 1
            continue
        if a is not None:
            place = Placement(
                a.field_key,
                a.scope,
                a.company_key,
                flip=item.question_key[1:] in FLIPS,
                kind="known",
                question=item.question_text,
            )
        else:
            place = await key_to_field(
                db,
                uid,
                item.question_key,
                item.question_text,
                options=item.options,
                host=item.host,
            )
            if (
                settle
                and place.field_key is None
                and place.custom is not None
                and place.custom.type != "essay"
                and not place.custom.sensitive
                and place.scope == "everywhere"
                and place.kind in {"plain", "site"}
            ):
                settled = await write.settled_field(
                    db,
                    uid,
                    item.question_text,
                    kind=getattr(item, "widget", None),
                    options=item.options,
                    value=item.answer,
                    site=item.host,
                )
                if settled is not None:
                    place = Placement(settled, kind="matcher", question=place.question)
        await _place_answer(
            db,
            uid,
            place,
            item.answer,
            source=source,
            legacy_key_=item.question_key,
            wording=item.question_text,
            site=item.host,
            options=item.options,
            widget=item.widget,
        )
    await db.flush()


async def keyed_answers(db, user_id: uuid.UUID) -> dict:
    """Every key Job Catcher may know an answer by (its legacy keys and the
    bundle's keys) → the answer."""
    loaded = await read._load(db, user_id)
    # Forgotten answers too: their keys must stay known (D15).
    loaded.answers = await store.user_answers(db, user_id, include_forgotten=True)
    words: dict[str, list] = {}
    for w in loaded.wordings:
        words.setdefault(w.field_key, []).append(w)
    out = {}
    for a in loaded.answers:
        for k in a.legacy_keys or []:
            if not k.startswith(REF):
                out.setdefault(k, a)
        for entry in read._entries(a, loaded, words.get(a.field_key, [])):
            out.setdefault(entry["question_key"], a)
    return out


async def mark_custom_used(db, user_id: uuid.UUID, keys) -> None:
    """POST custom-answers/used (W5)."""
    by_key = await keyed_answers(db, user_id)
    hit = {by_key[k].id: by_key[k] for k in keys if k in by_key}
    await store.mark_used(db, list(hit.values()))


async def forget_custom_answer(db, user_id: uuid.UUID, question_key: str) -> bool:
    """DELETE custom-answers/{key} (W6) and ``apply_learn.forget`` (W8): the
    answer is forgotten (D15), so Claude never learns it again."""
    a = (await keyed_answers(db, user_id)).get(question_key)
    if a is None:
        return False
    f = catalog.field(a.field_key)
    if f is not None and (f.legacy.column or f.legacy.sensitive_kind):
        # The profile's own answer: only this learned key goes, as the old
        # delete never touched the profile column.
        a.legacy_keys = [k for k in a.legacy_keys or [] if k != question_key]
        await db.flush()
        return True
    if question_key not in (a.legacy_keys or []):
        a.legacy_keys = [*(a.legacy_keys or []), question_key]
    await store.forget(db, a, changed_by="you")
    return True


async def learn_from_claude(db, user_id: uuid.UUID, pairs) -> int:
    """``apply_learn.learn`` (W7): Claude's answers, never over the user's
    and never a forgotten one (``set_answer`` rule 2)."""
    from app.services.apply_learn import normalize

    n = 0
    known = await keyed_answers(db, user_id)
    for question, answer in pairs:
        key = normalize(question)[:200]
        if key in known:
            continue  # answered, or forgotten (D15): never over it
        place = await key_to_field(db, user_id, key, question)
        if place.field_key is not None:
            current = await store.get_answer(
                db,
                user_id,
                place.field_key,
                company_key=place.company_key if place.scope == "job" else None,
            )
            if current is not None:
                continue  # answered or forgotten: never over it
        change = await _place_answer(
            db,
            user_id,
            place,
            answer,
            source="claude",
            legacy_key_=key,
            wording=question,
        )
        n += bool(change and change.changed)
    return n


# Facts (W9 to W12): a thing told to Claude is an answer with a fact ref.
async def remember_fact(
    db,
    user_id: uuid.UUID,
    question: str,
    answer: str,
    *,
    saved_job_id: uuid.UUID | None = None,
):
    from app.profile import write

    company = await write.company_of(db, saved_job_id, user_id)
    place = await key_to_field(
        db, user_id, clean_question(question), question, company=company
    )
    change = await _place_answer(
        db,
        user_id,
        place,
        answer,
        source="you",
        legacy_key_=None,
        wording=question,
        saved_job_id=saved_job_id,
    )
    if change is None:
        return None  # refused (a secret, junk): never kept
    a = change.answer
    tag = ref_tag("fact", str(a.id), "")
    if not any(k.startswith(f"{REF}fact:{a.id}") for k in a.legacy_keys or []):
        a.legacy_keys = [*(a.legacy_keys or []), tag]
    a.source_detail = f"profile_facts:{a.id}"
    await db.flush()
    return a


async def edit_fact(db, user_id: uuid.UUID, fact_id: uuid.UUID, answer: str):
    from app.profile import write

    a = await answer_for_fact(db, user_id, fact_id)
    if a is None:
        return None
    try:
        await write.set_answer(
            db,
            user_id,
            a.field_key,
            answer,
            source="you",
            company_key=a.company_key if a.scope == "job" else None,
            value_text=answer,
        )
    except write.SecretAnswer:
        # Spec 092: a Social Security number is never kept; the fact stays
        # as it was, quietly.
        return a
    return a


async def take_back_fact(db, user_id: uuid.UUID, fact_id: uuid.UUID) -> bool:
    """A fact deleted, or a chat answer taken back: the answer is forgotten
    when the fact was all it held, else only the fact's ref goes."""
    a = await answer_for_fact(db, user_id, fact_id)
    if a is None:
        return False
    mine = [
        k
        for k in a.legacy_keys or []
        if k.startswith(f"{REF}fact:{fact_id}") or k.startswith(f"{REF}fact:{a.id}")
    ]
    rest = [k for k in a.legacy_keys or [] if k not in mine]
    if not rest and catalog.field(a.field_key) is None:
        # A question of the user's own that only this fact answered.
        await store.forget(db, a, changed_by="you")
    else:
        a.legacy_keys = rest
        if (a.source_detail or "").startswith("profile_facts:"):
            a.source_detail = None  # no longer a thing told to Claude
        await db.flush()
    return True


async def fact_question(db, user_id: uuid.UUID, fact_id: uuid.UUID) -> dict | None:
    for row in await fact_rows(db, user_id):
        if row["id"] == fact_id or row["answer_id"] == fact_id:
            return row
    return None


async def export_block(db, user_id: uuid.UUID) -> dict:
    """The data export's ``profile`` block (FR-011): answers, history,
    wordings and custom fields. The user's own data, all of it."""
    from app.profile.models import ProfileAnswerHistory, ProfileCustomField

    def at(dt):
        return dt.isoformat() if dt else None

    answers = await store.user_answers(db, user_id, include_forgotten=True)
    history = await db.scalars(
        select(ProfileAnswerHistory)
        .where(ProfileAnswerHistory.user_id == user_id)
        .order_by(ProfileAnswerHistory.created_at)
    )
    custom = await db.scalars(
        select(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
    )
    return {
        "catalog_version": catalog.VERSION,
        "answers": [
            {
                "id": str(a.id),
                "field_key": a.field_key,
                "scope": a.scope,
                "company_key": a.company_key,
                "value": a.value,
                "value_text": a.value_text,
                "source": a.source,
                "confirmed_at": at(a.confirmed_at),
                "needs_look": a.needs_look,
                "use_count": a.use_count,
                "last_used_at": at(a.last_used_at),
                "forgotten_at": at(a.forgotten_at),
                "updated_at": at(a.updated_at),
            }
            for a in answers
        ],
        "history": [
            {
                "answer_id": str(h.answer_id),
                "old_value": h.old_value,
                "new_value": h.new_value,
                "changed_by": h.changed_by,
                "reason": h.reason,
                "created_at": at(h.created_at),
            }
            for h in history
        ],
        "wordings": [
            {
                "text": w.original,
                "field_key": w.field_key,
                "linked_by": w.linked_by,
                "sites_seen": w.sites_seen,
                "times_seen": w.times_seen,
            }
            for w in await store.user_wordings(db, user_id)
        ],
        "custom_fields": [
            {
                "key": c.key,
                "label": c.label,
                "type": c.type,
                "reuse": c.reuse,
                "merged_into": c.merged_into,
            }
            for c in custom
        ],
    }


async def taught_saved(db, user: User, row, *, source: str) -> None:
    """A taught box saved (W13): it stays a site hint, and now says which
    field it fills; a typed answer is also saved to that field."""
    if row.profile_key:
        f = catalog.by_profile_key(row.profile_key)
        row.field_key = f.id if f else None
        return
    if not (row.answer or "").strip():
        return
    label = str((row.fingerprint or {}).get("label") or "").strip()
    if is_ssn_value(row.answer, label):
        return  # never kept, not even in a field's history (spec 092)
    if not clean_question(label):
        return  # no question to answer: a site hint only
    place = await key_to_field(db, user.id, clean_question(label), label, host=row.site)
    if place.field_key is not None:
        current = await store.get_answer(
            db,
            user.id,
            place.field_key,
            company_key=place.company_key if place.scope == "job" else None,
        )
        if current is not None and current.value is not None:
            # As the import does: the field's answer stays; this one is kept
            # in its history when it differs.
            if (current.value_text or "") != row.answer.strip():
                await store.add_history(
                    db,
                    current,
                    old_value=row.answer.strip(),
                    old_value_text=row.answer.strip(),
                    old_source=source,
                    changed_by=source if source in ("you", "form") else "system",
                    reason="form_change",
                )
            row.field_key = current.field_key
            return
    change = await _place_answer(
        db,
        user.id,
        place,
        row.answer,
        source=source,
        legacy_key_=None,
        wording=label or None,
        site=row.site,
    )
    row.field_key = change.answer.field_key if change else None
