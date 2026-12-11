"""Job Catcher's rule map (072 D1): the curated rules in ``rules.json`` (edited
by pull request, checked against recorded real pages in CI), with the owner's
kill switch and per-rule off switches on top (``AppSetting`` ``fill_rules``).

The served map's ETag is a hash of the very body served, so turning the map
off (or one rule) changes it, and the autofill bundle (checked about once a
minute) carries it: Job Catcher picks a change up within minutes.
"""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.usage import AppSetting
from app.services.fill_rules.schema import MAX_FIELDS, RuleMap

RULES_PATH = Path(__file__).with_name("rules.json")
SETTING_KEY = "fill_rules"


@lru_cache(maxsize=1)
def curated() -> RuleMap:
    """The rules shipped with the app (validated; a broken file fails loudly)."""
    return RuleMap.model_validate_json(RULES_PATH.read_text(encoding="utf-8"))


def _clean_setting(value: object) -> dict:
    """The owner's switches: on unless turned off; ids that aren't strings dropped."""
    v = value if isinstance(value, dict) else {}
    ids = v.get("disabled_ids")
    return {
        "enabled": v.get("enabled") is not False,
        "disabled_ids": sorted(
            {i for i in ids if isinstance(i, str) and len(i) <= 64}
            if isinstance(ids, list)
            else set()
        ),
    }


async def setting(db: AsyncSession) -> dict:
    row = await db.get(AppSetting, SETTING_KEY)
    return _clean_setting(row.value if row else None)


async def save_setting(
    db: AsyncSession, enabled: bool, disabled_ids: list[str]
) -> dict:
    clean = _clean_setting({"enabled": enabled, "disabled_ids": disabled_ids})
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        db.add(AppSetting(key=SETTING_KEY, value=clean))
    else:
        row.value = clean
    await db.flush()
    return clean


def etag_of(body: dict) -> str:
    raw = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return '"' + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32] + '"'


def _served(base: dict, switches: dict, votes: list[dict]) -> dict:
    on = bool(base["enabled"]) and switches["enabled"]
    if not on:
        # Off: nothing to fill from, and Job Catcher forgets what it held.
        return {**base, "enabled": False, "systems": [], "fields": [], "votes": []}
    off = set(switches["disabled_ids"])
    return {
        **base,
        "enabled": True,
        "fields": [f for f in base["fields"] if f["id"] not in off][:MAX_FIELDS],
        "votes": [*base.get("votes", []), *votes],
    }


async def promoted_votes(db: AsyncSession) -> list[dict]:
    """Meanings enough people agreed on (072 D4); none before that part."""
    return []


async def build_map(db: AsyncSession) -> tuple[dict, str]:
    """The map Job Catcher is served, and its ETag."""
    body = _served(curated().body(), await setting(db), await promoted_votes(db))
    return body, etag_of(body)


async def bundle_part(db: AsyncSession) -> dict:
    """What the autofill bundle says about the map: is it on, and its ETag."""
    body, etag = await build_map(db)
    return {"etag": etag, "enabled": body["enabled"]}


async def admin_view(db: AsyncSession) -> dict:
    """The Admin card: the map's version, the switches, every rule with how
    its fills went (boxes Job Catcher filled from a rule, by system and
    meaning: a fill record never says which rule)."""
    base = curated()
    switches = await setting(db)
    body, etag = await build_map(db)
    rows = (
        await db.execute(
            select(
                FillRecord.system,
                FillBoxOutcome.meaning,
                FillBoxOutcome.outcome,
                func.count(),
            )
            .join(FillRecord, FillRecord.id == FillBoxOutcome.fill_record_id)
            .where(FillBoxOutcome.source == "rule")
            .group_by(FillRecord.system, FillBoxOutcome.meaning, FillBoxOutcome.outcome)
        )
    ).all()
    stats: dict[tuple[str, str], dict[str, int]] = {}
    for system, meaning, outcome, n in rows:
        stats.setdefault((system, meaning), {})[outcome] = int(n)
    off = set(switches["disabled_ids"])
    return {
        "version": base.version,
        "etag": etag,
        "shipped_enabled": base.enabled,
        "enabled": switches["enabled"],
        "serving": body["enabled"],
        "disabled_ids": switches["disabled_ids"],
        "rules": [
            {
                "id": f.id,
                "system": f.system,
                "meaning": f.meaning,
                "label": f.match.label or f.match.name or f.match.id or f.match.testid,
                "kind": f.match.kind,
                "override": f.override,
                "disabled": f.id in off,
                "stats": stats.get((f.system, f.meaning), {}),
            }
            for f in base.fields
        ],
    }
