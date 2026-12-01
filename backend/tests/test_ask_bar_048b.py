"""The Ask bar's "what needs me?" route (spec 048 B): the ``needs_you``
action over HTTP, for the user's own app session only.

Invented people and companies only; no real database, no live sites.
"""

from jose import jwt

from app.services import actions
from app.services.actions.base import Ctx
from tests.test_apply_driver_045 import _job


def _token(**claims) -> str:
    return jwt.encode({"email": "user@test.dev", **claims}, "k", algorithm="HS256")


APP_SESSION = {"Authorization": f"Bearer {_token(session_id='s-1')}"}


async def test_needs_you_route_lists_what_waits(client, db_session, test_user):
    client.headers.update(APP_SESSION)
    r = await client.get("/v1/actions/needs-you")
    assert r.status_code == 200, r.text
    assert r.json() == {"count": 0, "items": []}

    sj = await _job(db_session, test_user)
    ai = Ctx(db=db_session, user=test_user, via="ai")
    asked = await actions.call(ai, "mark_applied", {"job_id": str(sj.id)})
    await db_session.commit()

    got = (await client.get("/v1/actions/needs-you")).json()
    assert got["count"] == 1
    item = got["items"][0]
    assert item["kind"] == "confirm"
    assert item["confirm_id"] == asked["confirm_id"]
    assert "Northwind Labs" in item["title"]


async def test_needs_you_route_is_the_app_sessions_only(client):
    # A connector's token (an OAuth client) is refused, and so is no token.
    client.headers.update(
        {"Authorization": f"Bearer {_token(session_id='s-1', client_id='ai')}"}
    )
    assert (await client.get("/v1/actions/needs-you")).status_code == 403
    del client.headers["Authorization"]
    assert (await client.get("/v1/actions/needs-you")).status_code == 403
