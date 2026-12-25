"""Answer anywhere, learning (spec 087 PR 4, US3): what every tap and every
edit teaches, never a guess.

- ``verdict``: what the user (``you``) or a kept fill (``ai``) says a pair
  of a new wording and a past answer means.
  - "Use it" (``same`` by ``you``): the pair is the user's, counted
    (``confirmations``, ``confirm_sites`` as hashed company keys, never the
    host). A strong one links the wording at once: it fills from then on.
    A weak one (from a card the AI raised, ``from_ai``, or a card under
    ``WEAK_SCORE``) links only after a second "Use it" on another site
    (FR-8): one careless tap never becomes a permanent wrong fill.
  - "Not the same question" (``different`` by ``you``): blocked for good,
    and the wording is taken off that field, so what the user types now is
    kept as a new custom answer of its own.
  - A meaning fill the user changed (``different`` by ``ai``): card-only.
  - With ``past_wording``, the user's word is also a vote for a shared link
    (``shared_pairs``).
- ``edited``: the user changed a value filled through a "same" link: every
  pair of that wording becomes card-only and its link goes (it never fills
  again, but is still offered as a card).
- ``typed``: the user typed into a box nothing filled the same non-trivial
  answer as one of their past questions (more than 3 characters, not a
  yes / no): a soft link, a card next time, never a fill.
- ``update_answer``: only the user's own tap ("Use this new answer
  everywhere?", "Update your profile?") ever changes a stored value.
  Nothing here overwrites a profile value by itself (FR-20).
- ``raise_misses``: soft, card-only and shared links raise a box the rules
  left empty to a card (never a fill), unless a local veto or the user's
  "not the same" says otherwise.
- ``pair_flags``: every pair's flags, for the rules engine's route (d).
"""

from __future__ import annotations

import contextlib
import hashlib
import re
import uuid
from typing import Literal

from sqlalchemy import select

from app.profile import answer_once as svc
from app.profile import catalog, read, shared_pairs, store
from app.profile.clean import clean_question
from app.profile.models import ProfileMeaningPair

WEAK_SCORE = 0.50  # FR-8: a card under this likeness is a weak link
SOFT_MIN_CHARS = 4  # "more than 3 characters"
_YES_NO = frozenset({"yes", "no", "true", "false", "y", "n", "n/a", "na", "none"})
_SPACE = re.compile(r"\s+")
# A box nothing offered may be raised: #264's "rules" / "ai_off", or the
# 087 rules engine's "no_match" (never its "skipped" or "empty").
_OPEN = frozenset({"rules", "ai_off", "no_match"})


def _norm(v: object) -> str:
    return _SPACE.sub(" ", str(v or "")).strip().lower().rstrip(".")


def site_hash(site: str | None) -> str | None:
    """A site as the pair keeps it: a short hash of its company key."""
    key = (site or "").strip().lower().split("/")[0][:255]
    if not key:
        return None
    return hashlib.sha256(key.encode()).hexdigest()[:16]


async def _pair(db, user_id, cleaned: str, field_key: str):
    return await db.scalar(
        select(ProfileMeaningPair).where(
            ProfileMeaningPair.user_id == user_id,
            ProfileMeaningPair.cleaned_question == cleaned,
            ProfileMeaningPair.field_key == field_key,
        )
    )


async def _linked(db, user_id, cleaned: str, field_key: str, by=("you", "ai")):
    w = await store.wording_for(db, user_id, cleaned)
    if w is None or w.user_id != user_id or w.field_key != field_key:
        return None
    return w if w.linked_by in by else None


async def _unlink(db, user_id, cleaned: str, field_key: str) -> None:
    w = await _linked(db, user_id, cleaned, field_key)
    if w is not None:
        await db.delete(w)
        await db.flush()


async def verdict(
    db,
    user_id: uuid.UUID,
    *,
    question: str,
    field_key: str,
    verdict: Literal["same", "different"],
    by: Literal["ai", "you"],
    site: str | None = None,
    from_ai: bool = False,
    score: float | None = None,
    past_wording: str | None = None,
) -> tuple[ProfileMeaningPair | None, bool]:
    """(the pair, whether the wording is linked now). None when the
    question is private or the field isn't the user's."""
    cleaned = clean_question(question)
    before = await _pair(db, user_id, cleaned, field_key) if cleaned else None
    was_same_you = before is not None and (before.verdict, before.by) == (
        "same",
        "you",
    )
    linked = False
    if verdict == "same" and by == "you":
        sites = set(before.confirm_sites or []) if was_same_you else set()
        h = site_hash(site)
        if h:
            sites.add(h)
        weak_now = from_ai or (score is not None and score < WEAK_SCORE)
        # A pair the user confirmed before that is still not linked was weak.
        unlinked_before = was_same_you and (
            await _linked(db, user_id, cleaned, field_key, by=("you",)) is None
        )
        weak = weak_now or unlinked_before or bool(before and before.from_ai)
        link = not weak or len(sites) >= 2
        row = await svc.remember(
            db,
            user_id,
            question=question,
            field_key=field_key,
            verdict="same",
            by="you",
            site=site,
            link=link,
        )
        if row is None:
            return None, False
        row.confirmations = (before.confirmations if was_same_you else 0) + 1
        row.confirm_sites = sorted(sites)
        row.from_ai = bool(from_ai or (was_same_you and before.from_ai))
        row.soft = False
        row.card_only = False
        linked = link and (
            await _linked(db, user_id, cleaned, field_key, by=("you",)) is not None
        )
    else:
        row = await svc.remember(
            db,
            user_id,
            question=question,
            field_key=field_key,
            verdict=verdict,
            by=by,
            site=site,
        )
        if row is None:
            return None, False
        if verdict == "different" and by == "you":
            # Blocked for good: the wording no longer points at that field,
            # so the user's new answer is kept as its own.
            await _unlink(db, user_id, cleaned, field_key)
            row.confirmations, row.confirm_sites = 0, []
            row.soft = row.card_only = False
        elif verdict == "different" and by == "ai":
            # A meaning fill the user changed: never a fill again.
            row.card_only = True
        elif verdict == "same" and by == "ai":
            linked = (
                await _linked(db, user_id, cleaned, field_key, by=("ai",)) is not None
            )
    if past_wording and by == "you":
        await shared_pairs.vote(db, user_id, question, past_wording, verdict)
    await db.flush()
    return row, linked


async def edited(db, user_id: uuid.UUID, *, question: str) -> int:
    """The user changed a value filled through a "same" link: each such pair
    of this wording is card-only and its link goes. How many changed."""
    cleaned = clean_question(question)
    if not cleaned:
        return 0
    rows = list(
        await db.scalars(
            select(ProfileMeaningPair).where(
                ProfileMeaningPair.user_id == user_id,
                ProfileMeaningPair.cleaned_question == cleaned,
                ProfileMeaningPair.verdict == "same",
            )
        )
    )
    for r in rows:
        r.card_only = True
        await _unlink(db, user_id, cleaned, r.field_key)
    await db.flush()
    return len(rows)


def trivial(value: str) -> bool:
    v = _norm(value)
    return len(v) < SOFT_MIN_CHARS or v in _YES_NO


async def typed(
    db,
    user,
    *,
    question: str,
    kind: str = "text",
    options: tuple[str, ...] = (),
    value: str,
    saved_job_id: uuid.UUID | None = None,
    company: str | None = None,
) -> bool:
    """A soft link when exactly one shortlisted past question holds the
    same non-trivial answer the user typed. True when one was made."""
    if trivial(value):
        return False
    box = svc.Box(id="t", question=question, kind=kind, options=tuple(options))
    if svc.box_private(box):
        return False
    page = await svc._page(db, user, [box], saved_job_id=saved_job_id, company=company)
    short = page.shorts.get("t") or []
    keys = list(dict.fromkeys(s.past.field_key for s in short))
    if not keys:
        return False
    values = await read.own_values(
        db,
        user.id,
        keys,
        company_key=page.company_key,
        saved_job_id=page.owned_job,
    )
    want = _norm(value)
    hits = []
    for key in keys:
        a = values.get(key)
        if a is None:
            continue
        text, _items = svc._display(a)
        if _norm(text) == want:
            hits.append(key)
    if len(hits) != 1:
        return False
    key = hits[0]
    cleaned = clean_question(question)
    row = await _pair(db, user.id, cleaned, key)
    if row is not None:
        return False  # the user (or a fill) already said what it means
    row = await svc.remember(
        db,
        user.id,
        question=question,
        field_key=key,
        verdict="same",
        by="ai",
        link=False,
    )
    if row is None:
        return False
    row.soft = True
    await db.flush()
    return True


async def update_answer(
    db,
    user_id: uuid.UUID,
    *,
    field_key: str,
    question: str,
    value: str,
    site: str | None = None,
) -> bool:
    """The user's own tap: the field takes the new value everywhere, the
    wording links to it again and its pairs fill again."""
    from app.profile import write

    if (
        catalog.field(field_key) is None
        and await store.get_custom_field(db, user_id, field_key) is None
    ):
        return False
    if svc.private_wording(question):
        return False
    try:
        await write.set_answer(
            db,
            user_id,
            field_key,
            value,
            source="you",
            wording=question,
            site=(site or "").split("/")[0] or None,
        )
    except write.ProfileError:
        return False
    cleaned = clean_question(question)
    row = await _pair(db, user_id, cleaned, field_key) if cleaned else None
    if row is not None and row.verdict == "same":
        row.card_only = False
        row.soft = False
        with contextlib.suppress(write.ProfileError):
            await write.link_wording(
                db,
                user_id,
                question,
                field_key,
                site=site,
                from_form=False,
                linked_by="you",
            )
    await db.flush()
    return True


async def pair_flags(db, user_id: uuid.UUID) -> dict[tuple[str, str], dict]:
    rows = await db.scalars(
        select(ProfileMeaningPair).where(ProfileMeaningPair.user_id == user_id)
    )
    return {
        (r.cleaned_question, r.field_key): {
            "verdict": r.verdict,
            "by": r.by,
            "confirmations": r.confirmations or 0,
            "sites": len(r.confirm_sites or []),
            "soft": bool(r.soft),
            "card_only": bool(r.card_only),
            "from_ai": bool(r.from_ai),
        }
        for r in rows
    }


def _one_application(box, past, page) -> bool:
    """091 FR-109: the box asks about this one application (a cover letter,
    "which location are you applying for", an essay) and the past answer was
    given to another company: a typed look-alike is never offered there."""
    from app.profile.answer_anywhere.read import reading

    same_company = bool(
        page.company_key and past.company_key and past.company_key == page.company_key
    )
    if same_company:
        return False
    r = reading(box.question, box.kind, tuple(box.options or ()), "")
    return r.scoped or r.shape == "long" or bool(past.essay)


async def raise_misses(db, user_id: uuid.UUID, page, picked: dict) -> None:
    """Soft, card-only and shared links raise a box nothing offered to a
    card (FR-21, US3). Never a fill, never a private box, never a pair the
    user called not the same, never past a local veto."""
    flags = await pair_flags(db, user_id)
    open_boxes = []
    for b in page.boxes:
        early = page.early.get(b.id)
        if early is not None and early.why != "no_past":
            continue  # private, or decided for a reason
        got = picked.get(b.id)
        if got is not None and got[0] != "none":
            continue
        if got is not None and got[1] not in _OPEN:
            continue  # vetoed, called sensitive or skipped: nothing
        open_boxes.append(b)
    if not open_boxes or not page.rows:
        return
    cleaned = {b.id: clean_question(b.question) for b in open_boxes}
    shared = await shared_pairs.offered(db, cleaned.values())
    for b in open_boxes:
        c = cleaned[b.id]
        if not c:
            continue
        hit, why, users_word = None, "", False
        for p in page.rows:
            f = flags.get((c, p.field_key))
            if f and f["verdict"] == "different" and f["by"] == "you":
                continue
            if f and f["verdict"] == "same" and (f["soft"] or f["card_only"]):
                hit, why = p, "card_only" if f["card_only"] else "soft"
                users_word = f["by"] == "you"
                break
            if p.cleaned in shared.get(c, ()) and not f:
                hit, why = hit or p, why or "shared"
        # A local veto wins over a soft or shared link; the user's own
        # "Use it" said these two are the same.
        if hit is None or (not users_word and svc.vetoes(b, hit)):
            continue
        if not users_word and _one_application(b, hit, page):
            continue  # 091 FR-109: a cover letter is one application's own
        page.early.pop(b.id, None)
        picked[b.id] = ("card", why, svc.Shortlisted(hit, 0.0), "rules")
