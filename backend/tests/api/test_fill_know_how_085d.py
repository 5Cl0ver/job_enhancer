"""Shared know-how (spec 085-D): on which hiring system a kind of box holds
only when typed, learned from everyone's fill records. Off by default; a
hint needs 3 people (accounts a week old) and 60% of held boxes typed; the
owner can block one; and nothing but enums and ids is ever served.
Invented sites and people only."""

import re
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import fill_rules as fill_rules_api
from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.user import User
from app.services import fill_know_how
from app.services.users import create_user

URL = "/v1/fill-rules/know-how"
ADMIN = "/v1/admin/fill-know-how"


@pytest.fixture(autouse=True)
def _fresh_limits():
    fill_rules_api._limiter.reset()
    yield
    fill_rules_api._limiter.reset()


async def _person(db: AsyncSession, days_old: int = 30) -> User:
    u = await create_user(db, email=f"filler-{uuid.uuid4().hex[:8]}@test.dev")
    u.created_at = datetime.now(UTC) - timedelta(days=days_old)
    await db.commit()
    return u


async def _record(
    db: AsyncSession,
    user: User,
    boxes: list[dict],
    *,
    system: str = "workday",
    host: str = "acme.wd5.myworkdayjobs.example",
    days_ago: int = 1,
) -> None:
    r = FillRecord(
        user_id=user.id,
        install_id="install-" + uuid.uuid4().hex[:8],
        client_record_id="rec-" + uuid.uuid4().hex,
        version="0.84.0",
        system=system,
        host=host,
        created_at=datetime.now(UTC) - timedelta(days=days_ago),
    )
    r.boxes = [
        FillBoxOutcome(
            position=i,
            meaning=b.get("meaning", "city"),
            widget=b.get("widget", "text"),
            source="profile",
            outcome=b.get("outcome", "verified"),
            method=b.get("method"),
            driver=b.get("driver"),
        )
        for i, b in enumerate(boxes)
    ]
    db.add(r)
    await db.commit()


async def _typed_by(db: AsyncSession, people: int, **kw) -> list[User]:
    out = []
    for _ in range(people):
        u = await _person(db)
        await _record(db, u, [{"method": "typed"}, {"method": "typed"}], **kw)
        out.append(u)
    return out


async def _on(admin_client: AsyncClient, blocked: list[str] | None = None):
    body: dict = {"enabled": True}
    if blocked is not None:
        body["blocked"] = blocked
    r = await admin_client.put(ADMIN, json=body)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.asyncio
async def test_off_by_default_serves_nothing_even_with_enough_people(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _typed_by(db_session, 4)
    r = await admin_client.get(URL)
    assert r.status_code == 200
    assert r.json() == {"enabled": False, "hints": []}
    # The Admin view says it would serve it, and that the switch is off.
    view = (await admin_client.get(ADMIN)).json()
    assert view["enabled"] is False
    assert [h["key"] for h in view["hints"] if h["served"]] == ["workday:text:-"]


@pytest.mark.asyncio
async def test_three_people_typing_make_a_hint_two_do_not(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _on(admin_client)
    await _typed_by(db_session, 2)
    assert (await admin_client.get(URL)).json()["hints"] == []
    await _typed_by(db_session, 1)
    assert (await admin_client.get(URL)).json() == {
        "enabled": True,
        "hints": [
            {"system": "workday", "widget": "text", "driver": None, "start": "typed"}
        ],
    }


@pytest.mark.asyncio
async def test_new_or_deleted_accounts_and_old_records_do_not_count(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _on(admin_client)
    await _typed_by(db_session, 2)
    fresh = await _person(db_session, days_old=1)
    await _record(db_session, fresh, [{"method": "typed"}])
    gone = await _person(db_session)
    gone.deleted_at = datetime.now(UTC)
    await db_session.commit()
    await _record(db_session, gone, [{"method": "typed"}])
    late = await _person(db_session)
    await _record(db_session, late, [{"method": "typed"}], days_ago=40)
    assert (await admin_client.get(URL)).json()["hints"] == []


@pytest.mark.asyncio
async def test_a_kind_of_box_that_mostly_holds_when_set_gets_no_hint(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _on(admin_client)
    await _typed_by(db_session, 3)  # 6 typed
    other = await _person(db_session)
    await _record(db_session, other, [{"method": "set"}] * 5)  # 6 / 11 typed: under 60%
    view = (await admin_client.get(ADMIN)).json()
    (h,) = view["hints"]
    assert (h["held"], h["typed"], h["served"], h["why"]) == (11, 6, False, "set_holds")
    assert (await admin_client.get(URL)).json()["hints"] == []


@pytest.mark.asyncio
async def test_trusted_lists_generic_and_unheld_boxes_are_never_a_hint(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _on(admin_client)
    for _ in range(3):
        u = await _person(db_session)
        # Chrome's own keys need the user's "Allow typing": never a start.
        await _record(db_session, u, [{"method": "trusted"}] * 2)
        # A list (combobox) is not a typed box.
        await _record(
            db_session,
            u,
            [{"method": "typed", "widget": "combobox", "driver": "workday_list"}],
        )
        # Every unknown site is "generic": never one hint for all of them.
        await _record(
            db_session,
            u,
            [{"method": "typed"}],
            system="generic",
            host="careers.example",
        )
        # A box that didn't hold says nothing about what works.
        await _record(
            db_session,
            u,
            [{"method": None, "outcome": "did_not_stick"}],
            system="greenhouse",
        )
    assert (await admin_client.get(URL)).json()["hints"] == []


@pytest.mark.asyncio
async def test_the_owner_blocks_one_hint_and_the_etag_moves(
    admin_client: AsyncClient, db_session: AsyncSession
):
    await _on(admin_client)
    await _typed_by(db_session, 3)
    await _typed_by(db_session, 3, system="icims", host="careers-acme.icims.example")
    first = await admin_client.get(URL)
    assert [h["system"] for h in first.json()["hints"]] == ["icims", "workday"]
    etag = first.headers["etag"]
    assert (
        await admin_client.get(URL, headers={"If-None-Match": etag})
    ).status_code == 304
    view = await _on(admin_client, blocked=["icims:text:-"])
    assert view["blocked"] == ["icims:text:-"]
    again = await admin_client.get(URL)
    assert [h["system"] for h in again.json()["hints"]] == ["workday"]
    assert again.headers["etag"] != etag
    # Off again: nothing, at once.
    await admin_client.put(ADMIN, json={"enabled": False})
    assert (await admin_client.get(URL)).json() == {"enabled": False, "hints": []}


@pytest.mark.asyncio
async def test_nothing_but_enums_and_ids_leaves_the_server(
    admin_client: AsyncClient, db_session: AsyncSession
):
    """Seeded with a host, a meaning and an install that look like data: none
    of them is in the served body or the Admin view."""
    await _on(admin_client)
    for _ in range(3):
        u = await _person(db_session)
        await _record(
            db_session,
            u,
            [{"method": "typed", "meaning": "preferred_name", "driver": "react_select"}]
            * 2,
            host="secret-company-name.wd1.myworkdayjobs.example",
        )
    r = await admin_client.get(URL)
    body = r.json()
    assert set(body) == {"enabled", "hints"}
    assert body["hints"], "expected one hint"
    for h in body["hints"]:
        assert set(h) == {"system", "widget", "driver", "start"}
        assert h["system"] in {s for s in fill_know_how._systems()}
        assert h["widget"] in fill_know_how.WIDGETS
        assert h["driver"] is None or re.fullmatch(r"[a-z][a-z0-9_]{0,23}", h["driver"])
        assert h["start"] == "typed"
    view = (await admin_client.get(ADMIN)).json()
    for text in (r.text, str(view)):
        for leak in (
            "secret-company-name",
            "preferred_name",
            "install-",
            "filler-",
            "@test.dev",
        ):
            assert leak not in text
    for h in view["hints"]:
        assert set(h) == {
            "key",
            "system",
            "widget",
            "driver",
            "held",
            "typed",
            "people",
            "share",
            "served",
            "why",
        }


@pytest.mark.asyncio
async def test_admin_only(client: AsyncClient):
    assert (await client.get(ADMIN)).status_code == 403
    assert (await client.put(ADMIN, json={"enabled": True})).status_code == 403


@pytest.mark.asyncio
async def test_a_blocked_key_that_is_not_a_key_is_refused(admin_client: AsyncClient):
    r = await admin_client.put(
        ADMIN, json={"enabled": True, "blocked": ["acme.example.com/apply"]}
    )
    assert r.status_code == 422
