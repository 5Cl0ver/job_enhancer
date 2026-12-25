"""/v1/profile: find any field and fix it (spec 083, contracts section 2).

The app and Job Catcher (its pass) both call these. A value saved with the
pass is ``form`` (typed on a page), from the app it is ``you``. Every route
but ``GET /catalog`` answers 409 ``PROFILE_STORE_OFF`` until the store
serves this user (``profile_store`` on and the user's data moved). The
screens come in step 3; Job Catcher moves to these in step 2.
"""

import hashlib
import json
import uuid
from dataclasses import asdict, replace
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from slowapi import Limiter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.auth import get_user_or_pass
from app.models.user import User
from app.profile import (
    answer_once_switch,
    carry_guard,
    catalog,
    match_index,
    matcher,
    matcher_switch,
    read,
    search,
    shadow,
    store,
    suggest,
    switch,
    write,
)
from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileAnswer, ProfileImportRun
from app.schemas.profile import (
    AnswerChangeOut,
    AnswerIn,
    AnswerOut,
    CustomFieldIn,
    CustomFieldOut,
    FieldDetail,
    FormAnswersIn,
    FormAnswersOut,
    HistoryOut,
    Hits,
    ImportSummary,
    MergeIn,
    NeedsLookField,
    NeedsLookIn,
    NeedsLookItem,
    NeedsLookOut,
    OneAnswer,
    OneField,
    OneWording,
    ProfileView,
    ResolveIn,
    ResolveOut,
    ShadowIn,
    UsedIn,
    WordingIn,
    WordingOut,
    WordingPatch,
)
from app.utils.rate_limit import rate_limit_key

router = APIRouter()
_limiter = Limiter(key_func=rate_limit_key)
DB = Annotated[AsyncSession, Depends(get_db)]


def _error(code: int, name: str, **extra) -> HTTPException:
    return HTTPException(status_code=code, detail={"code": name, **extra})


async def _me(db: DB, user: Annotated[User, Depends(get_user_or_pass)]) -> User:
    if not await switch.uses_store(db, user):
        raise _error(status.HTTP_409_CONFLICT, "PROFILE_STORE_OFF")
    return user


Me = Annotated[User, Depends(_me)]


Source = Annotated[str, Depends(switch.source_of)]


def _answer(a) -> AnswerOut:
    """A ``read.Answer`` or a ``ProfileAnswer`` row as the API shows it."""
    if isinstance(a, ProfileAnswer):
        return AnswerOut(
            id=a.id,
            field_key=a.field_key,
            value=a.value,
            value_text=a.value_text,
            source=a.source,
            confirmed=a.confirmed_at is not None,
            scope=a.scope,
            company_key=a.company_key,
            saved_job_id=a.saved_job_id,
            needs_look=a.needs_look,
            last_used_at=a.last_used_at,
            use_count=a.use_count or 0,
            updated_at=a.updated_at,
        )
    return AnswerOut(
        id=a.id,
        field_key=a.field_key,
        value=a.value,
        value_text=a.value_text,
        source=a.source,
        confirmed=a.confirmed,
        scope=a.scope,
        company_key=a.company_key,
        saved_job_id=a.saved_job_id,
        needs_look=a.needs_look,
        last_used_at=a.last_used_at,
        use_count=a.use_count,
        updated_at=a.updated_at,
    )


def _field(fv: read.FieldView) -> dict:
    return {
        "key": fv.key,
        "label": fv.label,
        "type": fv.type,
        "sensitive": fv.sensitive,
        "reuse": fv.reuse,
        "answer": _answer(fv.answer) if fv.answer else None,
        "job_answers": [_answer(j) for j in fv.job_answers],
        "also_answers": [
            WordingOut(
                id=w.id,
                text=w.text,
                sites_seen=list(w.sites_seen),
                linked_by=w.linked_by,
            )
            for w in fv.also_answers
        ],
        "needs_look": fv.needs_look,
    }


def _custom(cf) -> CustomFieldOut:
    if isinstance(cf, write.FieldSpec):
        return CustomFieldOut(
            key=cf.key,
            label=cf.label,
            type=cf.type,
            reuse=cf.reuse,
            sensitive=cf.sensitive,
        )
    return CustomFieldOut(
        key=cf.key,
        label=cf.label,
        type=cf.type,
        reuse=cf.reuse,
        sensitive=cf.sensitive,
        merged_into=cf.merged_into,
    )


def _profile_errors(exc: write.ProfileError) -> HTTPException:
    if isinstance(exc, write.UnknownField):
        return _error(404, "UNKNOWN_FIELD")
    if isinstance(exc, write.BadValue):
        return _error(422, "BAD_VALUE", field=exc.field, expected=exc.expected)
    return _error(422, exc.code)


# ── catalog ───────────────────────────────────────────────────────────────
def _catalog_body() -> tuple[bytes, str]:
    data = catalog.CATALOG.model_dump(mode="json")
    for f in data["fields"]:
        words = [*f["examples"].get("en", []), f["label"]]
        f["cleaned"] = sorted({clean_question(w) for w in words} - {""})
    body = json.dumps(data, ensure_ascii=False, sort_keys=True).encode()
    return body, '"' + hashlib.sha256(body).hexdigest()[:32] + '"'


_CATALOG = None


@router.get("/catalog")
async def get_catalog(
    request: Request, _user: Annotated[User, Depends(get_user_or_pass)]
) -> Response:
    global _CATALOG
    if _CATALOG is None:
        _CATALOG = _catalog_body()
    body, etag = _CATALOG
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    return Response(body, media_type="application/json", headers={"ETag": etag})


# ── the match index (spec 084, contracts section 3) ──────────────────────
@router.get("/match-index")
async def get_match_index(request: Request, db: DB, user: Me) -> Response:
    """The exact wordings Job Catcher fills from at once. No values."""
    rows = await match_index.user_rows(db, user.id)  # read once, used twice
    etag = await match_index.etag(db, user.id, rows)
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    body = json.dumps(
        await match_index.build(db, user.id, rows), ensure_ascii=False, sort_keys=True
    ).encode()
    return Response(body, media_type="application/json", headers={"ETag": etag})


# ── read ──────────────────────────────────────────────────────────────────
@router.get("", response_model=ProfileView)
async def get_profile(db: DB, user: Me, sensitive: bool = True) -> dict:
    view = await read.get_profile(db, user, include_sensitive=sensitive)
    return {
        "catalog_version": view.catalog_version,
        "sections": [
            {"id": s.id, "label": s.label, "fields": [_field(f) for f in s.fields]}
            for s in view.sections
        ],
        "needs_look_count": view.needs_look_count,
    }


@router.get("/search", response_model=Hits)
async def find(db: DB, user: Me, q: str = "", limit: int = 20) -> dict:
    hits = await search.search(db, user.id, q[:200], limit=max(1, min(limit, 50)))
    return {
        "hits": [
            {**asdict(h), "answer": _answer(h.answer) if h.answer else None}
            for h in hits
        ]
    }


@router.get("/fields/{field_key}", response_model=FieldDetail)
async def get_field(db: DB, user: Me, field_key: str) -> dict:
    view = await read.get_profile(db, user, include_sensitive=True)
    fv = next((f for s in view.sections for f in s.fields if f.key == field_key), None)
    if fv is None:
        raise _error(404, "UNKNOWN_FIELD")
    out = _field(fv)
    row = await store.get_answer(db, user.id, field_key)
    rows = await store.history_for(db, row.id) if row is not None else []
    out["history"] = [
        HistoryOut(
            id=h.id,
            old_value=h.old_value,
            old_value_text=h.old_value_text,
            old_source=h.old_source,
            new_value=h.new_value,
            new_source=h.new_source,
            changed_by=h.changed_by,
            reason=h.reason,
            created_at=h.created_at,
        )
        for h in rows
    ]
    return out


# ── write ─────────────────────────────────────────────────────────────────
@router.put("/fields/{field_key}", response_model=AnswerChangeOut)
async def put_field(
    db: DB, user: Me, source: Source, field_key: str, body: AnswerIn
) -> dict:
    try:
        change = await write.set_answer(
            db,
            user.id,
            field_key,
            body.value,
            source=source,
            saved_job_id=body.saved_job_id,
            company_key=body.company_key,
            wording=body.wording,
            site=body.site,
            options=body.options,
            widget=body.widget,
        )
    except write.ProfileError as exc:
        raise _profile_errors(exc) from exc
    await db.commit()
    return {
        "answer": _answer(change.answer),
        "changed": change.changed,
        "previous_value": change.previous_value,
    }


@router.delete("/fields/{field_key}", status_code=204)
async def forget_field(
    db: DB,
    user: Me,
    field_key: str,
    saved_job_id: uuid.UUID | None = None,
    company_key: str | None = None,
) -> Response:
    try:
        await write.field_spec(db, user.id, field_key)
    except write.UnknownField as exc:
        raise _error(404, "UNKNOWN_FIELD") from exc
    await write.forget_answer(
        db, user.id, field_key, saved_job_id=saved_job_id, company_key=company_key
    )
    await db.commit()
    return Response(status_code=204)


@router.post("/answers/{answer_id}/confirm", response_model=OneAnswer)
async def confirm(db: DB, user: Me, answer_id: uuid.UUID) -> dict:
    answer = await write.confirm_answer(db, user.id, answer_id)
    if answer is None:
        raise _error(404, "NOT_FOUND")
    await db.commit()
    return {"answer": _answer(answer)}


@router.post("/history/{history_id}/restore", response_model=OneAnswer)
async def restore(db: DB, user: Me, history_id: uuid.UUID) -> dict:
    answer = await write.restore(db, user.id, history_id)
    if answer is None:
        raise _error(404, "NOT_FOUND")
    await db.commit()
    return {"answer": _answer(answer)}


@router.post("/used", status_code=204)
async def used(db: DB, user: Me, body: UsedIn) -> Response:
    await write.mark_used(
        db,
        user.id,
        answer_ids=body.answer_ids,
        field_keys=body.field_keys,
        legacy_keys=body.legacy_keys,
    )
    await db.commit()
    return Response(status_code=204)


def _wording(w) -> WordingOut:
    return WordingOut(
        id=w.id,
        text=w.original,
        sites_seen=list(w.sites_seen or []),
        linked_by=w.linked_by,
        field_key=w.field_key,
    )


def _link_trust(asked: str | None, source: str) -> str:
    """Who a link is said to be by. A link Job Catcher made from a kept fill
    (``rule``, ``ai``) stays that, even when it signs in with the user's own
    session (``source`` then reads ``you``); only the user's pick in "Which is
    this?" is theirs. With no word from the caller, the source decides."""
    if asked in ("rule", "ai"):
        return asked
    if asked == "you":
        return "you"
    return source


@router.post("/wordings", response_model=OneWording)
async def link(db: DB, user: Me, source: Source, body: WordingIn) -> dict:
    try:
        w = await write.link_wording(
            db,
            user.id,
            body.text,
            body.field_key,
            site=body.site,
            from_form=source == "form",
            # 084 D33: Job Catcher says how it matched a kept fill. Its
            # own word is kept whichever token it signs in with (085-E, W2):
            # a rule's or the AI's match is never raised to the user's.
            linked_by=_link_trust(body.linked_by, source),
        )
    except write.ProfileError as exc:
        raise _profile_errors(exc) from exc
    if w is None:
        raise _error(422, "BAD_VALUE", field="text", expected="words")
    await db.commit()
    return {"wording": _wording(w)}


@router.post(
    "/form-answers", response_model=FormAnswersOut, response_model_exclude_unset=True
)
async def form_answers(db: DB, user: Me, source: Source, body: FormAnswersIn) -> dict:
    """Answers typed on a form, in one batch (084 D40): a custom field per
    new question, the wording linked, the answer kept. Errors per item."""
    results = await write.save_form_answers(
        db,
        user.id,
        [
            write.FormAnswer(
                wording=i.wording,
                kind=i.kind,
                value=i.value,
                options=i.options,
                field_key=i.field_key,
                widget=i.widget,
                confirmed=i.confirmed,
            )
            for i in body.items
        ],
        site=body.site,
        saved_job_id=body.saved_job_id,
        company_key=body.company_key,
        source=source,
        # 085-E: kept as the catalog field the rules settle on, matcher on only.
        settle=await matcher_switch.mode_for(db, user) == "on",
        # 091 FR-1005: self-ID, age and work-status answers on their own
        # field, unless admin turned that off.
        wide_sensitive=(
            await answer_once_switch.state_for(
                db, user, key=answer_once_switch.CARRY_KEY
            )
        )["on"],
    )
    await db.commit()
    return {
        "results": [
            {"n": r.n, "field_key": r.field_key, "error": r.error}
            if r.error
            else {
                "n": r.n,
                "field_key": r.field_key,
                "created": r.created,
                "changed": r.changed,
                **({"confirm": True} if r.confirm else {}),
            }
            for r in results
        ]
    }


@router.patch("/wordings/{wording_id}", response_model=OneWording)
async def relink(db: DB, user: Me, wording_id: uuid.UUID, body: WordingPatch) -> dict:
    try:
        w = await write.relink_wording(db, user.id, wording_id, body.field_key)
    except write.ProfileError as exc:
        raise _profile_errors(exc) from exc
    if w is None:
        raise _error(404, "NOT_FOUND")
    await db.commit()
    return {"wording": _wording(w)}


@router.delete("/wordings/{wording_id}", status_code=204)
async def unlink(db: DB, user: Me, wording_id: uuid.UUID) -> Response:
    if not await write.unlink_wording(db, user.id, wording_id):
        raise _error(404, "NOT_FOUND")
    await db.commit()
    return Response(status_code=204)


@router.post("/custom-fields", response_model=OneField)
async def new_custom_field(
    db: DB, user: Me, source: Source, body: CustomFieldIn
) -> dict:
    cf = await write.create_custom_field(
        db,
        user.id,
        body.label,
        type=body.type,
        reuse=body.reuse,
        options=body.options,
        created_from="form" if source == "form" else "app",
    )
    await db.commit()
    return {"field": _custom(cf)}


@router.post("/custom-fields/{key}/merge", response_model=OneField)
async def merge(db: DB, user: Me, key: str, body: MergeIn) -> dict:
    try:
        target = await write.merge_fields(db, user.id, key, body.into)
    except write.ProfileError as exc:
        raise _profile_errors(exc) from exc
    await db.commit()
    return {"field": _custom(target)}


# ── resolve, needs a look, import summary ─────────────────────────────────
# A field the matcher named gets its answer only when Job Catcher may put it
# in the box straight away (data-model 2.3 step 12).
_ANSWERED = frozenset({"fill", "check"})


# The decisions that name a field for the box (087 PR 3, FR-15).
_NAMED = frozenset({"fill", "check", "ask"})


def _carry_guard(m, q, a, company):
    """The carry guard on the field the matcher named (087 PR 3): a box
    that asks something else than the field is left to the fallback, with
    no field (its own answer then becomes a question of its own). Without
    087's slot reader every fill is a card."""
    if not m.field_key or m.decision not in _NAMED:
        return m
    why = carry_guard.check(
        m.field_key,
        q.text,
        kind=q.kind,
        options=tuple(q.options or ()),
        company=company,
        value=a.value if a is not None else None,
        label=a.label if a is not None else None,
        layer=m.layer,
        scope=a.scope if a is not None else None,
    )
    if why is None:
        return m
    if why == carry_guard.NO_READER:
        return replace(m, decision="ask") if m.decision in _ANSWERED else m
    return replace(
        m, field_key=None, layer=None, score=0.0, decision="fallback", transform=None
    )


@router.post("/resolve", response_model=ResolveOut)
@_limiter.limit("30/minute")
async def resolve(request: Request, db: DB, user: Me, body: ResolveIn) -> dict:
    """Questions → fields, decisions and answers (084 contracts section 2).
    The page's company is used only inside the matcher, never kept."""
    questions = [
        Question(
            id=q.id,
            text=q.text,
            options=tuple(q.options or ()),
            site=q.site,
            kind=q.kind,
            attrs=q.attrs.model_dump(exclude_none=True) if q.attrs else {},
            system=q.system,
            company=body.company,
        )
        for q in body.questions
    ]
    matches = await RulesMatcher().match(db, user.id, questions)
    company_key = (body.company_key or "").strip().lower()[:255] or None
    if company_key is None and body.saved_job_id is not None:
        company_key = await write.company_of(db, body.saved_job_id, user.id)
    # Step 11, the AI: only questions at fallback, only when the caller, the
    # switch and the user's own mode (not a pilot's other users) all want
    # it; a sure answer is check, never fill (D32). The employer is never
    # sent: the page's company, else the job's, becomes "the company".
    ai_state = "off"
    if body.ai:
        s = await matcher_switch.setting(db)  # read once for both
        if await matcher_switch.mode_for(db, user, s=s) == "on":
            matches, ai_state = await suggest.fallback(
                db, user, questions, matches, company=body.company or company_key, s=s
            )
    keys = {m.field_key for m in matches if m.field_key and m.decision in _ANSWERED}
    answers = await read.values(
        db, user.id, keys, company_key=company_key, saved_job_id=body.saved_job_id
    )
    sites = await _sites_by_field(db, user.id, {m.field_key for m in matches})
    out = []
    for m, q, asked in zip(matches, body.questions, questions, strict=True):
        a = answers.get(m.field_key) if m.decision in _ANSWERED else None
        m = _carry_guard(m, asked, a, body.company)
        if m.decision not in _ANSWERED:
            a = None
        # A sensitive answer is never handed out on a guess (D14).
        if a is not None and a.sensitive and not a.confirmed:
            a = None
        # A 083-shaped caller (no kind) reads ``answer`` and never
        # ``transform``: it would put the stored answer, not its opposite,
        # in a "Are you under 18?" box (contracts/api.md section 2).
        if m.transform and q.kind is None:
            a = None
        out.append(
            {
                "id": m.id,
                "field_key": m.field_key,
                "layer": m.layer,
                "score": m.score,
                "decision": m.decision,
                "transform": m.transform,
                "runner_up": m.runner_up,
                "ai": m.ai,
                "answer": _answer(a) if a else None,
                "sites_seen": sites.get(m.field_key, []) if a else [],
            }
        )
    return {"matches": out, "ai": ai_state, "data_version": matcher.data().version}


async def _sites_by_field(db, user_id: uuid.UUID, keys: set) -> dict[str, list[str]]:
    """090 FR-101: per field, the sites the user's own linked wordings were
    answered on, newest first (at most three). Hosts only, never a value."""
    keys = {k for k in keys if k}
    if not keys:
        return {}
    out: dict[str, list[str]] = {}
    rows = sorted(
        (
            w
            for w in await store.user_wordings(db, user_id)
            if w.field_key in keys
            and w.user_id == user_id
            and store.trusted_link(w.linked_by)
        ),
        key=lambda w: w.updated_at or w.created_at,
        reverse=True,
    )
    for w in rows:
        seen = out.setdefault(w.field_key, [])
        for site in reversed(list(w.sites_seen or [])):
            if site and site not in seen and len(seen) < 3:
                seen.append(site)
    return out


@router.post("/matcher-shadow", status_code=204)
@_limiter.limit("60/minute")
async def matcher_shadow(
    request: Request,
    db: DB,
    user: Annotated[User, Depends(get_user_or_pass)],
    body: ShadowIn,
) -> Response:
    """One shadow report per page (084 D42, contracts section 5): only while
    the user's own mode is ``shadow``. No value is accepted (every key is
    listed, every string a short id); a wording is kept only for a plain
    disagreement, checked again here."""
    if await matcher_switch.mode_for(db, user) != "shadow":
        raise _error(status.HTTP_409_CONFLICT, "MATCHER_NOT_SHADOW")
    await shadow.record(db, user.id, body)
    await db.commit()
    return Response(status_code=204)


@router.get("/needs-look", response_model=NeedsLookOut)
async def needs_look(db: DB, user: Me) -> dict:
    loaded = await read._load(db, user.id, wordings=False)
    items = []
    for a in loaded.answers:
        if not a.needs_look:
            continue
        f = catalog.field(a.field_key)
        cf = loaded.custom.get(a.field_key)
        section = (
            f.section if f else ("essays" if cf and cf.type == "essay" else "other")
        )
        items.append(
            NeedsLookItem(
                answer=_answer(a),
                field=NeedsLookField(
                    key=a.field_key,
                    label=read.label_of(a.field_key, loaded.custom),
                    section=section,
                    sensitive=read.is_sensitive(a.field_key, loaded.custom),
                ),
                reason=a.needs_look,
            )
        )
    return {"items": items}


@router.post("/needs-look/{answer_id}", response_model=OneAnswer)
async def settle(db: DB, user: Me, answer_id: uuid.UUID, body: NeedsLookIn) -> dict:
    if await store.answer_by_id(db, user.id, answer_id) is None:
        raise _error(404, "NOT_FOUND")
    try:
        answer = await write.resolve_needs_look(
            db, user.id, answer_id, body.action, body.value
        )
    except write.ProfileError as exc:
        raise _profile_errors(exc) from exc
    await db.commit()
    return {"answer": _answer(answer) if answer else None}


@router.get("/import-summary", response_model=ImportSummary)
async def import_summary(db: DB, user: Me) -> dict:
    run = await db.scalar(
        select(ProfileImportRun)
        .where(ProfileImportRun.user_id == user.id, ProfileImportRun.mode == "apply")
        .order_by(ProfileImportRun.started_at.desc())
        .limit(1)
    )
    if run is None:
        return {"counts": None, "finished_at": None}
    return {"counts": run.counts, "finished_at": run.finished_at}
