"""POST /v1/profile/resolve's rules part as a stdin and stdout process, for
Job Catcher's browser tests (spec 084, T030). Not product code.

    python -I backend/tests/support/matcher_stub.py <applicant.json>

One request body per line in (``ResolveIn``), one reply per line out, in
the route's own shape (``{matches, ai, data_version}``). ``RulesMatcher``
decides with no database: the applicant has no wordings of their own, no
shared wordings and no custom fields; their answers carry the catalog's
legacy keys, as 083's import gives them. Answers come only for ``fill`` and
``check``, never an unconfirmed sensitive one, never a job-scoped one (the
tests have no saved job), never under ``negate`` for a caller with no kind:
the route's step 12. The AI is always ``off``.

The applicant is ``extension/e2e/support/applicant-084.json`` (invented).
The fake API runs this only with ``REAL_RESOLVE=update`` and keeps what it
says in ``extension/test/real/resolve_084.json``; CI replays that file and
needs no Python. ``tests/test_matcher_stub.py`` holds it to the contract.
"""

import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import app.models  # noqa: E402, F401  (the models first: profile.models needs them)
from app.profile import catalog, matcher  # noqa: E402
from app.profile.interfaces import Question  # noqa: E402
from app.profile.matcher import RulesMatcher, _Tables  # noqa: E402
from app.schemas.profile import ResolveIn  # noqa: E402

ANSWERED = ("fill", "check")


class ApplicantMatcher(RulesMatcher):
    """``RulesMatcher`` with the applicant's tables in place of the database."""

    def __init__(self, fields: dict):
        super().__init__()
        by_legacy: dict[str, str] = {}
        for key, entry in fields.items():
            f = catalog.field(key)
            if f is None or entry.get("source") == "derived":
                continue
            for k in f.legacy.profile_keys:
                by_legacy.setdefault(k, key)
        self._t = _Tables({}, {}, by_legacy, {})

    async def _tables(self, db, user_id):
        return self._t


def _answer(key: str, entry: dict) -> dict:
    """083's ``AnswerOut``, as the route sends it."""
    return {
        "id": None,
        "field_key": key,
        "value": entry.get("value"),
        "value_text": entry.get("value_text"),
        "source": entry.get("source", "you"),
        "confirmed": bool(entry.get("confirmed")),
        "scope": entry.get("scope", "everywhere"),
        "company_key": entry.get("company_key"),
        "saved_job_id": None,
        "needs_look": None,
        "last_used_at": None,
        "use_count": 0,
        "updated_at": None,
    }


async def reply(body: dict, fields: dict, rules: ApplicantMatcher) -> dict:
    req = ResolveIn.model_validate(body)
    questions = [
        Question(
            id=q.id,
            text=q.text,
            options=tuple(q.options or ()),
            site=q.site,
            kind=q.kind,
            attrs=q.attrs.model_dump(exclude_none=True) if q.attrs else {},
            system=q.system,
            company=req.company,
        )
        for q in req.questions
    ]
    matches = await rules.match(None, None, questions)
    out = []
    for m, q in zip(matches, req.questions, strict=True):
        entry = fields.get(m.field_key) if m.decision in ANSWERED else None
        f = catalog.field(m.field_key) if entry else None
        if entry and (
            entry.get("scope") == "job"
            or (f is not None and f.sensitive and not entry.get("confirmed"))
            or (m.transform and q.kind is None)
        ):
            entry = None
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
                "answer": _answer(m.field_key, entry) if entry else None,
            }
        )
    return {"matches": out, "ai": "off", "data_version": matcher.data().version}


async def main(path: str) -> None:
    fields = json.loads(Path(path).read_text("utf-8"))["fields"]
    rules = ApplicantMatcher(fields)
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            out = await reply(json.loads(line), fields, rules)
        except Exception:  # a strange line never ends the process
            out = {"error": "bad request"}
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    asyncio.run(main(sys.argv[1]))
