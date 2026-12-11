"""Job Catcher's shared rule map (072 D1): public, cached by ETag, a kill
switch and per-rule switches for the owner, and a strict shape that can never
carry an answer, a regex or a guarded meaning. Invented sites only."""

import json

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.fill_rules import service as svc
from app.services.fill_rules.schema import ALLOWED_MEANINGS, RuleMap

URL = "/v1/fill-rules"


def _map(**over) -> dict:
    return {
        "schema": 1,
        "version": "2026.12.11-1",
        "enabled": True,
        "systems": [{"id": "acme_ats", "hosts": ["acme-ats.example"], "paths": []}],
        "fields": [
            {
                "id": "acme-code",
                "system": "acme_ats",
                "match": {"label": "where is your code", "kind": "text"},
                "meaning": "github_url",
                "override": False,
            },
            {
                "id": "acme-site",
                "system": "acme_ats",
                "match": {"label": "your website", "kind": "text"},
                "meaning": "portfolio_url",
            },
        ],
        "votes": [],
    } | over


@pytest.fixture
def two_rules(monkeypatch):
    m = RuleMap.model_validate(_map())
    monkeypatch.setattr(svc, "curated", lambda: m)
    return m


@pytest.mark.asyncio
async def test_served_to_anyone_then_304_with_its_etag(
    anon_client: AsyncClient, two_rules
):
    r = await anon_client.get(URL)
    assert r.status_code == 200, r.text
    etag = r.headers["etag"]
    assert etag.startswith('"') and len(etag) > 10
    assert r.headers["cache-control"] == "public, max-age=3600"
    body = r.json()
    assert body["schema"] == 1 and body["enabled"] is True
    assert [f["id"] for f in body["fields"]] == ["acme-code", "acme-site"]
    again = await anon_client.get(URL, headers={"If-None-Match": etag})
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == etag
    # Another ETag: the whole map again.
    other = await anon_client.get(URL, headers={"If-None-Match": '"old"'})
    assert other.status_code == 200


@pytest.mark.asyncio
async def test_kill_switch_serves_no_rules_and_changes_the_etag(
    admin_client: AsyncClient, two_rules
):
    on = await admin_client.get(URL)
    r = await admin_client.put(
        "/v1/admin/fill-rules", json={"enabled": False, "disabled_ids": []}
    )
    assert r.status_code == 200, r.text
    assert r.json()["serving"] is False
    off = await admin_client.get(URL)
    body = off.json()
    assert body["enabled"] is False
    assert body["fields"] == [] and body["systems"] == [] and body["votes"] == []
    assert off.headers["etag"] != on.headers["etag"]
    # The old ETag is no longer current: never a 304 for it.
    stale = await admin_client.get(URL, headers={"If-None-Match": on.headers["etag"]})
    assert stale.status_code == 200


@pytest.mark.asyncio
async def test_a_disabled_rule_is_dropped(admin_client: AsyncClient, two_rules):
    before = await admin_client.get(URL)
    r = await admin_client.put(
        "/v1/admin/fill-rules", json={"enabled": True, "disabled_ids": ["acme-code"]}
    )
    assert r.status_code == 200
    view = r.json()
    assert {x["id"]: x["disabled"] for x in view["rules"]} == {
        "acme-code": True,
        "acme-site": False,
    }
    after = await admin_client.get(URL)
    assert [f["id"] for f in after.json()["fields"]] == ["acme-site"]
    assert after.headers["etag"] != before.headers["etag"]


@pytest.mark.asyncio
async def test_only_the_owner_sees_or_changes_the_switches(
    client: AsyncClient, two_rules
):
    assert (await client.get("/v1/admin/fill-rules")).status_code == 403
    r = await client.put(
        "/v1/admin/fill-rules", json={"enabled": False, "disabled_ids": []}
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_admin_switches_are_strict(admin_client: AsyncClient, two_rules):
    bad = [
        {"enabled": "no", "disabled_ids": []},
        {"enabled": True, "disabled_ids": ["x" * 65]},
        {"enabled": True, "disabled_ids": [], "rules": []},
    ]
    for body in bad:
        r = await admin_client.put("/v1/admin/fill-rules", json=body)
        assert r.status_code == 422, body


@pytest.mark.parametrize(
    "meaning",
    [
        "authorized_to_work",
        "requires_sponsorship",
        "citizen",
        "over_18",
        "desired_salary",
        "salary_period",
        "sensitive_veteran",
        "sensitive_gender",
        "conviction",
        "work_unrestricted",
    ],
)
def test_a_guarded_meaning_is_refused(meaning):
    bad = _map()
    bad["fields"][0]["meaning"] = meaning
    with pytest.raises(ValidationError):
        RuleMap.model_validate(bad)


def _bad_maps():
    def edit(fn):
        m = json.loads(json.dumps(_map()))
        fn(m)
        return m

    return {
        "an answer": edit(lambda m: m["fields"][0].update(answer="https://x.example")),
        "a value": edit(lambda m: m["fields"][0].update(value="x")),
        "a regex": edit(lambda m: m["fields"][0]["match"].update(re="git.*hub")),
        "unknown top key": edit(lambda m: m.update(code="alert(1)")),
        "oversized label": edit(
            lambda m: m["fields"][0]["match"].update(label="x" * 201)
        ),
        "no label or name": edit(
            lambda m: m["fields"][0].update(match={"kind": "text"})
        ),
        "no kind": edit(lambda m: m["fields"][0].update(match={"label": "x"})),
        "host with a path": edit(
            lambda m: m["systems"][0].update(hosts=["acme-ats.example/x"])
        ),
        "host as a pattern": edit(
            lambda m: m["systems"][0].update(hosts=["*.acme-ats.example"])
        ),
        "unknown system": edit(lambda m: m["fields"][0].update(system="other")),
        "same id twice": edit(lambda m: m["fields"][1].update(id="acme-code")),
        "schema 2": edit(lambda m: m.update(schema=2)),
        "too many rules": edit(
            lambda m: m.update(
                fields=[{**m["fields"][0], "id": f"r{i}"} for i in range(2001)]
            )
        ),
        "a string for a flag": edit(lambda m: m["fields"][0].update(override="yes")),
    }


@pytest.mark.parametrize("name", list(_bad_maps()))
def test_the_shape_is_strict(name):
    with pytest.raises(ValidationError):
        RuleMap.model_validate(_bad_maps()[name])


def test_the_shipped_rules_validate():
    svc.curated.cache_clear()
    m = svc.curated()
    assert m.schema_version == 1
    assert m.fields, "rules.json ships at least one rule"
    for f in m.fields:
        assert f.meaning in ALLOWED_MEANINGS
    # Exactly what is on disk, nothing added on the way.
    on_disk = json.loads(svc.RULES_PATH.read_text(encoding="utf-8"))
    assert m.body() == on_disk


@pytest.mark.asyncio
async def test_the_bundle_carries_the_maps_etag(
    client: AsyncClient, anon_client: AsyncClient, two_rules
):
    first = (await client.get("/v1/autofill/bundle")).json()
    served = await anon_client.get(URL)
    assert first["rules"] == {"etag": served.headers["etag"], "enabled": True}
    # Unchanged account: still said, so a switched-off map reaches Job Catcher.
    again = (await client.get(f"/v1/autofill/bundle?version={first['version']}")).json()
    assert again["changed"] is False
    assert again["rules"] == first["rules"]


@pytest.mark.asyncio
async def test_a_fill_record_box_may_come_from_a_rule(
    client: AsyncClient, admin_client: AsyncClient, db_session: AsyncSession, two_rules
):
    record = {
        "install_id": "install-abc123",
        "client_record_id": "rec-rule-0001",
        "version": "0.72.0",
        "system": "acme_ats",
        "host": "jobs.acme-ats.example",
        "boxes": [
            {
                "meaning": "github_url",
                "widget": "text",
                "source": "rule",
                "outcome": "verified",
            }
        ],
    }
    r = await client.post("/v1/extension/fill-records", json=record)
    assert r.status_code == 201, r.text
    view = (await admin_client.get("/v1/admin/fill-rules")).json()
    code = next(x for x in view["rules"] if x["id"] == "acme-code")
    assert code["stats"] == {"verified": 1}
    assert code["meaning"] == "github_url" and code["label"] == "where is your code"
