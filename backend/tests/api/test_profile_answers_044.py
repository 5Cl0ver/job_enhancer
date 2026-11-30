"""More profile answers (spec 044, US5): names, the application email, the
phone's country, start date, how heard, 18 or older, school months and the
Sensitive answers — off until turned on, each with ordered choices. Invented
data only."""

import pytest
from httpx import AsyncClient

URL = "/v1/users/me/application-profile"


@pytest.mark.asyncio
async def test_new_fields_saved_returned_and_sent_to_job_catcher(client: AsyncClient):
    body = {
        "first_name": "Alejandro",
        "middle_name": "Jose",
        "preferred_name": "Alex",
        "preferred_last_name": "Rivera",
        "email": "alex.apply@example.com",
        "phone_country": "us",
        "start_date": "2026-12-15",
        "how_heard": "LinkedIn",
        "over_18": True,
    }
    r = await client.put(URL, json=body)
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["middle_name"] == "Jose" and got["preferred_name"] == "Alex"
    assert got["phone_country"] == "US"
    assert got["over_18"] is True and got["how_heard"] == "LinkedIn"
    assert got["sensitive_answers"] is None  # off by default

    # Job Catcher's copy carries them (one bundle, the profile as it is).
    bundle = (await client.get("/v1/autofill/bundle")).json()
    assert bundle["profile"]["preferred_name"] == "Alex"
    assert bundle["profile"]["email"] == "alex.apply@example.com"

    # A partial save of another field never wipes them; blank clears one.
    await client.put(URL, json={"city": "Maplewood"})
    await client.put(URL, json={"preferred_name": "  "})
    got = (await client.get(URL)).json()
    assert got["middle_name"] == "Jose" and got["preferred_name"] is None


@pytest.mark.asyncio
async def test_bad_values_are_refused(client: AsyncClient):
    assert (await client.put(URL, json={"email": "not an email"})).status_code == 422
    assert (await client.put(URL, json={"phone_country": "USA"})).status_code == 422
    assert (
        await client.put(
            URL,
            json={"sensitive_answers": {"religion": {"on": True, "choices": ["x"]}}},
        )
    ).status_code == 422
    too_many = {"gender": {"on": True, "choices": [f"c{i}" for i in range(6)]}}
    assert (
        await client.put(URL, json={"sensitive_answers": too_many})
    ).status_code == 422


@pytest.mark.asyncio
async def test_sensitive_answers_keep_their_order(client: AsyncClient):
    answers = {
        "gender": {"on": True, "choices": ["Non-binary", " Decline  to answer "]},
        "veteran": {"on": False, "choices": ["I am not a protected veteran"]},
    }
    r = await client.put(URL, json={"sensitive_answers": answers})
    assert r.status_code == 200, r.text
    got = r.json()["sensitive_answers"]
    assert got["gender"] == {"on": True, "choices": ["Non-binary", "Decline to answer"]}
    assert got["veteran"]["on"] is False
