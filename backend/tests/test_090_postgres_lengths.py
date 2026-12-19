"""Spec 090: what Postgres would refuse, caught on SQLite.

The local Postgres run (Alex, a normal pre-088 account) found that teaching a
work-rights answer on a form answered 500: the store marks it
``needs_look = "unconfirmed_sensitive"`` (21 characters) in a ``String(20)``
column. SQLite never checks a length, so every test passed. conftest's
``postgres_lengths`` now checks every flush in every test the way Postgres
does; this file teaches the sensitive answers that hit it.
"""

from __future__ import annotations

import pytest

from app.profile import migrate
from app.profile.models import ProfileAnswer


def test_needs_look_column_fits_every_mark():
    """Every ``needs_look`` mark the store writes fits its column."""
    width = ProfileAnswer.__table__.c.needs_look.type.length
    for mark in ("import_clash", "unconfirmed_sensitive", "no_match", "stale"):
        assert len(mark) <= width, mark


@pytest.mark.asyncio
async def test_typed_work_rights_answer_saves(client, db_session, test_user):
    """A work-rights answer typed on a form saves (waiting for the tap), and
    the batch it came in is not lost."""
    await migrate.run_user(db_session, test_user, "apply")
    await db_session.commit()
    items = [
        {
            "wording": "Desired salary",
            "kind": "text",
            "value": "75,000",
            "widget": "text",
        },
        {
            "wording": "Are you legally authorized to work in the United States?",
            "kind": "radio",
            "options": ["Yes", "No"],
            "value": "Yes",
            "widget": "radio",
        },
        {
            "wording": "Are you a U.S. citizen?",
            "kind": "radio",
            "options": ["Yes", "No"],
            "value": "Yes",
            "widget": "radio",
        },
    ]
    r = await client.post(
        "/v1/profile/form-answers",
        json={"site": "canopy.bamboohr.com", "items": items},
    )
    assert r.status_code == 200, r.text
    assert all("error" not in x for x in r.json()["results"]), r.json()
