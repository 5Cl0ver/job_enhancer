"""Job Catcher's copy of the match index (spec 084, T023).

``extension/test/fixtures/match-index.json`` is the index this server builds
for a user with no wordings and no custom fields, plus, for each match
vector that brings its own or shared wordings, the wordings those rows add
and the custom fields they link to (``vectors``). Job Catcher's local match
(``profile/match.js``) is tested against it, so the JavaScript side reads
exactly what the server sends.

When the matcher's data or the catalog changes, the copy goes stale and this
test fails. Rebuild it with ``UPDATE_MATCH_INDEX=1`` and run the extension's
``test/profile-match.spec.js`` again. Never edit the copy by hand.
"""

import json
import os
import uuid
from pathlib import Path

from sqlalchemy import delete

from app.profile import catalog, match_index
from app.profile.clean import clean_question
from app.profile.models import ProfileCustomField, ProfileWording

HERE = Path(__file__).parent
COPY = HERE.parents[1] / "extension" / "test" / "fixtures" / "match-index.json"
VECTORS = json.loads((HERE / "data" / "match_vectors.json").read_text("utf-8"))[
    "vectors"
]


def _row(user_id, text, key, linked_by) -> ProfileWording:
    return ProfileWording(
        id=uuid.uuid4(),
        user_id=user_id,
        cleaned=clean_question(text),
        original=text,
        field_key=key,
        linked_by=linked_by,
        from_form=True,
        people=3 if user_id is None else None,
    )


async def _copy(db, user_id) -> dict:
    base = await match_index.build(db, user_id)
    per: dict[str, dict] = {}
    for v in VECTORS:
        mine = v.get("user_wordings") or {}
        shared = v.get("shared_wordings") or {}
        if not mine and not shared:
            continue
        rows = [_row(user_id, t, k, "you") for t, k in mine.items()]
        rows += [_row(None, t, k, "shared") for t, k in shared.items()]
        # A wording linked to a custom field: the field exists, as it always
        # does for a real user.
        custom = [
            ProfileCustomField(
                user_id=user_id,
                key=k,
                label=t,
                type="text",
                reuse="everywhere",
                created_from="form",
            )
            for t, k in {**shared, **mine}.items()
            if k.startswith(catalog.CUSTOM_PREFIX)
        ]
        db.add_all([*rows, *custom])
        await db.flush()
        idx = await match_index.build(db, user_id)
        per[v["id"]] = {
            name: {k: x for k, x in idx[name].items() if base[name].get(k) != x}
            for name in ("wordings", "fields")
        }
        await db.execute(
            delete(ProfileWording).where(ProfileWording.id.in_([r.id for r in rows]))
        )
        await db.execute(
            delete(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
        )
        await db.flush()
    return {"index": base, "vectors": per}


async def test_the_extension_copy_is_todays_index(db_session, test_user):
    fresh = await _copy(db_session, test_user.id)
    if os.environ.get("UPDATE_MATCH_INDEX") == "1":
        text = json.dumps(fresh, ensure_ascii=False, indent=1, sort_keys=True)
        COPY.write_bytes((text + "\n").encode("utf-8"))  # LF on every machine
    assert json.loads(COPY.read_text("utf-8")) == fresh, (
        "extension/test/fixtures/match-index.json is stale: rebuild it with "
        "UPDATE_MATCH_INDEX=1 (see this file's docstring)"
    )


async def test_the_copy_holds_no_value():
    text = COPY.read_text("utf-8")
    assert '"value"' not in text and '"answer"' not in text
