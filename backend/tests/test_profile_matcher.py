"""The rules matcher against its specification (spec 084, T004;
data-model section 2; research D46).

``tests/data/match_vectors.json`` is a byte copy of the spec's
``data/match_vectors.json`` (``test_profile_matcher_data`` checks it). Each
case gives a question (wording, box kind, choices, attributes, hiring system,
the page's company, the user's and shared wordings) and what the matcher must
say. Never edit a vector to make this pass: ``tools/proto.py`` settles what
the spec means, and a vector that still looks wrong goes to the owner
(research.md, "Notes from the build").
"""

import json
import uuid
from pathlib import Path

import pytest

from app.profile.clean import clean_question
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher
from app.profile.models import ProfileWording

VECTORS = json.loads(
    (Path(__file__).parent / "data" / "match_vectors.json").read_text("utf-8")
)["vectors"]

# TEMPORARY SCAFFOLD (T004/T005 → removed by the agent that lands T006/T007).
# T005 builds steps 0 to 3 only (attestation, option sets, the fit check and
# the exact tables). The cases whose expected layer comes from a step not
# built yet are expected to fail until then, keyed by the expected layer and
# nothing else, so no case can hide behind this list by id. strict=False lets
# a case that already passes stay green. Delete NOT_BUILT_YET and its use in
# _cases() once steps 4 to 10 land (T006, T007): every vector must then pass
# with no mark at all.
NOT_BUILT_YET = {"attribute", "pattern", "near", "options"}


def _cases():
    for v in VECTORS:
        marks = []
        if v["expect"].get("layer") in NOT_BUILT_YET:
            marks.append(
                pytest.mark.xfail(
                    reason=f"layer {v['expect']['layer']} lands in T006/T007",
                    strict=False,
                )
            )
        yield pytest.param(v, id=v["id"], marks=marks)


async def _wordings(db, user_id, vector) -> None:
    """The case's own and shared wordings, as rows (083's table)."""
    for text, key in (vector.get("user_wordings") or {}).items():
        db.add(_row(user_id, text, key, "you"))
    for text, key in (vector.get("shared_wordings") or {}).items():
        db.add(_row(None, text, key, "shared"))
    await db.flush()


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


def _question(v) -> Question:
    return Question(
        id=v["id"],
        text=v.get("question", ""),
        options=tuple(v.get("options") or ()),
        kind=v.get("kind", "text"),
        attrs=dict(v.get("attrs") or {}),
        system=v.get("system"),
        company=v.get("company"),
    )


@pytest.mark.parametrize("v", _cases())
async def test_vector(db_session, test_user, v):
    await _wordings(db_session, test_user.id, v)
    (m,) = await RulesMatcher().match(db_session, test_user.id, [_question(v)])
    exp = v["expect"]
    got = {
        "field_key": m.field_key,
        "decision": m.decision,
        "layer": m.layer,
        "transform": m.transform,
    }
    # A key missing from ``expect`` is not checked, except that a negation
    # nobody asked for is always wrong (the most harmful fill there is, D28;
    # tools/proto.py checks the same).
    want = {k: exp[k] for k in got if k in exp}
    if got["transform"] is not None:
        want.setdefault("transform", None)
    assert {k: got[k] for k in want} == want, v.get("note", "")


def test_every_vector_is_here():
    assert len(VECTORS) == 112
    assert len({v["id"] for v in VECTORS}) == 112
