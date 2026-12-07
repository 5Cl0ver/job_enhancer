"""Every résumé upload leaves one line in the server's log (spec 055): what
happened, the file's size and type, and the account only as a short hash.
Never a name, a file name or the file itself. Invented files throughout.
"""

import hashlib
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.ai import upload_log


@pytest.fixture
def caplog(caplog):
    """The upload log writes to the server's output itself; listen there too."""
    upload_log.addHandler(caplog.handler)
    yield caplog
    upload_log.removeHandler(caplog.handler)


def _lines(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == upload_log.name]


def _who(user) -> str:
    return hashlib.sha256(str(user.id).encode()).hexdigest()[:10]


async def _post(client, body: bytes, name="pat_example.pdf", mime="application/pdf"):
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(return_value="Pat Example, analyst"),
    ):
        return await client.post("/v1/ai/resumes", files={"file": (name, body, mime)})


async def test_added_then_already_had(client, test_user, caplog):
    body = b"%PDF-1.4 one"
    assert (await _post(client, body)).status_code == 201
    assert (await _post(client, body)).status_code == 201
    who = _who(test_user)
    assert _lines(caplog) == [
        f"resume upload user={who} size={len(body)} type=application/pdf outcome=added",
        f"resume upload user={who} size={len(body)} type=application/pdf outcome=already_had",
    ]


async def test_refused_and_unreadable_files_are_logged(client, caplog):
    res = await _post(client, b"plain words", "notes.txt", "text/plain")
    assert res.status_code == 400
    with patch(
        "app.api.v1.ai.resume_parser.parse_resume",
        new=AsyncMock(side_effect=ValueError("broken")),
    ):
        res = await client.post(
            "/v1/ai/resumes",
            files={"file": ("broken.pdf", b"%PDF-1.4 broken", "application/pdf")},
        )
    assert res.status_code == 400
    lines = _lines(caplog)
    assert lines[0].endswith("type=text/plain outcome=refused")
    assert lines[1].endswith("type=application/pdf outcome=unreadable")


async def test_no_file_name_or_account_id_in_the_line(client, test_user, caplog):
    await _post(client, b"%PDF-1.4 two", "Pat_Example_Resume.pdf")
    (line,) = _lines(caplog)
    assert "Pat_Example" not in line and str(test_user.id) not in line
