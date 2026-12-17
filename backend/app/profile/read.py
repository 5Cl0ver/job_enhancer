"""The profile's read API (spec 083, contracts 1.1).

Every reader gets the same answers from here. ``profile_row`` rebuilds an
``ApplicationProfile``-shaped view from the store, so today's pure helpers
(``effective_settings.resolve``, ``person_names.goes_by``…) give the same
results from either source. Derived fields (research D20) are worked out at
read time and never stored.

Sensitive fields and forgotten answers never reach AI or Claude text:
``ai_safe_answers`` and ``personal_details`` are the only lists AI code may
use (FR-010).
"""

import logging
import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any

from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.resume import Resume
from app.profile import catalog, store
from app.profile.models import ProfileAnswer, ProfileCustomField, ProfileWording
from app.services.bots.config import yearly
from app.services.secret_answers import is_secret_answer, is_secret_question

_COLUMNS = tuple(ApplicationProfile.__table__.columns.keys())
_PERIOD_WORD = {
    "year": "Yearly",
    "hour": "Hourly",
    "month": "Monthly",
    "week": "Weekly",
    "day": "Daily",
}


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


# Personal and legal questions that never reach an AI, even when they sit in
# a custom field (083 live test, US3.5): the patterns of the app's own
# never-draft rule (boost_rules), each checked on its own, plus SMS consent.
_SMS = re.compile(r"\bsms\b|whatsapp|text messag", re.I)
# A short answer is checked too ("Identify your current status" -> "U.S.
# Citizen"), for legal and self-ID words only: a longer one is prose.
SHORT_ANSWER = 40


def private_question(*texts: str | None) -> bool:
    """Does any of these questions (or labels) ask something personal or legal?"""
    from app.services.boost_rules import _AGE, _LEGAL, _PRIVATE, _SELF_ID
    from app.services.secret_answers import is_secret_question as secret

    patterns = (_PRIVATE, _SELF_ID, _LEGAL, _AGE, _SMS)
    return any(t and (secret(t) or any(p.search(t) for p in patterns)) for t in texts)


def private_answer(text: str | None) -> bool:
    """Does a short answer itself say something legal or self-identifying?"""
    from app.services.boost_rules import _LEGAL, _SELF_ID

    t = " ".join(str(text or "").split())
    if not t or len(t) > SHORT_ANSWER:
        return False
    return bool(_LEGAL.search(t) or _SELF_ID.search(t))


# ── views ─────────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Answer:
    id: uuid.UUID | None
    field_key: str
    label: str
    value: Any
    value_text: str | None
    source: str
    confirmed: bool
    sensitive: bool
    scope: str = "everywhere"
    company_key: str | None = None
    saved_job_id: uuid.UUID | None = None
    needs_look: str | None = None
    last_used_at: datetime | None = None
    use_count: int = 0
    legacy_keys: tuple[str, ...] = ()
    options: tuple | None = None
    updated_at: datetime | None = None
    question: str | None = None  # the newest wording the user linked, if any


@dataclass(frozen=True)
class WordingView:
    id: uuid.UUID
    text: str
    sites_seen: tuple[str, ...]
    linked_by: str


@dataclass(frozen=True)
class FieldView:
    key: str
    label: str
    type: str
    sensitive: bool
    reuse: str
    answer: Answer | None
    job_answers: tuple[Answer, ...] = ()
    also_answers: tuple[WordingView, ...] = ()
    needs_look: str | None = None


@dataclass(frozen=True)
class SectionView:
    id: str
    label: str
    fields: tuple[FieldView, ...]


@dataclass(frozen=True)
class ProfileView:
    catalog_version: int
    sections: tuple[SectionView, ...]
    needs_look_count: int


@dataclass(frozen=True)
class Experience:
    resume: Resume | None
    history: dict | None
    years: int | None
    skills: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class TailoringContext:
    goes_by: str
    for_file: str
    first_name: str | None
    last_name: str | None
    email: str | None
    phone: str | None
    location: str | None
    contact_line: str
    links: dict[str, str]
    resume: Resume | None
    skills: list[str]
    answers: list[Answer]


# ── loading ───────────────────────────────────────────────────────────────
@dataclass
class _Loaded:
    answers: list[ProfileAnswer]
    custom: dict[str, ProfileCustomField]
    wordings: list[ProfileWording]

    def everywhere(self) -> dict[str, ProfileAnswer]:
        return {
            a.field_key: a
            for a in self.answers
            if a.scope == "everywhere" and a.forgotten_at is None
        }


async def _load(db, user_id: uuid.UUID, *, wordings: bool = True) -> _Loaded:
    answers = await store.user_answers(db, user_id)
    custom = {
        c.key: c
        for c in (
            await db.execute(
                select(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
            )
        ).scalars()
    }
    words = await store.user_wordings(db, user_id) if wordings else []
    return _Loaded(answers, custom, words)


def label_of(key: str, custom: dict[str, ProfileCustomField]) -> str:
    f = catalog.field(key)
    if f is not None:
        return f.label
    cf = custom.get(key)
    return cf.label if cf is not None else key


def is_sensitive(key: str, custom: dict[str, ProfileCustomField]) -> bool:
    f = catalog.field(key)
    if f is not None:
        return f.sensitive
    cf = custom.get(key)
    return bool(cf and cf.sensitive)


def _newest_wording(words: list[ProfileWording]) -> dict[str, str]:
    out: dict[str, str] = {}
    for w in sorted(words, key=lambda w: _aware(w.updated_at or w.created_at)):
        out[w.field_key] = w.original
    return out


def _view(a: ProfileAnswer, loaded: _Loaded, question: str | None = None) -> Answer:
    return Answer(
        id=a.id,
        field_key=a.field_key,
        label=label_of(a.field_key, loaded.custom),
        value=a.value,
        value_text=a.value_text,
        source=a.source,
        confirmed=a.confirmed_at is not None,
        sensitive=is_sensitive(a.field_key, loaded.custom),
        scope=a.scope,
        company_key=a.company_key,
        saved_job_id=a.saved_job_id,
        needs_look=a.needs_look,
        last_used_at=a.last_used_at,
        use_count=a.use_count or 0,
        legacy_keys=tuple(a.legacy_keys or ()),
        options=tuple(a.options) if a.options else None,
        updated_at=a.updated_at,
        question=question,
    )


# ── derived fields (D20) ──────────────────────────────────────────────────
def _yes_no(v: Any) -> str | None:
    return "Yes" if v is True else "No" if v is False else None


def _derived_value(
    rule: str,
    by_key: dict[str, ProfileAnswer],
    exp: Experience | None,
    today: date | None = None,
):
    """``today``: the day to work dates out on (the bundle's, see
    ``bundle_day``); the server's own date when not given."""
    v = lambda k: by_key[k].value if k in by_key else None  # noqa: E731
    if rule == "full_name":
        return (
            " ".join(x for x in (v("contact.first_name"), v("contact.last_name")) if x)
            or None
        )
    if rule == "location":
        return (
            ", ".join(x for x in (v("address.city"), v("address.state")) if x) or None
        )
    if rule == "citizen_or_resident":
        return True if v("auth.citizen") is True else None
    if rule == "work_unrestricted":
        auth, sponsor = v("auth.authorized"), v("auth.sponsorship")
        if auth is False or sponsor is True:
            return False
        return True if auth is True and sponsor is False else None
    if rule == "salary_period":
        pay = v("pay.expected")
        return _PERIOD_WORD.get((pay or {}).get("period", "")) if pay else None
    if rule == "today":
        return (today or date.today()).isoformat()
    if rule == "skills":
        return list(exp.skills) if exp and exp.skills else None
    if rule == "age_from_birth_date":
        born = v("age.birth_date")
        try:
            b = date.fromisoformat(str(born))
        except ValueError:
            return None
        t = today or date.today()
        return t.year - b.year - ((t.month, t.day) < (b.month, b.day))
    return None


# The answers each derived field is worked out from (for its confirmation).
_DERIVED_FROM = {
    "full_name": ("contact.first_name", "contact.last_name"),
    "location": ("address.city", "address.state"),
    "citizen_or_resident": ("auth.citizen",),
    "work_unrestricted": ("auth.authorized", "auth.sponsorship"),
    "salary_period": ("pay.expected",),
    "age_from_birth_date": ("age.birth_date",),
}


def _derived_answer(
    key: str, by_key, exp, custom, today: date | None = None
) -> Answer | None:
    f = catalog.field(key)
    if f is None or f.store or not f.derive:
        return None
    value = _derived_value(f.derive, by_key, exp, today)
    if value is None:
        return None
    text = (
        ", ".join(value)
        if isinstance(value, list)
        else _yes_no(value)
        if isinstance(value, bool)
        else str(value)
    )
    return Answer(
        id=None,
        field_key=key,
        label=f.label,
        value=value,
        value_text=text,
        source="derived",
        # Only as confirmed as what it is worked out from (D14).
        confirmed=all(
            by_key[k].confirmed_at is not None
            for k in _DERIVED_FROM.get(f.derive, ())
            if k in by_key
        ),
        sensitive=f.sensitive,
    )


# ── the read API ──────────────────────────────────────────────────────────
async def answer_for(
    db,
    user_id: uuid.UUID,
    field_key: str,
    *,
    saved_job_id: uuid.UUID | None = None,
    company_key: str | None = None,
) -> Answer | None:
    """Job scope first when given, then everywhere. Forgotten → None."""
    if company_key is None and saved_job_id is not None:
        from app.profile.write import company_of

        company_key = await company_of(db, saved_job_id, user_id)
    got = await values(db, user_id, [field_key], company_key=company_key)
    return got.get(field_key)


async def values(
    db,
    user_id: uuid.UUID,
    keys: Iterable[str],
    *,
    company_key: str | None = None,
    saved_job_id: uuid.UUID | None = None,
) -> dict[str, Answer]:
    """``saved_job_id`` (084): a job answer linked to that saved job counts
    too, and wins over one found by ``company_key``."""
    keys = list(keys)
    loaded = await _load(db, user_id, wordings=False)
    by_key = loaded.everywhere()
    job = {
        a.field_key: a
        for a in loaded.answers
        if a.scope == "job"
        and company_key
        and a.company_key == company_key
        and a.forgotten_at is None  # a forgotten one never hides the live one
    }
    if saved_job_id is not None:
        job |= {
            a.field_key: a
            for a in loaded.answers
            if a.scope == "job"
            and a.saved_job_id == saved_job_id
            and a.forgotten_at is None
        }
    need_exp = any(
        (catalog.field(k) is not None and catalog.field(k).derive == "skills")
        for k in keys
    )
    exp = await experience(db, user_id) if need_exp else None
    out: dict[str, Answer] = {}
    for k in keys:
        a = job.get(k) or by_key.get(k)
        if a is not None and a.value is not None:
            out[k] = _view(a, loaded)
            continue
        d = _derived_answer(k, by_key, exp, loaded.custom)
        if d is not None:
            out[k] = d
    return out


def own_answer(a: ProfileAnswer) -> bool:
    """Spec 086 A (R6): an answer that is the user's own word — a value they
    typed, picked or confirmed — and nothing worked out or waiting: not
    derived, not forgotten, not waiting for a look, not an unconfirmed guess
    (Claude's, the résumé's, the account's or an import's)."""
    return (
        a.value is not None
        and a.forgotten_at is None
        and a.needs_look is None
        and a.confirmed_at is not None
        and a.source != "derived"
    )


async def own_values(
    db,
    user_id: uuid.UUID,
    keys: Iterable[str],
    *,
    company_key: str | None = None,
    saved_job_id: uuid.UUID | None = None,
) -> dict[str, Answer]:
    """Spec 086 A: like ``values`` but only the user's own answers
    (``own_answer``): nothing derived (no skills from the résumé, no age
    from a birth date) and no other job's answer. A job answer counts only
    for its own job (``saved_job_id``) or company (``company_key``)."""
    keys = list(dict.fromkeys(keys))
    loaded = await _load(db, user_id, wordings=False)
    out: dict[str, Answer] = {}
    company = (company_key or "").strip().lower() or None
    for k in keys:
        rows = [a for a in loaded.answers if a.field_key == k and own_answer(a)]
        job = [
            a
            for a in rows
            if a.scope == "job"
            and (
                (saved_job_id is not None and a.saved_job_id == saved_job_id)
                or (company is not None and a.company_key == company)
            )
        ]
        job.sort(key=lambda a: a.saved_job_id != saved_job_id)  # its own job first
        everywhere = [a for a in rows if a.scope == "everywhere"]
        pick = (job or everywhere or [None])[0]
        if pick is not None:
            out[k] = _view(pick, loaded)
    return out


async def get_profile(db, user, *, include_sensitive: bool) -> ProfileView:
    loaded = await _load(db, user.id)
    words_by_field: dict[str, list[ProfileWording]] = {}
    for w in loaded.wordings:
        words_by_field.setdefault(w.field_key, []).append(w)
    by_key = loaded.everywhere()
    jobs: dict[str, list[ProfileAnswer]] = {}
    for a in loaded.answers:
        if a.scope == "job" and a.forgotten_at is None:
            jobs.setdefault(a.field_key, []).append(a)
    exp = await experience(db, user.id)

    def field_view(key, label, ftype, sensitive, reuse) -> FieldView:
        show = include_sensitive or not sensitive
        a = by_key.get(key)
        answer = _view(a, loaded) if a is not None and show else None
        if answer is None and show:
            answer = _derived_answer(key, by_key, exp, loaded.custom)
        words = tuple(
            WordingView(w.id, w.original, tuple(w.sites_seen or ()), w.linked_by)
            for w in words_by_field.get(key, [])
        )
        job_answers = tuple(_view(j, loaded) for j in jobs.get(key, [])) if show else ()
        return FieldView(
            key,
            label,
            ftype,
            sensitive,
            reuse,
            answer,
            job_answers,
            words,
            a.needs_look if a is not None and show else None,
        )

    sections = []
    for s in catalog.SECTIONS:
        if s.id in catalog.OWN_SECTIONS:
            want_essay = s.id == "essays"
            fields = tuple(
                field_view(cf.key, cf.label, cf.type, cf.sensitive, cf.reuse)
                for cf in loaded.custom.values()
                if cf.merged_into is None and (cf.type == "essay") == want_essay
            )
        else:
            fields = tuple(
                field_view(f.id, f.label, f.type, f.sensitive, f.reuse)
                for f in catalog.CATALOG.fields
                if f.section == s.id
            )
        sections.append(SectionView(s.id, s.label, fields))
    needs = sum(
        1
        for a in loaded.answers
        if a.needs_look
        and a.forgotten_at is None
        and (include_sensitive or not is_sensitive(a.field_key, loaded.custom))
    )
    return ProfileView(catalog.VERSION, tuple(sections), needs)


async def experience(db, user_id: uuid.UUID) -> Experience:
    """The master résumé (else the usual one), its history, years and skills
    (research D12)."""
    from app.services.effective_settings import years_from_history
    from app.services.master_profile import master_resume

    resume = await master_resume(db, user_id)
    history = resume.parsed_history if resume is not None else None
    skills = [str(s) for s in (history or {}).get("skills") or [] if s]
    years = years_from_history(history) if history else None
    return Experience(resume, history, years, skills)


def _safe(a: ProfileAnswer, loaded: _Loaded, question: str | None) -> bool:
    if a.value is None or a.forgotten_at is not None:
        return False
    if is_sensitive(a.field_key, loaded.custom):
        return False
    label = label_of(a.field_key, loaded.custom)
    if is_secret_question(label) or is_secret_question(question):
        return False
    # The catalog decides for its own fields (D7: a driver's license is not
    # sensitive); a custom field is judged by its question and answer.
    if catalog.field(a.field_key) is None and (
        private_question(label, question) or private_answer(a.value_text)
    ):
        return False
    return not any(is_secret_answer(k, None) for k in a.legacy_keys or [])


async def ai_safe_answers(db, user_id: uuid.UUID) -> list[Answer]:
    """Non-sensitive, non-forgotten, non-secret answers: the only list an AI
    or Claude may be shown."""
    loaded = await _load(db, user_id)
    newest = _newest_wording(loaded.wordings)
    return [
        _view(a, loaded, newest.get(a.field_key))
        for a in loaded.answers
        if _safe(a, loaded, newest.get(a.field_key))
    ]


def _text(by_key: dict[str, ProfileAnswer], key: str) -> str:
    a = by_key.get(key)
    return str(a.value).strip() if a is not None and isinstance(a.value, str) else ""


async def personal_details(db, user) -> tuple[list[str], list[str]]:
    """(names, other private strings) to strip before any AI call: the same
    shape as ``ai_boost._personal``, from the store."""
    by_key = (await _load(db, user.id, wordings=False)).everywhere()
    names = [user.name or ""] + [
        _text(by_key, k)
        for k in (
            "contact.first_name",
            "contact.middle_name",
            "contact.last_name",
            "contact.preferred_name",
            "contact.preferred_last_name",
        )
    ]
    private = [user.email or ""] + [
        _text(by_key, k)
        for k in (
            "contact.email",
            "contact.phone",
            "contact.work_phone",
            "address.line1",
            "address.line2",
            "address.line3",
            "links.linkedin",
            "links.github",
            "links.portfolio",
            "links.other",
        )
    ]
    dedupe = lambda xs: list(dict.fromkeys(x for x in xs if x.strip()))  # noqa: E731
    return dedupe(names), dedupe(private)


def row_from(
    user_id: uuid.UUID, by_key: dict[str, ProfileAnswer], *, with_account: bool = False
) -> SimpleNamespace:
    """An ``ApplicationProfile``-shaped view of the store. Values that came
    from the account (D11) are left out unless ``with_account``: today's
    columns were empty for them."""
    row = {c: None for c in _COLUMNS}
    row["user_id"] = user_id
    stamps = [_aware(a.updated_at) for a in by_key.values() if a.updated_at]
    row["updated_at"] = max(stamps) if stamps else None
    sensitive: dict[str, Any] = {}
    for key, a in by_key.items():
        if a.value is None or (a.source == "account" and not with_account):
            continue
        f = catalog.field(key)
        if f is None:
            continue
        if f.legacy.sensitive_kind and isinstance(a.value, dict):
            sensitive[f.legacy.sensitive_kind] = a.value
        col = f.legacy.column
        if not col:
            continue
        if key == "pay.expected":
            row["min_pay"] = dict(a.value)
            amount, _ = yearly(a.value)
            row["desired_salary"] = int(amount) if amount else None
        elif key == "wants.radius":
            if isinstance(a.value, dict):
                row["search_radius"] = a.value.get("value")
                row["search_radius_unit"] = a.value.get("unit") or None
            else:
                row["search_radius"] = a.value
        else:
            row[col] = a.value
    row["sensitive_answers"] = sensitive or None
    return SimpleNamespace(**row)


def profile_model(row: SimpleNamespace, bad: set[str] | None = None):
    """``ApplicationProfileSchema`` of a store row. A column whose kept value
    doesn't fit its shape (an old save, 085-E: a language kept as a plain
    string) is left out and logged by its name only, never its value; the
    rest of the profile is still read, so one bad answer never stops every
    fill or the profile page. ``bad`` gets the catalog keys left out."""
    from pydantic import ValidationError

    from app.schemas.user import ApplicationProfileSchema

    try:
        return ApplicationProfileSchema.model_validate(row, from_attributes=True)
    except ValidationError as exc:
        cols = sorted({str(e["loc"][0]) for e in exc.errors() if e.get("loc")})
        logging.getLogger(__name__).warning(
            "profile columns with a bad shape left out: %s", ", ".join(cols)
        )
        for col in cols:
            if hasattr(row, col):
                setattr(row, col, None)
            f = catalog.by_column(col)
            if bad is not None and f is not None:
                bad.add(f.id)
        return ApplicationProfileSchema.model_validate(row, from_attributes=True)


async def profile_row(db, user, *, with_account: bool = False) -> SimpleNamespace:
    by_key = (await _load(db, user.id, wordings=False)).everywhere()
    return row_from(user.id, by_key, with_account=with_account)


async def search_settings(db, user, *, track=None, bot=None, mission=None, about=False):
    """Today's ``Effective``, with the profile's floor from ``pay.expected``
    and place, radius, remote, avoid and skip from ``wants.*``. Overrides keep
    their order (bot → type → profile); ``min_pay_from`` says where the floor
    came from."""
    from dataclasses import replace

    from app.services.effective_settings import clean_pay, my_skills, resolve

    p = await profile_row(db, user)
    skills: list[str] = []
    years = None
    if about:
        skills = await my_skills(db, user.id)
        years = (await experience(db, user.id)).years
    eff = resolve(p, track, bot, skills=skills, years=years)
    own = getattr(mission, "min_pay", None) if mission is not None else None
    if own is not None:
        eff = replace(eff, min_pay=clean_pay(own), min_pay_from="mission")
    return eff


def _email(by_key: dict[str, ProfileAnswer], user) -> str:
    return _text(by_key, "contact.email") or (user.email or "")


async def tailoring_context(db, user) -> TailoringContext:
    from app.services.person_names import for_file, goes_by

    loaded = await _load(db, user.id)
    by_key = loaded.everywhere()
    p = row_from(user.id, by_key, with_account=True)
    exp = await experience(db, user.id)
    email = _email(by_key, user) or None
    location = ", ".join(x for x in (p.city, p.state) if x) or None
    links = {
        k: v
        for k, v in (
            ("linkedin", p.linkedin_url),
            ("github", p.github_url),
            ("portfolio", p.portfolio_url),
        )
        if v
    }
    contact = " · ".join(x for x in (email, p.phone, location, *links.values()) if x)
    newest = _newest_wording(loaded.wordings)
    answers = [
        _view(a, loaded, newest.get(a.field_key))
        for a in loaded.answers
        if _safe(a, loaded, newest.get(a.field_key))
    ]
    return TailoringContext(
        goes_by=goes_by(p) or (user.name or ""),
        for_file=for_file(p),
        first_name=p.first_name,
        last_name=p.last_name,
        email=email,
        phone=p.phone,
        location=location,
        contact_line=contact,
        links=links,
        resume=exp.resume,
        skills=exp.skills,
        answers=answers,
    )


# Lines in the master profile, from fields that have a column (the rest are
# listed as answers). Sensitive fields are never in it (US3.5).
_PROFILE_LINES = (
    ("LinkedIn", "links.linkedin"),
    ("GitHub", "links.github"),
    ("Portfolio", "links.portfolio"),
    ("Willing to relocate", "avail.relocate"),
    ("Lives in their country", "address.based_in_country"),
)


async def master_profile_text(db, user) -> str:
    """Today's ``profile_text`` layout, from the store. Email is
    ``contact.email``; one pay figure; no sensitive field or forgotten answer;
    each answer line ends with its id so Claude can ``edit_fact`` it."""
    from app.services.effective_settings import (
        my_skills,
        pay_words,
        resolve,
        where_words,
    )

    loaded = await _load(db, user.id)
    by_key = loaded.everywhere()
    p = row_from(user.id, by_key, with_account=True)
    exp = await experience(db, user.id)
    eff = resolve(p, skills=await my_skills(db, user.id), years=exp.years)

    def val(key: str) -> str | None:
        a = by_key.get(key)
        if a is None or a.value is None or is_sensitive(key, loaded.custom):
            return None
        return _yes_no(a.value) if isinstance(a.value, bool) else a.value_text

    pairs = [
        ("Name", " ".join(x for x in (p.first_name, p.last_name) if x) or None),
        ("Email", _email(by_key, user) or None),
        ("Phone", val("contact.phone")),
        ("Location", ", ".join(x for x in (p.city, p.state) if x) or None),
        *((label, val(key)) for label, key in _PROFILE_LINES),
        ("Pay I'm after", pay_words(eff.min_pay)),
        ("Where I want to work", where_words(eff)),
        ("Years of experience (from résumé dates)", eff.years),
        ("Skills I have", ", ".join(eff.skills) or None),
        ("Jobs to avoid (words)", ", ".join(eff.avoid_words) or None),
        ("Companies to skip", ", ".join(eff.skip_companies) or None),
        ("Earliest start / notice", val("avail.notice_period")),
    ]
    lines = [f"- {k}: {v}" for k, v in pairs if v not in (None, "")]

    shown = {"contact.phone", *(key for _, key in _PROFILE_LINES)} | {
        f.id for f in catalog.CATALOG.fields if f.legacy.column
    }
    newest = _newest_wording(loaded.wordings)
    answers = [
        a
        for a in loaded.answers
        if a.field_key not in shown and _safe(a, loaded, newest.get(a.field_key))
    ]
    if answers:
        lines.append("\nPreviously answered application questions (true, use them):")
        for a in answers:
            q = newest.get(a.field_key) or label_of(a.field_key, loaded.custom)
            lines.append(f'- "{q}" -> {a.value_text} [id: {a.id}]')
    text = exp.resume.extracted_text if exp.resume else None
    if text and text.strip():
        lines.append(
            "\nRésumé (source of truth — job titles, employers, dates, "
            "education, skills):"
        )
        lines.append(text.strip())
    return "\n".join(lines) or "(no profile or résumé saved yet)"


# ── what the old readers get (contracts section 3) ───────────────────────
async def _user(db, user_or_id):
    from app.models.user import User

    if isinstance(user_or_id, User):
        return user_or_id
    return await db.get(User, user_or_id)


async def legacy_profile(db, user_or_id):
    """Today's ``ApplicationProfile`` row, or, when the store serves the user,
    the same shape built from the store. Readers that took the row (names,
    place, pay, search settings) swap one line for this."""
    from app.profile import switch

    user = await _user(db, user_or_id)
    if user is not None and await switch.uses_store(db, user):
        return await profile_row(db, user)
    uid = user.id if user is not None else user_or_id
    return await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == uid)
    )


async def contact_email(db, user) -> str:
    """The email applications and letters use: ``contact.email`` when the
    store serves the user (D11), else the sign-in email, as today."""
    from app.profile import switch

    if await switch.uses_store(db, user):
        by_key = (await _load(db, user.id, wordings=False)).everywhere()
        return _email(by_key, user)
    return user.email or ""


# ── the autofill bundle from the store (contracts section 3) ─────────────
BUNDLE_SHAPE = "083"
BUNDLE_CAP = 2000


def server_day() -> date:
    """The server's own date, in UTC."""
    return datetime.now(UTC).date()


def bundle_day(asked: str | None) -> date:
    """The day the bundle's derived fields (age) are worked out on (084):
    the day Job Catcher says it is where the user is (``?today=`` on
    ``GET /v1/autofill/bundle``, ISO), when that is within a day of the
    server's UTC date; the server's UTC date otherwise (no ``today``, or a
    strange one: a wrong clock never breaks the bundle)."""
    server = server_day()
    try:
        day = date.fromisoformat(asked) if asked and len(asked) == 10 else None
    except ValueError:
        day = None
    if day is None or abs((day - server).days) > 1:
        return server
    return day


async def bundle_version(
    db, user, *, matcher_on: bool = False, today: date | None = None
) -> str:
    """A short hash of what the bundle is made of; reads only stamps.
    ``matcher_on`` (084): the bundle gains parts, so the version moves when
    the user's matcher mode turns ``on`` (and back), and with ``today`` (the
    bundle's day, ``bundle_day``) since the age it holds moves with the day;
    otherwise it is 083's and ``today`` is not read."""
    import hashlib

    from sqlalchemy import func

    from app.models.taught_field import TaughtField

    count, answers_at = (
        await db.execute(
            select(func.count(), func.max(ProfileAnswer.updated_at)).where(
                ProfileAnswer.user_id == user.id
            )
        )
    ).one()
    words, words_at = (
        await db.execute(
            select(func.count(), func.max(ProfileWording.updated_at)).where(
                ProfileWording.user_id == user.id
            )
        )
    ).one()
    taught_count, taught_at = (
        await db.execute(
            select(func.count(), func.max(TaughtField.updated_at)).where(
                TaughtField.user_id == user.id
            )
        )
    ).one()
    custom_count, custom_at = (
        await db.execute(
            select(func.count(), func.max(ProfileCustomField.updated_at)).where(
                ProfileCustomField.user_id == user.id
            )
        )
    ).one()
    resumes = (
        await db.execute(
            select(
                Resume.id,
                Resume.is_master,
                Resume.is_active,
                Resume.created_at,
                Resume.parsed_history_at,
                Resume.filename,
            )
            .where(
                Resume.user_id == user.id,
                Resume.is_master.is_(True) | Resume.is_active.is_(True),
            )
            .order_by(Resume.created_at.desc())
        )
    ).all()
    parts = [
        BUNDLE_SHAPE,
        await contact_email(db, user),
        count,
        answers_at,
        words,
        words_at,
        taught_count,
        taught_at,
        custom_count,
        custom_at,
        *[x for r in resumes for x in r],
        # The derived fields the matcher adds (age) move with the day.
        *(
            ["084:matcher_on", (today or bundle_day(None)).isoformat()]
            if matcher_on
            else []
        ),
    ]
    raw = "|".join("" if p is None else str(p) for p in parts)
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _fill_ok(a: ProfileAnswer, loaded: _Loaded) -> bool:
    """May Job Catcher fill this answer? Not forgotten, not junk, not a
    secret, and a sensitive one only once the user confirmed it (D14)."""
    from app.services.resume_reader import has_page_break_words

    if a.value is None or a.forgotten_at is not None:
        return False
    if a.value_text and has_page_break_words(a.value_text):
        return False
    if is_sensitive(a.field_key, loaded.custom) and a.confirmed_at is None:
        return False
    return not is_secret_question(label_of(a.field_key, loaded.custom))


def _entries(a: ProfileAnswer, loaded: _Loaded, words: list[ProfileWording]) -> list:
    """Bundle rule 3: the keys Job Catcher may find this answer under."""
    from app.profile.clean import legacy_key
    from app.profile.legacy import FLIPS, REF, flip_value

    f = catalog.field(a.field_key)
    custom = loaded.custom.get(a.field_key)
    keys: dict[str, str] = {}
    real = [k for k in a.legacy_keys or [] if not k.startswith(REF)]
    if a.scope == "job":
        # Bundle rule 4: one company's answer only as "<site>|question".
        for w in words:
            keys[f"{a.company_key}|{legacy_key(w.original)}"[:255]] = w.original
        for k in real:
            if "|" in k:
                keys[k] = k.split("|", 1)[1]
    elif custom is not None and custom.type == "essay":
        for k in real:
            keys[k] = k.split("|", 1)[-1]
        keys.setdefault(f"essay|{legacy_key(custom.label)}"[:255], custom.label)
    else:
        for w in words:
            keys[legacy_key(w.original)] = w.original
        for k in real:
            prefix, sep, _ = k.partition("|")
            if sep and prefix != "essay":
                continue  # an old one-site key is served as everywhere now
            keys[k] = k
        if f is not None:
            for k in f.legacy.keys:
                keys.setdefault(k, f.label)
            if f.legacy.profile_keys:
                keys.setdefault("@" + f.legacy.profile_keys[0], f.label)
    out = []
    for k, question in keys.items():
        if not k or is_secret_answer(k, question):
            continue
        name = k[1:] if k.startswith("@") else ""
        text = str(flip_value(a.value_text)) if name in FLIPS else a.value_text
        out.append(
            {
                "question_key": k,
                "question_text": (question or k)[:500],
                "answer": text,
                **({"options": a.options} if a.options else {}),
                **({"source": "claude"} if a.source == "claude" else {}),
                **({"updated_at": a.updated_at.isoformat()} if a.updated_at else {}),
            }
        )
    return out


def _stamp(a: ProfileAnswer) -> float:
    at = a.last_used_at or a.updated_at or a.created_at
    return at.timestamp() if at else 0.0


async def autofill_bundle(
    db, user, *, matcher_on: bool = False, today: date | None = None
) -> dict:
    """Today's bundle, built from the store (bundle rules 1 to 8). With
    ``matcher_on`` (084, the user's matcher mode is ``on``) it also holds the
    derived fields, ``job_fields`` and ``needs_confirm`` (data-model 5)."""
    from sqlalchemy.orm import defer

    from app.models.taught_field import TaughtField
    from app.services.effective_settings import years_from_history
    from app.services.resume_reader import has_page_break_words

    loaded = await _load(db, user.id)
    by_key = loaded.everywhere()
    words: dict[str, list[ProfileWording]] = {}
    for w in sorted(
        loaded.wordings, key=lambda w: _aware(w.updated_at or w.created_at)
    ):
        words.setdefault(w.field_key, []).append(w)

    # Rule 2: the profile from the store, one pay figure; a sensitive value
    # the user never confirmed is left out (D14).
    row = row_from(user.id, {k: a for k, a in by_key.items() if _fill_ok(a, loaded)})
    # A field whose kept value has a bad shape is left out of the whole
    # bundle, never sent as it is and never failing it (085-E).
    bad: set[str] = set()
    profile = profile_model(row, bad)

    # Rule 3: answers of fields with no profile column, newest used first,
    # at most BUNDLE_CAP entries (rule 8).
    answers: list[dict] = []
    seen: set[str] = set()
    cut = 0
    for a in sorted(loaded.answers, key=_stamp, reverse=True):
        if not _fill_ok(a, loaded):
            continue
        f = catalog.field(a.field_key)
        column = f is not None and (f.legacy.column or f.legacy.sensitive_kind)
        if column and a.scope == "everywhere":
            continue  # served in "profile", as today
        for entry in _entries(a, loaded, words.get(a.field_key, [])):
            if entry["question_key"] in seen:
                continue
            if len(answers) >= BUNDLE_CAP:
                cut += 1
                continue
            seen.add(entry["question_key"])
            answers.append(entry)
    if cut:
        logging.getLogger(__name__).warning(
            "bundle for %s: %d answer entries over the cap left out", user.id, cut
        )
    answers.sort(key=lambda e: e["question_key"])

    taught = list(
        await db.scalars(
            select(TaughtField)
            .where(TaughtField.user_id == user.id)
            .order_by(TaughtField.site, TaughtField.created_at)
        )
    )
    usual = await db.scalar(
        select(Resume)
        .options(defer(Resume.file_data))
        .where(Resume.user_id == user.id, Resume.is_active.is_(True))
        .order_by(Resume.created_at.desc())
        .limit(1)
    )
    # Rule 5: history from the master résumé; the file stays the usual one.
    exp = await experience(db, user.id)
    master = exp.resume
    read_ok = master is not None and master.parsed_history_at is not None
    history = (
        {
            k: v
            for k, v in (master.parsed_history or {}).items()
            if k not in ("reader", "edited")
        }
        or None
        if read_ok
        else None
    )
    bundle = {
        "changed": True,
        "version": await bundle_version(db, user, matcher_on=matcher_on, today=today),
        # Rule 1: the profile email (D11).
        "email": _email(by_key, user),
        "profile": profile.model_dump(),
        "answers": answers,
        # Rule 6: taught boxes as today.
        "taught": [
            {
                "id": str(t.id),
                "site": t.site,
                "fingerprint": t.fingerprint,
                "profile_key": t.profile_key,
                "answer": t.answer,
                "updated_at": t.updated_at.isoformat() if t.updated_at else None,
            }
            for t in taught
            if not (isinstance(t.answer, str) and has_page_break_words(t.answer))
        ],
        "promoted": user.learn_promoted_at is not None,
        "history": history,
        "years_experience": (
            years_from_history(master.parsed_history) if read_ok else None
        ),
        "history_pending": master is not None
        and not read_ok
        and bool(master.extracted_text),
        "resume_id": master.id if master is not None else None,
        "resume": (
            {
                "id": str(usual.id),
                "filename": usual.filename,
                "mime": usual.mime_type,
                "updated_at": f"{usual.created_at.isoformat()}|{usual.filename}",
            }
            if usual
            else None
        ),
        # Rule 7: two keys Job Catcher ignores until step 2.
        "catalog_version": catalog.VERSION,
        "fields": {
            a.field_key: {
                "value": a.value,
                "value_text": a.value_text,
                "source": a.source,
                "confirmed": a.confirmed_at is not None,
                "scope": a.scope,
                "company_key": a.company_key,
            }
            for a in by_key.values()
            if _fill_ok(a, loaded) and a.field_key not in bad
        },
    }
    if matcher_on:
        _matcher_parts(bundle, loaded, by_key, exp, today or bundle_day(None))
    return bundle


def _matcher_parts(bundle: dict, loaded: _Loaded, by_key, exp, today: date) -> None:
    """The bundle's 084 parts (data-model 5, D39), for a user whose matcher
    mode is ``on``: derived fields in ``fields``, the job answers, and the
    keys of sensitive answers still waiting for the user's confirmation."""
    usable = {k: a for k, a in by_key.items() if _fill_ok(a, loaded)}
    for f in catalog.CATALOG.fields:
        if f.store or not f.derive or f.id in bundle["fields"]:
            continue
        # Today's date itself is never sent: Job Catcher works it out fresh
        # on the page (the user's time zone, ``COMPUTED_KEYS``). The age is
        # worked out on ``today``, the bundle's day (``bundle_day``).
        if f.derive == "today":
            continue
        d = _derived_answer(f.id, usable, exp, loaded.custom, today)
        # Only as confirmed as what it comes from; never a sensitive guess.
        if d is None or (d.sensitive and not d.confirmed):
            continue
        bundle["fields"][f.id] = {
            "value": d.value,
            "value_text": d.value_text,
            "source": "derived",
            "confirmed": d.confirmed,
            "scope": "everywhere",
            "company_key": None,
        }
    bundle["job_fields"] = [
        {
            "field_key": a.field_key,
            "value": a.value,
            "value_text": a.value_text,
            "saved_job_id": str(a.saved_job_id) if a.saved_job_id else None,
            "company_key": a.company_key,
            "confirmed": a.confirmed_at is not None,
        }
        for a in sorted(
            loaded.answers, key=lambda a: (a.field_key, a.company_key or "")
        )
        if a.scope == "job" and _fill_ok(a, loaded)
    ]
    bundle["needs_confirm"] = sorted(
        {
            a.field_key
            for a in loaded.answers
            if a.value is not None
            and a.forgotten_at is None
            and a.confirmed_at is None
            and is_sensitive(a.field_key, loaded.custom)
        }
    )
