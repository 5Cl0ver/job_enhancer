"""/v1/profile (spec 083, T011 and T028, contracts section 2)."""

from datetime import UTC, datetime

import pytest

from app.profile import switch, write
from app.services.users import create_user

PASS = {"Authorization": "Bearer jcx_test-pass"}


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


ROUTES = [
    ("GET", "/v1/profile", None),
    ("GET", "/v1/profile/search?q=age", None),
    ("GET", "/v1/profile/fields/address.city", None),
    ("PUT", "/v1/profile/fields/address.city", {"value": "X"}),
    ("DELETE", "/v1/profile/fields/address.city", None),
    ("POST", "/v1/profile/used", {"field_keys": ["address.city"]}),
    ("POST", "/v1/profile/wordings", {"text": "Age", "field_key": "age.years"}),
    ("POST", "/v1/profile/custom-fields", {"label": "Q?", "type": "text"}),
    ("POST", "/v1/profile/resolve", {"questions": [{"id": "1", "text": "Age"}]}),
    ("GET", "/v1/profile/needs-look", None),
    ("GET", "/v1/profile/import-summary", None),
]


@pytest.mark.parametrize(("method", "url", "body"), ROUTES)
async def test_409_while_off(client, method, url, body):
    r = await client.request(method, url, json=body)
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "PROFILE_STORE_OFF"


async def test_catalog_is_always_served_with_etag(client):
    r = await client.get("/v1/profile/catalog")
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == 1 and len(body["fields"]) == 94
    age = next(f for f in body["fields"] if f["id"] == "age.years")
    assert "age" in age["cleaned"]
    again = await client.get(
        "/v1/profile/catalog", headers={"If-None-Match": r.headers["etag"]}
    )
    assert again.status_code == 304


async def test_get_profile_shape(client, on, db_session):
    await write.set_answer(
        db_session, on.id, "address.city", "Fernwick", source="you", wording="City"
    )
    await db_session.commit()
    r = await client.get("/v1/profile")
    assert r.status_code == 200
    body = r.json()
    assert body["catalog_version"] == 1 and body["needs_look_count"] == 0
    sections = {s["id"]: s for s in body["sections"]}
    city = next(f for f in sections["address"]["fields"] if f["key"] == "address.city")
    assert city["answer"]["value"] == "Fernwick"
    assert city["answer"]["source"] == "you" and city["answer"]["confirmed"] is True
    assert city["also_answers"][0]["text"] == "City"


async def test_put_from_app_and_from_job_catcher(client, on):
    r = await client.put("/v1/profile/fields/address.city", json={"value": "Fernwick"})
    assert r.status_code == 200
    assert r.json()["answer"]["source"] == "you" and r.json()["changed"] is True
    r = await client.put(
        "/v1/profile/fields/address.city", json={"value": "Portland"}, headers=PASS
    )
    body = r.json()
    assert body["answer"]["source"] == "form" and body["previous_value"] == "Fernwick"


async def test_errors(client, on):
    r = await client.put("/v1/profile/fields/no.such", json={"value": 1})
    assert r.status_code == 404 and r.json()["detail"]["code"] == "UNKNOWN_FIELD"
    r = await client.put("/v1/profile/fields/auth.authorized", json={"value": "maybe"})
    assert r.status_code == 422
    assert r.json()["detail"] == {
        "code": "BAD_VALUE",
        "field": "auth.authorized",
        "expected": "yes_no",
    }
    r = await client.put("/v1/profile/fields/app.why_company", json={"value": "x"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "NEEDS_JOB"


async def test_other_users_ids_are_404(client, on, db_session):
    other = await create_user(db_session, email="o@test.dev", name="O")
    await write.set_answer(db_session, other.id, "address.city", "A", source="you")
    ch = await write.set_answer(db_session, other.id, "address.city", "B", source="you")
    w = await write.link_wording(
        db_session, other.id, "Town", "address.city", from_form=False, linked_by="you"
    )
    await db_session.commit()
    assert (
        await client.post(f"/v1/profile/answers/{ch.answer.id}/confirm")
    ).status_code == 404
    assert (
        await client.post(f"/v1/profile/history/{ch.history_id}/restore")
    ).status_code == 404
    assert (await client.delete(f"/v1/profile/wordings/{w.id}")).status_code == 404
    assert (
        await client.patch(
            f"/v1/profile/wordings/{w.id}", json={"field_key": "address.state"}
        )
    ).status_code == 404
    assert (
        await client.post(
            f"/v1/profile/needs-look/{ch.answer.id}", json={"action": "keep"}
        )
    ).status_code == 404


# ── T028: the US4 acceptance, end to end ──────────────────────────────────
async def test_search_fix_history_restore(client, on):
    hits = (await client.get("/v1/profile/search", params={"q": "how old"})).json()[
        "hits"
    ]
    assert hits[0]["field_key"] == "age.years"
    hits = (await client.get("/v1/profile/search", params={"q": "address"})).json()[
        "hits"
    ]
    assert hits[0]["field_key"] == "address.line1"
    hits = (await client.get("/v1/profile/search", params={"q": "salary"})).json()[
        "hits"
    ]
    assert hits[0]["field_key"] == "pay.expected"

    await client.put(
        "/v1/profile/fields/pay.expected", json={"value": {"amount": 85000}}
    )
    r = await client.put(
        "/v1/profile/fields/pay.expected", json={"value": {"amount": 90000}}
    )
    assert r.json()["previous_value"]["amount"] == 85000
    field = (await client.get("/v1/profile/fields/pay.expected")).json()
    assert field["answer"]["value"]["amount"] == 90000
    assert field["answer"]["source"] == "you"
    old = next(h for h in field["history"] if h["old_value"])
    assert old["old_value"]["amount"] == 85000

    r = await client.post(f"/v1/profile/history/{old['id']}/restore")
    assert r.status_code == 200 and r.json()["answer"]["value"]["amount"] == 85000


async def test_link_wording_then_resolve(client, on):
    q = {
        "questions": [
            {"id": "1", "text": "Your years on this planet?", "site": "a.com"}
        ]
    }
    first = (await client.post("/v1/profile/resolve", json=q)).json()["matches"][0]
    assert first["field_key"] is None
    r = await client.post(
        "/v1/profile/wordings",
        json={"text": "Your years on this planet?", "field_key": "age.years"},
    )
    assert r.status_code == 200
    wid = r.json()["wording"]["id"]
    again = (await client.post("/v1/profile/resolve", json=q)).json()["matches"][0]
    assert (again["field_key"], again["layer"]) == ("age.years", "user_wording")
    r = await client.patch(
        f"/v1/profile/wordings/{wid}", json={"field_key": "age.over_18"}
    )
    assert r.json()["wording"]["field_key"] == "age.over_18"
    assert (await client.delete(f"/v1/profile/wordings/{wid}")).status_code == 204


async def test_merge_custom_fields(client, on):
    a = (
        await client.post(
            "/v1/profile/custom-fields",
            json={"label": "Lift 50 lbs?", "type": "yes_no"},
        )
    ).json()["field"]
    b = (
        await client.post(
            "/v1/profile/custom-fields",
            json={"label": "Can lift 50 pounds?", "type": "yes_no"},
        )
    ).json()["field"]
    await client.put(
        f"/v1/profile/fields/{a['key']}",
        json={"value": "Yes", "wording": "Lift 50 lbs?"},
    )
    await client.put(
        f"/v1/profile/fields/{b['key']}",
        json={"value": "No", "wording": "Can lift 50 pounds?"},
    )
    r = await client.post(
        f"/v1/profile/custom-fields/{a['key']}/merge", json={"into": b["key"]}
    )
    assert r.status_code == 200 and r.json()["field"]["key"] == b["key"]
    field = (await client.get(f"/v1/profile/fields/{b['key']}")).json()
    assert field["answer"]["value"] is False
    assert {w["text"] for w in field["also_answers"]} == {
        "Lift 50 lbs?",
        "Can lift 50 pounds?",
    }
    assert any(h["reason"] == "merge" for h in field["history"])


async def test_needs_look(client, on, db_session):
    ch = await write.set_answer(
        db_session, on.id, "auth.citizen", True, source="claude"
    )
    await db_session.commit()
    items = (await client.get("/v1/profile/needs-look")).json()["items"]
    assert [i["answer"]["id"] for i in items] == [str(ch.answer.id)]
    assert items[0]["reason"] == "unconfirmed_sensitive"
    r = await client.post(
        f"/v1/profile/needs-look/{ch.answer.id}", json={"action": "keep"}
    )
    assert r.json()["answer"]["confirmed"] is True
    assert (await client.get("/v1/profile/needs-look")).json()["items"] == []


async def test_forget_and_used(client, on):
    await client.put("/v1/profile/fields/app.how_heard", json={"value": "LinkedIn"})
    r = await client.post("/v1/profile/used", json={"field_keys": ["app.how_heard"]})
    assert r.status_code == 204
    field = (await client.get("/v1/profile/fields/app.how_heard")).json()
    assert field["answer"]["use_count"] == 1
    assert (await client.delete("/v1/profile/fields/app.how_heard")).status_code == 204
    field = (await client.get("/v1/profile/fields/app.how_heard")).json()
    assert field["answer"] is None


async def test_import_summary_empty(client, on):
    r = await client.get("/v1/profile/import-summary")
    assert r.json() == {"counts": None, "finished_at": None}
