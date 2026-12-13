"""Job bots experience (spec 046 E): one-tap rule changes, level words,
skips with a reason and the rules offered after them, "also on", drop facts,
and the run view's per-order progress."""

import uuid

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1 import bots as bots_api
from app.models.resume_track import ResumeTrack
from app.services.bots import engine as bot_engine
from app.services.bots import learn
from tests.api.test_scout_tracks import _other_user
from tests.bots.test_engine import Fake, item


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    bots_api._limiter.reset()
    monkeypatch.setattr(bot_engine, "launch", lambda _run_id: None)


@pytest_asyncio.fixture
async def track(db_session, test_user):
    t = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="IT Support",
        target_titles=["IT Support Specialist"],
        key_skills=["Windows"],
        years=3,
        skip_rules={"exclude": ["Intern"]},
    )
    db_session.add(t)
    await db_session.commit()
    return t


def body(track, **kw):
    return {
        "name": "IT near home",
        "resume_track_id": str(track.id),
        "place": {"text": "Maplecrest, TX", "country": "us"},
        "radius": 25,
        "sources": {"indeed": False, "ziprecruiter": False},
        **kw,
    }


async def _run(client, engine_, bot_id, items):
    run_id = (await client.post(f"/v1/bots/{bot_id}/runs")).json()["id"]
    sessions = async_sessionmaker(bind=engine_, expire_on_commit=False)
    await bot_engine.execute(
        uuid.UUID(run_id),
        sessions=sessions,
        feeds={},
        apis=[Fake("remotive", items)],
        client=httpx.AsyncClient(),
    )
    return run_id


# --------------------------------------------------------------------------- #
# Rules, one tap at a time
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_rule_changes(client, db_session, track):
    bot = (await client.post("/v1/bots", json=body(track))).json()
    assert bot["rules"] == {
        "exclude": [],
        "skip_companies": [],
        "dismissed": [],
        "allow": [],
    }
    url = f"/v1/bots/{bot['id']}/rules"

    r = await client.post(url, json={"kind": "exclude_word", "value": " contract "})
    assert r.status_code == 200, r.text
    assert r.json()["rules"]["exclude"] == ["contract"]
    # The same word again (any case) is kept once.
    r = await client.post(url, json={"kind": "exclude_word", "value": "Contract"})
    assert r.json()["rules"]["exclude"] == ["contract"]

    r = await client.post(url, json={"kind": "skip_company", "value": "Bramble Co"})
    assert r.json()["rules"]["skip_companies"] == ["Bramble Co"]

    r = await client.post(url, json={"kind": "min_pay", "amount": 40000})
    assert r.json()["min_pay"] == {"amount": 40000, "currency": "USD", "period": "year"}
    # 0 = "no minimum for this bot" (049 D): an override, not "use the profile".
    r = await client.post(url, json={"kind": "min_pay", "amount": 0})
    assert r.json()["min_pay"]["amount"] == 0
    assert r.json()["effective"]["min_pay"] is None
    assert r.json()["effective"]["min_pay_from"] == "bot"

    r = await client.post(url, json={"kind": "radius", "amount": 50})
    assert r.json()["radius"] == 50
    r = await client.post(url, json={"kind": "remote", "value": "any"})
    assert r.json()["remote"] == "any"
    r = await client.post(url, json={"kind": "remote", "value": "sometimes"})
    assert r.status_code == 422

    r = await client.post(url, json={"kind": "add_title", "value": "Help Desk Tech"})
    assert r.json()["titles"] == ["IT Support Specialist", "Help Desk Tech"]

    # A level word goes on the résumé type, in one list only.
    r = await client.post(url, json={"kind": "block_level_word", "value": "Lead"})
    assert r.status_code == 200
    r = await client.post(url, json={"kind": "allow_level_word", "value": "lead"})
    await db_session.refresh(track)
    assert track.level_words == {"too_senior": [], "fine": ["lead"]}

    # Removing an excluded word clears it from the bot and the type.
    r = await client.post(url, json={"kind": "unexclude_word", "value": "intern"})
    await db_session.refresh(track)
    assert track.skip_rules["exclude"] == []

    r = await client.post(url, json={"kind": "exclude_word", "value": "  "})
    assert r.status_code == 422
    r = await client.post(url, json={"kind": "min_pay"})
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_rules_are_owner_only(client, db_session, track):
    other = await _other_user(db_session)
    their_track = ResumeTrack(id=uuid.uuid4(), user_id=other.id, name="Nursing")
    db_session.add(their_track)
    await db_session.commit()
    from app.models.bots import Bot

    theirs = Bot(
        id=uuid.uuid4(),
        user_id=other.id,
        name="Theirs",
        resume_track_id=their_track.id,
        titles=[],
        sources={},
        limits={},
        schedule={"mode": "off"},
    )
    db_session.add(theirs)
    await db_session.commit()
    r = await client.post(
        f"/v1/bots/{theirs.id}/rules", json={"kind": "exclude_word", "value": "x"}
    )
    assert r.status_code == 404
    assert (await client.get(f"/v1/bots/{theirs.id}/offers")).status_code == 404


@pytest.mark.asyncio
async def test_level_words_editor(client, track):
    r = await client.patch(
        f"/v1/scout/tracks/{track.id}",
        json={
            "level_words": {
                "too_senior": ["Lead", " Principal ", "lead"],
                "fine": ["Lead", "Staff"],
            }
        },
    )
    assert r.status_code == 200, r.text
    # Tidy, no repeats, and a word in both lists counts as fine.
    assert r.json()["level_words"] == {
        "too_senior": ["Principal"],
        "fine": ["Lead", "Staff"],
    }
    r = await client.patch(
        f"/v1/scout/tracks/{track.id}",
        json={"level_words": {"too_senior": ["x" * 41], "fine": []}},
    )
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_bot_rules_drive_the_run(client, db_session, engine, track):
    bot = (await client.post("/v1/bots", json=body(track))).json()
    url = f"/v1/bots/{bot['id']}/rules"
    await client.post(url, json={"kind": "exclude_word", "value": "contract"})
    await client.post(url, json={"kind": "skip_company", "value": "Bramble Co"})
    run_id = await _run(
        client,
        engine,
        bot["id"],
        [
            item("remotive", 1),
            item("remotive", 2, title="IT Support Specialist (Contract)"),
            item("remotive", 3, company="bramble co"),
        ],
    )
    db_session.expunge_all()
    view = (await client.get(f"/v1/bots/runs/{run_id}")).json()
    assert view["kept"] == 1
    reasons = {d["reason"]: d["count"] for d in view["dropped"]}
    assert reasons == {"excluded": 1, "company_skipped": 1}
    drops = (await client.get(f"/v1/bots/runs/{run_id}/drops")).json()["items"]
    excluded = next(d for d in drops if d["reason"] == "excluded")
    # The rule's facts come along for a one-tap change; nothing else.
    assert excluded["detail"] == {"word": "contract"}
    assert next(d for d in drops if d["reason"] == "company_skipped")["label"] == (
        "A company you skip"
    )


# --------------------------------------------------------------------------- #
# Skips with a reason, and what the bot offers after them
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_skip_reasons_and_offers(client, db_session, engine, track):
    bot = (await client.post("/v1/bots", json=body(track))).json()
    run_id = await _run(
        client,
        engine,
        bot["id"],
        [
            item("remotive", n, title=f"IT Support Specialist {w}")
            for n, w in enumerate(("Contractor", "Temp", "Nights", "Weekend"), 1)
        ],
    )
    db_session.expunge_all()
    found = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    ids = [f["id"] for f in found["items"]]
    assert len(ids) == 4
    assert (await client.get(f"/v1/bots/{bot['id']}/offers")).json() == []

    for fid in ids[:3]:
        r = await client.post(
            f"/v1/scout/findings/{fid}/pass", json={"reason": "contract"}
        )
        assert r.status_code == 200, r.text
        assert r.json()["skip_reason"] == "contract"
    # A reason that isn't a chip is refused; no body still works.
    r = await client.post(f"/v1/scout/findings/{ids[3]}/pass", json={"reason": "meh"})
    assert r.status_code == 422
    assert (await client.post(f"/v1/scout/findings/{ids[3]}/pass")).status_code == 200

    offers = (await client.get(f"/v1/bots/{bot['id']}/offers")).json()
    contract = next(o for o in offers if o["value"] == "contract")
    assert contract["kind"] == "exclude_word"
    assert contract["text"].startswith("You skipped 3 contract jobs")

    # "No thanks" is remembered: the offer never comes back.
    await client.post(
        f"/v1/bots/{bot['id']}/rules",
        json={"kind": "dismiss", "value": contract["key"]},
    )
    left = (await client.get(f"/v1/bots/{bot['id']}/offers")).json()
    assert all(o["key"] != contract["key"] for o in left)

    # Undoing a skip clears its reason.
    r = await client.post(f"/v1/scout/findings/{ids[0]}/restore")
    assert r.json()["skip_reason"] is None


def test_offers_are_pure_rules():
    skips = [
        learn.Skip("too_senior", "Lead Help Desk Analyst", "Quillfeather Labs"),
        learn.Skip("too_senior", "Help Desk Lead", "Orchard Row"),
        learn.Skip(None, "Lead IT Support", "Quillfeather Labs"),
        learn.Skip("other", "Desktop Support", "Quillfeather Labs"),
    ]
    out = learn.offers(skips, own_titles=["Help Desk Analyst", "IT Support"])
    texts = [o.text for o in out]
    assert any('"Lead"' in t for t in texts)
    assert any("Quillfeather Labs" in t for t in texts)
    # The user's own title words are never offered; neither is a made rule.
    assert all(o.value.lower() not in ("help", "desk") for o in out)
    again = learn.offers(
        skips,
        own_titles=["Help Desk Analyst", "IT Support"],
        excluded=["lead"],
        skipped_companies=["quillfeather labs"],
    )
    assert again == []
    # Under three of a kind: nothing.
    assert learn.offers(skips[:2]) == []


# --------------------------------------------------------------------------- #
# Results: "also on", and the live view's progress
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_also_on_other_sources(client, db_session, engine, track):
    bot = (await client.post("/v1/bots", json=body(track))).json()
    run_id = (await client.post(f"/v1/bots/{bot['id']}/runs")).json()["id"]
    sessions = async_sessionmaker(bind=engine, expire_on_commit=False)
    await bot_engine.execute(
        uuid.UUID(run_id),
        sessions=sessions,
        feeds={},
        apis=[
            Fake("remotive", [item("remotive", 1)]),
            Fake("jobicy", [item("jobicy", 1)]),
        ],
        client=httpx.AsyncClient(),
    )
    db_session.expunge_all()
    # One result; the other source's copy was its "Listed twice" drop.
    shown = (await client.get(f"/v1/scout/findings?run={run_id}&status=new")).json()
    assert len(shown["items"]) == 1
    assert shown["items"][0]["source"] == "remotive"
    assert shown["items"][0]["also_on"] == ["jobicy"]


@pytest.mark.asyncio
async def test_run_view_orders_carry_progress(client, track, boards_on):
    bot = (
        await client.post("/v1/bots", json=body(track, sources={"indeed": True}))
    ).json()
    run_id = (await client.post(f"/v1/bots/{bot['id']}/runs")).json()["id"]
    view = (await client.get(f"/v1/bots/runs/{run_id}")).json()
    assert view["orders"], view
    order = view["orders"][0]
    assert order["site"] == "indeed"
    assert "page_limit" in order["limits"] and order["counts"] == {}
