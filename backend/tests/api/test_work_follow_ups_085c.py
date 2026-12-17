"""Answers kept per past job (spec 085 part C): "Reason for leaving",
"Supervisor", "Supervisor's phone", "May we contact?". One row per job of
the user's (an opaque key Job Catcher makes from the résumé's job), only
ever the user's own, never mixed into the custom answers. Invented data."""

import logging

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.custom_answer import CustomAnswer
from app.models.work_follow_up import WorkFollowUp
from app.services.users import create_user

pytestmark = pytest.mark.asyncio

URL = "/v1/autofill/work-follow-ups"
KEY = "kelso labs|data analyst|2021"


async def _put(client, key=KEY, label="Data Analyst at Kelso Labs", **answers):
    return await client.put(
        URL, json={"job_key": key, "job_label": label, "answers": answers}
    )


async def test_answers_are_kept_and_merged_per_job(client: AsyncClient, db_session):
    r = await _put(client, reason_leaving="Moved to Portland")
    assert r.status_code == 200
    assert r.json()["answers"] == {"reason_leaving": "Moved to Portland"}
    # A second question for the same job joins the first; a new answer replaces.
    await _put(client, may_contact="Yes")
    r = await _put(client, reason_leaving="Contract ended")
    assert r.json()["answers"] == {
        "reason_leaving": "Contract ended",
        "may_contact": "Yes",
    }
    # Another job is its own row.
    await _put(
        client,
        key="quillstone|support analyst|2019",
        label="Support Analyst at Quillstone",
        supervisor="Dana Reyes",
    )
    rows = (await client.get(URL)).json()
    assert {x["job_key"]: x["answers"] for x in rows} == {
        KEY: {"reason_leaving": "Contract ended", "may_contact": "Yes"},
        "quillstone|support analyst|2019": {"supervisor": "Dana Reyes"},
    }
    assert {x["job_label"] for x in rows} == {
        "Data Analyst at Kelso Labs",
        "Support Analyst at Quillstone",
    }
    # An empty answer takes that one back.
    r = await _put(client, may_contact="")
    assert r.json()["answers"] == {"reason_leaving": "Contract ended"}
    # Never a custom answer (those fill any question on any site).
    assert (await db_session.scalars(select(CustomAnswer))).all() == []


@pytest.mark.parametrize(
    "body",
    [
        {"job_key": "", "answers": {"reason_leaving": "x"}},
        {"job_key": "a\nb", "answers": {"reason_leaving": "x"}},
        {"job_key": "k" * 256, "answers": {"reason_leaving": "x"}},
        {"job_key": KEY, "answers": {"reason_leaving": "two\nlines"}},
        {"job_key": KEY, "answers": {"reason_leaving": "x" * 201}},
        {"job_key": KEY, "answers": {"supervisor_phone": "5" * 41}},
        {"job_key": KEY, "answers": {"may_contact": "x" * 101}},
        {"job_key": KEY, "answers": {"salary": "90000"}},
        {"job_key": KEY, "answers": {}},
        {"job_key": KEY, "job_label": "x" * 301, "answers": {"supervisor": "Dana"}},
    ],
)
async def test_bad_input_is_refused(client: AsyncClient, body):
    assert (await client.put(URL, json=body)).status_code == 422


async def test_may_contact_keeps_the_users_own_choice(client: AsyncClient):
    # Only Yes or No used to be accepted, so Job Catcher read "N/A" as "No"
    # (a wrong fill next time). The exact choice is kept as the user made it.
    for choice in ("N/A", "Not applicable", "Prefer not to say", "No"):
        r = await _put(client, may_contact=choice)
        assert r.status_code == 200
        assert r.json()["answers"] == {"may_contact": choice}


async def test_only_my_own_rows(client: AsyncClient, db_session):
    other = await create_user(db_session, email="other@test.dev", name="Other")
    theirs = WorkFollowUp(
        user_id=other.id, job_key=KEY, answers={"supervisor": "Their boss"}
    )
    db_session.add(theirs)
    await db_session.commit()
    # Theirs is invisible, and the same key is a separate row of mine.
    assert (await client.get(URL)).json() == []
    await _put(client, supervisor="My boss")
    assert [x["answers"] for x in (await client.get(URL)).json()] == [
        {"supervisor": "My boss"}
    ]
    await db_session.refresh(theirs)
    assert theirs.answers == {"supervisor": "Their boss"}
    # Theirs can't be deleted by me: not found, and still there.
    assert (await client.delete(f"{URL}/{theirs.id}")).status_code == 404
    assert await db_session.get(WorkFollowUp, theirs.id) is not None


async def test_delete_my_own(client: AsyncClient):
    row = (await _put(client, supervisor="Dana")).json()
    assert (await client.delete(f"{URL}/{row['id']}")).status_code == 204
    assert (await client.get(URL)).json() == []
    assert (await client.delete(f"{URL}/{row['id']}")).status_code == 404


async def test_in_the_export_and_gone_with_the_account(client: AsyncClient, caplog):
    with caplog.at_level(logging.DEBUG):
        await _put(client, supervisor="Dana Reyes", supervisor_phone="555-0100")
    # Never a value in the app's own log lines (the test database driver's
    # debug lines are not the app's).
    ours = " ".join(r.getMessage() for r in caplog.records if r.name.startswith("app"))
    assert "work follow-up saved" in ours
    assert "Dana Reyes" not in ours and "555-0100" not in ours
    export = (await client.get("/v1/users/me/export")).json()
    assert export["work_follow_ups"] == [
        {
            "job_key": KEY,
            "job_label": "Data Analyst at Kelso Labs",
            "answers": {"supervisor": "Dana Reyes", "supervisor_phone": "555-0100"},
            "updated_at": export["work_follow_ups"][0]["updated_at"],
        }
    ]
    # Deleting the account deletes these (Postgres cascades; SQLite tests
    # don't enforce foreign keys, so check the declared rule).
    fk = next(iter(WorkFollowUp.__table__.c.user_id.foreign_keys))
    assert fk.ondelete == "CASCADE"


async def test_needs_sign_in(anon_client: AsyncClient):
    assert (await anon_client.get(URL)).status_code == 401
    assert (
        await anon_client.put(
            URL, json={"job_key": KEY, "answers": {"supervisor": "x"}}
        )
    ).status_code == 401
