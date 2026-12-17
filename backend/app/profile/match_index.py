"""The match index (spec 084, research D25, contracts/api.md section 3).

What Job Catcher needs to fill an exact match at once, before the server
answers: every exact wording (the user's own, shared, catalog examples, seed
wordings) with its field and layer, each field's type and legacy keys, and
the few lists the local fit check reads. It never holds an answer value.

``etag`` reads only stamps, so the bundle can carry it on every reply
(``matcher.index_etag``) and Job Catcher refetches the index only when it
changes.
"""

import hashlib
import uuid

from sqlalchemy import func, select

from app.profile import catalog, matcher, store
from app.profile.models import ProfileCustomField, ProfileWording

VERSION = 1
# The shared wordings sent, most agreed first; the rest still match on the
# server.
SHARED_CAP = 5000
_NOT = ("not_", "no_")


UserRows = tuple[list, list]


async def user_rows(db, user_id: uuid.UUID) -> UserRows:
    """The user's wordings and custom fields (no values), read once per
    request: the ETag and the index both use them."""
    words = (
        await db.execute(
            select(
                ProfileWording.id,
                ProfileWording.cleaned,
                ProfileWording.field_key,
                ProfileWording.updated_at,
                ProfileWording.linked_by,
            )
            .where(ProfileWording.user_id == user_id)
            .order_by(ProfileWording.id)
        )
    ).all()
    custom = (
        await db.execute(
            select(
                ProfileCustomField.key,
                ProfileCustomField.label,
                ProfileCustomField.type,
                ProfileCustomField.reuse,
                ProfileCustomField.sensitive,
                ProfileCustomField.merged_into,
                ProfileCustomField.updated_at,
            )
            .where(ProfileCustomField.user_id == user_id)
            .order_by(ProfileCustomField.key)
        )
    ).all()
    return list(words), list(custom)


async def etag(db, user_id: uuid.UUID, rows: UserRows | None = None) -> str:
    """``"`` + 32 hex characters + ``"``. Changes when the matcher's data,
    the catalog, any of the user's wordings or custom fields, or the shared
    wordings change. The user's rows are hashed whole (ids, keys and stamps,
    no values), so a relink or a delete in the same second still shows.
    ``rows``: ``user_rows`` already read by the caller."""
    words, custom = rows if rows is not None else await user_rows(db, user_id)
    shared_count, shared_at = (
        await db.execute(
            select(func.count(), func.max(ProfileWording.updated_at)).where(
                ProfileWording.user_id.is_(None)
            )
        )
    ).one()
    parts = [
        matcher.data().version,
        catalog.VERSION,
        *[x for row in words for x in row],
        "|",
        *[x for row in custom for x in row],
        "|",
        shared_count,
        shared_at,
    ]
    raw = "\n".join("" if p is None else str(p) for p in parts)
    return '"' + hashlib.sha256(raw.encode()).hexdigest()[:32] + '"'


def _legacy(f: catalog.CatalogField) -> tuple[str | None, str | None]:
    keys = f.legacy.profile_keys
    first = keys[0] if keys else None
    second = keys[1] if len(keys) > 1 and keys[1].startswith(_NOT) else None
    return first, second


def _option_sets(d: matcher.MatchData) -> dict:
    """Only what the local fit check needs: no scores, no discover."""
    sets = {}
    for name, s in d.option_sets.sets.items():
        one: dict = {"share": s.share, "min": s.min}
        if s.labels is not None:
            one["labels"] = sorted(d.set_labels[name])
        else:
            one["labels_start"] = list(s.labels_start or ())
        sets[name] = one
    return {
        "placeholders": sorted(d.placeholders),
        "decline": sorted(d.decline),
        "sets": sets,
        "veto": {k: list(v) for k, v in d.option_sets.veto.items()},
        "veto_fields": {k: list(v) for k, v in d.option_sets.veto_fields.items()},
    }


async def build(db, user_id: uuid.UUID, rows: UserRows | None = None) -> dict:
    """The index itself (contracts/api.md section 3). ``rows`` as ``etag``."""
    d = matcher.data()
    words, custom = rows if rows is not None else await user_rows(db, user_id)
    shared = (
        await db.execute(
            select(ProfileWording.cleaned, ProfileWording.field_key)
            .where(ProfileWording.user_id.is_(None))
            .order_by(
                ProfileWording.people.desc().nulls_last(),
                ProfileWording.updated_at.desc(),
            )
            .limit(SHARED_CAP)
        )
    ).all()
    # Lowest layer first, so a higher one overwrites it: user, shared,
    # catalog, seed (data-model 2.3 step 3). A link that reads its yes/no
    # field's opposite is left out, as the server's exact layers leave it
    # (``matcher.plain_link``): Job Catcher must never fill it at once.
    wordings: dict[str, list[str]] = {}
    for cleaned, key in d.seed.items():
        wordings[cleaned] = [key, "seed_wording"]
    for cleaned, key in catalog.cleaned_examples().items():
        wordings[cleaned] = [key, "catalog_example"]
    for cleaned, key in shared:
        # A shared wording for a field about this company (worked, applied,
        # relatives, referred here) fills only when the question points at
        # this company (spec 085, O3): the server reads the page's wording
        # and company for that, Job Catcher's local match can't.
        if key in d.here_fields:
            continue
        if matcher.list_for_experience(key, cleaned.split()):
            continue  # never a skills list for "experience with X" (085-E)
        if matcher.plain_link(cleaned, key, d):
            wordings[cleaned] = [key, "shared_wording"]
    for _, cleaned, key, _, by in words:
        # Only a link a person made or confirmed (085-E, W2), as the server's
        # own exact layer reads them (``matcher._tables``).
        if (
            store.trusted_link(by)
            and not matcher.list_for_experience(key, cleaned.split())
            and matcher.plain_link(cleaned, key, d)
        ):
            wordings[cleaned] = [key, "user_wording"]
    wordings.pop("", None)

    fields: dict[str, dict] = {}
    for f in catalog.CATALOG.fields:
        first, second = _legacy(f)
        fields[f.id] = {
            "type": f.type,
            "reuse": f.reuse,
            "sensitive": f.sensitive,
            "label": f.label,
            "legacy_key": first,
            "legacy_not_key": second,
            "legacy_keys": list(f.legacy.profile_keys),
        }
    for key, label, type_, reuse, sensitive, merged_into, _ in custom:
        if merged_into:
            continue
        fields[key] = {
            "type": type_,
            "reuse": reuse,
            "sensitive": bool(sensitive),
            "label": label,
            "legacy_key": None,
            "legacy_not_key": None,
            "legacy_keys": [],
        }
    return {
        "version": VERSION,
        "data_version": d.version,
        "catalog_version": catalog.VERSION,
        "wordings": wordings,
        "fields": fields,
        "attest": sorted(d.attest),
        "attest_except": sorted(d.attest_except),
        "type_compat": {
            "types": {k: list(v) for k, v in d.type_compat.types.items()},
            "fields": {k: list(v) for k, v in d.type_compat.fields.items()},
        },
        "option_sets": _option_sets(d),
    }
