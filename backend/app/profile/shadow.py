"""Shadow reports (spec 084, research D42, data-model 1.1, contracts/api.md
sections 1.6, 5 and 6).

With the matcher's mode ``shadow``, Job Catcher fills a page exactly as
today, then matches the same boxes the new way and sends one report per
page: per box today's profile key or meaning, the new field, decision,
layer and score, and whether they agree. This is how the owner sees, per
hiring system, where the new matcher is better or worse before anyone is
switched on.

SECURITY: a report never holds a value (``ShadowIn`` lists every key and
each is a short id). A cleaned wording is kept only for a disagreement, and
never when either side's field is sensitive or the app would never send
its words (``answer_suggest.never_sent``); ``record`` checks again whatever
Job Catcher already checked. Reports are deleted with the account and after
30 days (``purge``, daily).
"""

import logging
import re
import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any, get_args

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.profile import catalog
from app.profile.interfaces import Layer
from app.profile.models import ProfileMatcherShadow
from app.schemas.profile import ShadowBoxIn, ShadowIn
from app.services.answer_suggest import never_sent

__all__ = ["ShadowBoxIn", "ShadowIn", "export_rows", "purge", "record", "summary"]

log = logging.getLogger(__name__)

MAX_BOXES = 200
KEEP_DAYS = 30
MAX_DAYS = 30
TOP_WORDINGS = 20
# A cleaned wording is lowercase words and numbers (083's cleaner): anything
# else is not one, and is never kept.
_CLEANED = re.compile(r"^[a-z0-9]+( [a-z0-9]+)*$")
# ``never_sent`` reads a question's own words; a cleaned wording is stemmed
# ("salari expect"), so these stems of the same subjects (self-ID, family,
# age, legal standing, health, pay, ids and codes) are a second net. A token
# that starts with one keeps the wording out. When unsure: never kept.
_STEM_WORDS = (
    "veteran militari armi navi marin guard uniform disab handicap gender "
    "sex orient lgbt transgend pronoun identif race racial ethnic hispan "
    "latin nativ indigen asian white black african caucasian colo marit "
    "marri singl spous partner child kid depend pregnan faith religi union "
    "born birth age old minor citizen nation resid green visa sponsor "
    "immigr author legal elig permit clearanc crimin convict guilti felon "
    "misdemean arrest offen incarcer probat parol court background medic "
    "health vaccin immun smok tobacco drug alcohol accommod injur ill "
    "impair limit restrict condit surger doctor physician diagnos therap "
    "allerg respir salar pay paid compens remuner incom ctc earn offer rate "
    "wage bonu base packag ote ssn social secur passport licen bank account "
    "rout tax ein itin password pin code signatur sign"
)
_PRIVATE_STEMS = tuple(_STEM_WORDS.split())


def _private(cleaned: str) -> bool:
    return any(t.startswith(_PRIVATE_STEMS) for t in cleaned.split())


def _legacy_field(word: str | None) -> catalog.CatalogField | None:
    """The catalog field today's path read for a box, if any: a profile key,
    a legacy key (``@sensitive_veteran`` arrives without its ``@``) or a
    meaning (``@m:over_18``)."""
    if not word:
        return None
    w = word[3:] if word.startswith("@m:") else word
    return (
        catalog.by_profile_key(w)
        or catalog.by_legacy_key("@" + w)
        or catalog.by_meaning(w)
        or catalog.by_sensitive_kind(w)
        or catalog.by_column(w)
    )


def _sensitive(box: ShadowBoxIn) -> bool:
    """Either side's field is sensitive (or reads like a self-ID key)."""
    new = catalog.field(box.field_key) if box.field_key else None
    old = _legacy_field(box.legacy)
    return (
        bool(new and new.sensitive)
        or bool(old and old.sensitive)
        or (box.legacy or "").startswith("sensitive")
    )


# The layers a box may name (data-model 1.2), as fill records keep them.
_LAYERS = frozenset((*get_args(Layer), "chosen", "legacy"))
# Today's path's words that are no catalog field.
_LEGACY_WORDS = frozenset(("site", "taught", "learned"))


def _vocabulary() -> frozenset[str]:
    from app.profile.suggest import _known_words

    return _known_words()


def _cleaned(box: ShadowBoxIn) -> str | None:
    """contracts section 5: the wording only for a plain disagreement, and
    only when every word is one the matcher's own fields and concepts use.
    The server never knows the page's company, a city or a custom
    question's own words, so a word outside that vocabulary drops the whole
    wording; a custom field's wording is its label and is never kept."""
    c = (box.cleaned or "").strip()
    if box.agree or not c or not _CLEANED.match(c) or _sensitive(box):
        return None
    if box.field_key == "custom" or not set(c.split()) <= _vocabulary():
        return None
    return None if never_sent(c, []) or _private(c) else c


def _known_legacy(word: str | None) -> str | None:
    if word in _LEGACY_WORDS or (word and word.startswith("sensitive")):
        return word
    return word if _legacy_field(word) else None


def _known_field(key: str | None) -> str | None:
    return key if key == "custom" or (key and catalog.field(key)) else None


def _row(box: ShadowBoxIn) -> dict[str, Any]:
    # SECURITY: every id is a known one (as fill records keep them); a
    # well-formed word that is none (a name, a city) is stored as null.
    return {
        "kind": box.kind,
        "legacy": _known_legacy(box.legacy),
        "field_key": _known_field(box.field_key),
        "decision": box.decision,
        "layer": box.layer if box.layer in _LAYERS else None,
        "score": round(float(box.score), 2),
        "agree": bool(box.agree),
        "cleaned": _cleaned(box),
    }


async def record(db: AsyncSession, user_id: uuid.UUID, report: ShadowIn) -> None:
    """Keep one report, cut to 200 boxes, with every wording checked again.
    The caller has checked the user's mode and owns the commit."""
    boxes = [_row(b) for b in report.boxes[:MAX_BOXES]]
    db.add(
        ProfileMatcherShadow(
            user_id=user_id,
            system=report.system or "generic",
            # The host often names the company: never kept.
            host="",
            extension_version=report.extension_version,
            boxes=boxes,
            boxes_seen=len(boxes),
            boxes_agree=sum(1 for b in boxes if b["agree"]),
            created_at=datetime.now(UTC),
        )
    )
    await db.flush()


def _rate(agree: int, boxes: int) -> float | None:
    # None while nothing was compared: never a made-up 0% or 100%.
    return round(agree / boxes, 3) if boxes else None


async def summary(db: AsyncSession, days: int = 7, system: str | None = None) -> dict:
    """The last ``days`` (1 to 30) of reports, everyone's: per hiring system
    the pages, boxes, how many agree and the 20 disagreeing cleaned wordings
    seen most (with the legacy key and the new field). Never who sent them.
    Most pages first."""
    days = max(1, min(int(days), MAX_DAYS))
    since = datetime.now(UTC) - timedelta(days=days)
    q = select(
        ProfileMatcherShadow.system,
        ProfileMatcherShadow.boxes,
        ProfileMatcherShadow.boxes_seen,
        ProfileMatcherShadow.boxes_agree,
    ).where(ProfileMatcherShadow.created_at >= since)
    if system:
        q = q.where(ProfileMatcherShadow.system == system)
    per: dict[str, dict[str, Any]] = {}
    for name, boxes, seen, agree in (await db.execute(q)).all():
        s = per.setdefault(
            name, {"pages": 0, "boxes": 0, "agree": 0, "words": Counter()}
        )
        s["pages"] += 1
        s["boxes"] += int(seen or 0)
        s["agree"] += int(agree or 0)
        for b in boxes or []:
            if isinstance(b, dict) and not b.get("agree") and b.get("cleaned"):
                s["words"][(b["cleaned"], b.get("legacy"), b.get("field_key"))] += 1
    systems = []
    for name, s in per.items():
        top = sorted(s["words"].items(), key=lambda kv: (-kv[1], kv[0][0]))
        systems.append(
            {
                "system": name,
                "pages": s["pages"],
                "boxes": s["boxes"],
                "agree": s["agree"],
                "agree_rate": _rate(s["agree"], s["boxes"]),
                "disagreements": [
                    {"cleaned": c, "legacy": lg, "field_key": fk, "count": n}
                    for (c, lg, fk), n in top[:TOP_WORDINGS]
                ],
            }
        )
    systems.sort(key=lambda s: (-s["pages"], s["system"]))
    pages = sum(s["pages"] for s in systems)
    boxes = sum(s["boxes"] for s in systems)
    agree = sum(s["agree"] for s in systems)
    return {
        "days": days,
        "totals": {
            "pages": pages,
            "boxes": boxes,
            "agree": agree,
            "agree_rate": _rate(agree, boxes),
        },
        "systems": systems,
    }


async def purge(session_factory: async_sessionmaker[AsyncSession]) -> int:
    """Reports older than 30 days go (scheduler, daily)."""
    cutoff = datetime.now(UTC) - timedelta(days=KEEP_DAYS)
    async with session_factory() as db:
        result = await db.execute(
            delete(ProfileMatcherShadow).where(ProfileMatcherShadow.created_at < cutoff)
        )
        await db.commit()
        n = result.rowcount or 0
    if n:
        log.info("Purged %d shadow report(s)", n)
    return n


async def export_rows(db: AsyncSession, user_id: uuid.UUID) -> list[dict]:
    """The data export's ``profile_matcher_shadow``: the user's own reports."""
    rows = await db.scalars(
        select(ProfileMatcherShadow)
        .where(ProfileMatcherShadow.user_id == user_id)
        .order_by(ProfileMatcherShadow.created_at)
    )
    return [
        {
            "system": r.system,
            "host": r.host,
            "extension_version": r.extension_version,
            "boxes": r.boxes,
            "boxes_seen": r.boxes_seen,
            "boxes_agree": r.boxes_agree,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows.all()
    ]
