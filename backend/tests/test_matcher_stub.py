"""The matcher stub Job Catcher's browser tests record from (spec 084, T030).

``tests/support/matcher_stub.py`` is a stdin and stdout process: one
``POST /v1/profile/resolve`` body per line in, one reply per line out, made
by ``RulesMatcher`` with the browser tests' invented applicant
(``extension/e2e/support/applicant-084.json``) and no database. The fake API
(``extension/e2e/support/fake-api.js``) runs it only with
``REAL_RESOLVE=update`` and writes what it says to
``extension/test/real/resolve_084.json``; CI replays that file.

These tests hold it to the server's own contract: the request goes through
``ResolveIn``, answers come only for ``fill`` and ``check``, an unconfirmed
sensitive answer is never handed out, the AI is always ``off``.
"""

import json
import subprocess
import sys
from pathlib import Path

from app.profile import matcher

HERE = Path(__file__).parent
STUB = HERE / "support" / "matcher_stub.py"
EXTENSION = HERE.parents[1] / "extension"
APPLICANT = EXTENSION / "e2e" / "support" / "applicant-084.json"
RECORDING = EXTENSION / "test" / "real" / "resolve_084.json"


def _ask(*bodies: dict, applicant: Path = APPLICANT) -> list[dict]:
    out = subprocess.run(
        [sys.executable, "-I", str(STUB), str(applicant)],
        input="".join(json.dumps(b) + "\n" for b in bodies),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
        check=True,
    )
    return [json.loads(line) for line in out.stdout.splitlines() if line.strip()]


def _q(qid: str, text: str, kind: str = "text", options=None, **more) -> dict:
    return {"id": qid, "text": text, "kind": kind, "options": options or [], **more}


def test_one_reply_per_request_line_in_the_servers_shape():
    replies = _ask(
        {"questions": [_q("a", "First name")], "company": "Larkspur", "ai": True},
        {"questions": [_q("b", "Shoe size")], "ai": False},
    )
    assert len(replies) == 2
    first = replies[0]
    assert set(first) == {"matches", "ai", "data_version"}
    assert first["ai"] == "off"
    assert first["data_version"] == matcher.data().version
    (m,) = first["matches"]
    assert set(m) == {
        "id",
        "field_key",
        "layer",
        "score",
        "decision",
        "transform",
        "runner_up",
        "ai",
        "answer",
    }
    assert (m["id"], m["field_key"], m["decision"]) == (
        "a",
        "contact.first_name",
        "fill",
    )
    assert m["answer"]["value"] == "Wren"
    assert m["answer"]["field_key"] == "contact.first_name"
    (other,) = replies[1]["matches"]
    assert other["decision"] == "fallback"
    assert other["answer"] is None


def test_answers_only_for_fill_and_check_and_never_an_unconfirmed_sensitive_one(
    tmp_path,
):
    who = json.loads(APPLICANT.read_text("utf-8"))
    who["fields"]["auth.sponsorship"]["confirmed"] = False
    unconfirmed = tmp_path / "applicant.json"
    unconfirmed.write_text(json.dumps(who), "utf-8")
    yes_no = ["Yes", "No"]
    body = {
        "questions": [
            _q(
                "s",
                "Will you now or in the future require visa sponsorship?",
                "radio",
                yes_no,
            ),
            _q("n", "Are you under 18?", "radio", yes_no),
            _q("x", "I certify that the above is true", "checkbox", ["I certify"]),
        ],
        "company": "Larkspur",
    }
    (plain,) = _ask(body)
    (held,) = _ask(body, applicant=unconfirmed)
    by = {m["id"]: m for m in plain["matches"]}
    assert by["s"]["field_key"] == "auth.sponsorship"
    assert by["s"]["answer"]["value"] is False
    # The same match, but the answer stays home until the user confirms it.
    assert {m["id"]: m["answer"] for m in held["matches"]}["s"] is None
    # No answer for the applicant's over 18: the stub never invents one.
    assert by["n"]["answer"] is None
    assert by["x"]["decision"] == "never"
    assert by["x"]["answer"] is None


def test_the_real_pages_recording_is_current():
    """Every answer ``extension/test/real/resolve_084.json`` replays is what
    the rules say today: a change to the matcher's data or the applicant
    shows here, not as a silent difference in the browser tests."""
    rec = json.loads(RECORDING.read_text("utf-8"))
    assert rec["data_version"] == matcher.data().version, (
        "resolve_084.json was made with other matcher data: run "
        "REAL_RESOLVE=update npx playwright test e2e/real-pages.spec.js"
    )
    entries = list(rec["answers"].values())
    assert entries
    bodies = [
        {
            "questions": [{"id": f"r{n}", **e["question"]}],
            "company": e["company"],
            "ai": False,
        }
        for n, e in enumerate(entries)
    ]
    for e, got in zip(entries, _ask(*bodies), strict=True):
        (m,) = got["matches"]
        m.pop("id")
        assert m == e["match"], e["question"]["text"]


def test_a_strange_line_gets_an_error_reply_and_the_next_one_still_answers():
    out = subprocess.run(
        [sys.executable, "-I", str(STUB), str(APPLICANT)],
        input='not json\n{"questions": [{"id": "e", "text": "Email"}]}\n',
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
        check=True,
    )
    bad, good = [json.loads(line) for line in out.stdout.splitlines()]
    assert bad == {"error": "bad request"}
    assert good["matches"][0]["field_key"] == "contact.email"
