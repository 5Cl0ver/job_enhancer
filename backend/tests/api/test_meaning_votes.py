"""Shared meaning votes (072 D4): people say which profile answer a question
asked for, as hashes only; a meaning reaches the rule map only when enough
people agree, nobody reads it another way, and few changed it. Invented
hashes and people only."""

import hashlib
import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import fill_rules as fill_rules_api
from app.main import app
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models.meaning_vote import MeaningVote
from app.models.user import User
from app.services.fill_rules import service as svc
from app.services.fill_rules import votes
from app.services.users import create_user

URL = "/v1/fill-rules/votes"
LABEL = hashlib.sha256(b"where can we find samples of your code").hexdigest()
OTHER = hashlib.sha256(b"what is your favourite colour").hexdigest()


@pytest.fixture(autouse=True)
def _fresh_limits():
    fill_rules_api._limiter.reset()
    yield
    fill_rules_api._limiter.reset()


def _vote(**over) -> dict:
    return {
        "system": "ashby",
        "label_sha": LABEL,
        "options_sha": "",
        "kind": "text",
        "meaning": "github_url",
        "polarity": 1,
    } | over


async def _person(db: AsyncSession, n: int, days_old: int = 30) -> User:
    u = await create_user(db, email=f"voter{n}-{uuid.uuid4().hex[:6]}@test.dev")
    u.created_at = datetime.now(UTC) - timedelta(days=days_old)
    await db.commit()
    return u


async def _send(client: AsyncClient, user: User, *vs: dict):
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_user_or_pass] = lambda: user
    return await client.post(URL, json={"votes": list(vs)})


async def _served(client: AsyncClient) -> list[dict]:
    return (await client.get("/v1/fill-rules")).json()["votes"]


@pytest.mark.asyncio
async def test_two_people_are_not_enough_three_are(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(3)]
    for p in people[:2]:
        r = await _send(client, p, _vote())
        assert r.status_code == 200, r.text
        assert r.json() == {"kept": 1}
    assert await _served(client) == []
    before = (await client.get("/v1/fill-rules")).headers["etag"]
    await _send(client, people[2], _vote())
    served = await _served(client)
    assert served == [
        {
            "system": "ashby",
            "label_sha": LABEL,
            "options_sha": "",
            "kind": "text",
            "meaning": "github_url",
        }
    ]
    # The map changed: its ETag (and so the bundle's) with it.
    assert (await client.get("/v1/fill-rules")).headers["etag"] != before


@pytest.mark.asyncio
async def test_new_accounts_do_not_count(client: AsyncClient, db_session: AsyncSession):
    for i in range(3):
        await _send(client, await _person(db_session, i, days_old=2), _vote())
    assert await _served(client) == []


@pytest.mark.asyncio
async def test_the_same_person_counts_once(
    client: AsyncClient, db_session: AsyncSession
):
    p = await _person(db_session, 0)
    for _ in range(3):
        await _send(client, p, _vote())
    assert len((await db_session.scalars(select(MeaningVote))).all()) == 1
    assert await _served(client) == []


@pytest.mark.parametrize(
    "meaning",
    ["authorized_to_work", "requires_sponsorship", "desired_salary", "citizen"],
)
@pytest.mark.asyncio
async def test_a_guarded_meaning_is_refused(
    client: AsyncClient, db_session: AsyncSession, meaning: str
):
    r = await _send(client, await _person(db_session, 0), _vote(meaning=meaning))
    assert r.status_code == 422


@pytest.mark.parametrize(
    "bad",
    [
        {"question": "Where can we find samples of your code?"},
        {"answer": "https://github.example/wren"},
        {"label_sha": "where can we find samples of your code"},
        {"options_sha": "Yes|No"},
        {"polarity": 2},
        {"system": "Ashby HQ"},
    ],
)
@pytest.mark.asyncio
async def test_only_hashes_and_ids_are_taken(
    client: AsyncClient, db_session: AsyncSession, bad: dict
):
    r = await _send(client, await _person(db_session, 0), _vote(**bad))
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_at_most_fifty_a_call_and_a_daily_cap(
    client: AsyncClient, db_session: AsyncSession
):
    p = await _person(db_session, 0)
    many = [_vote(label_sha=f"{i:064x}") for i in range(51)]
    assert (await _send(client, p, *many)).status_code == 422
    for _ in range(votes.DAILY_CALLS):
        assert (await _send(client, p, _vote())).status_code == 200
    assert (await _send(client, p, _vote())).status_code == 429


@pytest.mark.asyncio
async def test_a_question_read_two_ways_is_never_served(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(5)]
    for p in people[:3]:
        await _send(client, p, _vote())
    assert len(await _served(client)) == 1
    for p in people[3:]:
        await _send(client, p, _vote(meaning="portfolio_url"))
    assert await _served(client) == []


@pytest.mark.asyncio
async def test_changed_too_often_is_not_served(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(5)]
    for p in people[:3]:
        await _send(client, p, _vote())
    for p in people[3:]:
        await _send(client, p, _vote(polarity=-1))
    assert await _served(client) == []


@pytest.mark.asyncio
async def test_one_account_saying_no_cannot_keep_a_meaning_out(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(4)]
    for p in people[:3]:
        await _send(client, p, _vote())
    # 1 of 4 changed it (25%), but it takes 2 different people.
    await _send(client, people[3], _vote(polarity=-1))
    assert [v["meaning"] for v in await _served(client)] == ["github_url"]


@pytest.mark.asyncio
async def test_one_voter_cannot_change_the_served_kind(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(4)]
    for p in people[:3]:
        await _send(client, p, _vote())
    # A fourth person's vote for another kind of box counts on its own.
    await _send(client, people[3], _vote(kind="textarea"))
    served = await _served(client)
    assert [(v["kind"], v["meaning"]) for v in served] == [("text", "github_url")]
    # The same person may say so for both kinds of box.
    await _send(client, people[0], _vote(kind="textarea"))
    rows = (
        await db_session.scalars(
            select(MeaningVote).where(MeaningVote.user_id == people[0].id)
        )
    ).all()
    assert sorted(r.kind for r in rows) == ["text", "textarea"]


@pytest.mark.asyncio
async def test_a_deleted_account_takes_its_vote_with_it(
    client: AsyncClient, db_session: AsyncSession
):
    people = [await _person(db_session, i) for i in range(3)]
    for p in people:
        await _send(client, p, _vote())
    assert len(await _served(client)) == 1
    app.dependency_overrides[get_current_user] = lambda: people[0]
    r = await client.delete("/v1/users/me")
    assert r.status_code in (200, 204), r.text
    # Its votes are gone at once (not after the grace), so the meaning is demoted.
    assert await _served(client) == []
    left = (await db_session.scalars(select(MeaningVote))).all()
    assert {v.user_id for v in left} == {people[1].id, people[2].id}


@pytest.mark.asyncio
async def test_the_owner_sees_counts_and_can_block(
    admin_client: AsyncClient, db_session: AsyncSession, admin_user: User
):
    people = [await _person(db_session, i) for i in range(3)]
    for p in people:
        await _send(admin_client, p, _vote())
    await _send(admin_client, people[0], _vote(label_sha=OTHER, meaning="city"))
    app.dependency_overrides[get_current_user] = lambda: admin_user
    view = (await admin_client.get("/v1/admin/fill-rules")).json()
    assert [(v["meaning"], v["yes"], v["promoted"]) for v in view["votes"]] == [
        ("github_url", 3, True),
        ("city", 1, False),
    ]
    assert view["votes"][1]["why"] == "too_few"
    # Never who: no person's id anywhere in what the owner sees.
    text = json.dumps(view)
    for p in people:
        assert str(p.id) not in text and p.email not in text
    key = view["votes"][0]["key"]
    r = await admin_client.put(
        "/v1/admin/fill-rules",
        json={"enabled": True, "disabled_ids": [], "blocked_votes": [key]},
    )
    assert r.status_code == 200, r.text
    assert r.json()["votes"][0]["why"] == "blocked"
    assert await _served(admin_client) == []
    # A switch change without blocked_votes keeps the blocks.
    await admin_client.put(
        "/v1/admin/fill-rules", json={"enabled": True, "disabled_ids": []}
    )
    assert (await svc.setting(db_session))["blocked_votes"] == [key]


@pytest.mark.asyncio
async def test_the_export_has_ones_own_votes_without_who(
    client: AsyncClient, db_session: AsyncSession, test_user: User
):
    test_user.created_at = datetime.now(UTC) - timedelta(days=30)
    await db_session.commit()
    await _send(client, test_user, _vote())
    app.dependency_overrides[get_current_user] = lambda: test_user
    body = (await client.get("/v1/users/me/export")).json()
    assert body["meaning_votes"] == [
        {
            "system": "ashby",
            "label_sha": LABEL,
            "options_sha": "",
            "kind": "text",
            "meaning": "github_url",
            "polarity": 1,
            "created_at": body["meaning_votes"][0]["created_at"],
        }
    ]


@pytest.mark.parametrize(
    "system", ["greenhouse", "workday", "lever", "trinet_hire", "generic"]
)
@pytest.mark.asyncio
async def test_votes_from_every_known_system_are_taken(
    client: AsyncClient, db_session: AsyncSession, system: str
):
    r = await _send(client, await _person(db_session, 0), _vote(system=system))
    assert r.status_code == 200, r.text


@pytest.mark.asyncio
async def test_a_vote_from_an_unknown_system_is_refused(
    client: AsyncClient, db_session: AsyncSession
):
    r = await _send(client, await _person(db_session, 0), _vote(system="madeup_ats"))
    assert r.status_code == 422


def test_the_maps_systems_are_job_catchers_systems():
    """rules.json's systems are exactly the applicant systems Job Catcher can
    name (extension/src/autofill/hosts.js APPLICANT_HOSTS, as fillRecord.js
    systemOf makes their ids), so the map, the vote check and the extension
    never drift apart."""
    import re
    from pathlib import Path

    hosts = (
        Path(__file__).resolve().parents[3] / "extension/src/autofill/hosts.js"
    ).read_text(encoding="utf-8")
    block = hosts[hosts.index("export const APPLICANT_HOSTS") :]
    block = block[: block.index("];")]
    names = re.findall(r'name: "([^"]+)"', block)
    assert names, "no APPLICANT_HOSTS names found"
    ids = {re.sub(r"[^a-z0-9]+", "_", n.lower()).strip("_") for n in names}
    assert {s.id for s in svc.curated().systems} == ids


def test_a_served_vote_must_name_a_known_system():
    from pydantic import ValidationError

    from app.services.fill_rules.schema import RuleMap

    base = svc.curated().body()
    vote = {k: v for k, v in _vote(system="madeup_ats").items() if k != "polarity"}
    with pytest.raises(ValidationError):
        RuleMap.model_validate({**base, "votes": [vote]})
    RuleMap.model_validate({**base, "votes": [{**vote, "system": "generic"}]})
    RuleMap.model_validate({**base, "votes": [{**vote, "system": "lever"}]})
