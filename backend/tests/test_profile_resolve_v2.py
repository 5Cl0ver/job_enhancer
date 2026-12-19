"""The wider ``POST /v1/profile/resolve`` (spec 084, T011; contracts/api.md
section 2, data-model 2.3 steps 11 and 12)."""

import logging
import typing
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy import select

from app.api.v1 import profile as profile_api
from app.config import settings
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.profile import matcher, matcher_switch, switch, write
from app.profile.models import ProfileAnswer, ProfileWording
from app.schemas.profile import ScanKind
from app.services import ai_boost

URL = "/v1/profile/resolve"
OLD_KEYS = {"id", "field_key", "layer", "answer"}
NEW_KEYS = {"score", "decision", "transform", "runner_up", "ai", "sites_seen"}
COMPANY = "Larkspur Quillworks"


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture(autouse=True)
def fresh_limit():
    profile_api._limiter.reset()
    yield
    profile_api._limiter.reset()


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Any request to NVIDIA fails the test."""

    def refuse(request):
        raise AssertionError(f"resolve reached the network: {request.url}")

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(refuse))


async def _saved_job(db, user, company):
    listing = JobListing(
        title="Engineer",
        company=company,
        source="manual",
        external_id=f"x-{company}",
        location="Remote",
        apply_url="https://example.com/apply",
        content_hash=f"h-{company}".ljust(64, "0"),
        title_normalized="engineer",
        company_normalized=company.lower(),
    )
    db.add(listing)
    await db.flush()
    job = SavedJob(user_id=user.id, job_listing_id=listing.id)
    db.add(job)
    await db.flush()
    return job


def test_the_route_takes_every_scan_kind_the_matcher_knows():
    assert typing.get_args(ScanKind) == matcher.SCAN_KINDS


async def _one(client, question: dict, **body) -> dict:
    r = await client.post(URL, json={"questions": [question], **body})
    assert r.status_code == 200, r.text
    return r.json()


async def test_the_new_fields(client, on, db_session):
    await write.set_answer(db_session, on.id, "age.over_18", True, source="you")
    await db_session.commit()
    body = await _one(
        client,
        {
            "id": "b7",
            "text": "Are you under 18?",
            "options": ["Yes", "No"],
            "site": "boards.greenhouse.io",
            "kind": "radio",
            "attrs": {"name": "question_123", "id": "question_123"},
            "system": "greenhouse",
        },
        company="Larkspur",
        company_key="larkspur",
    )
    assert body["ai"] == "off"
    assert body["data_version"] == matcher.data().version
    (m,) = body["matches"]
    assert {k: m[k] for k in m if k != "answer"} == {
        "id": "b7",
        "field_key": "age.over_18",
        "layer": "pattern",
        "score": 0.93,
        "decision": "fill",
        "transform": "negate",
        "runner_up": None,
        "ai": None,
        "sites_seen": [],
    }
    assert m["answer"]["value"] is True and m["answer"]["confirmed"] is True


async def test_an_old_client_gets_the_old_keys_and_the_new_ones(client, on, db_session):
    await write.set_answer(db_session, on.id, "contact.first_name", "Ada", source="you")
    await db_session.commit()
    body = await _one(client, {"id": "1", "text": "First name"})
    (m,) = body["matches"]
    assert set(m) == OLD_KEYS | NEW_KEYS
    assert (m["field_key"], m["layer"], m["decision"]) == (
        "contact.first_name",
        "catalog_example",
        "fill",
    )
    assert m["answer"]["value"] == "Ada"


async def test_attributes_and_a_hiring_system_are_used(client, on):
    m = (
        await _one(
            client,
            {"id": "1", "text": "zzqx", "attrs": {"autocomplete": "given-name"}},
        )
    )["matches"][0]
    assert (m["field_key"], m["layer"]) == ("contact.first_name", "attribute")


async def test_unknown_attrs_are_dropped(client, on):
    m = (
        await _one(
            client,
            {"id": "1", "text": "First name", "attrs": {"style": "x", "onclick": "y"}},
        )
    )["matches"][0]
    assert m["field_key"] == "contact.first_name"


@pytest.mark.parametrize(
    "question",
    [
        {"id": "1", "text": "Age", "kind": "slider"},
        {"id": "1", "text": "Age", "attrs": {"name": "x" * 201}},
        {"id": "1", "text": "Age", "system": "Green House"},
        {"id": "1", "text": "Age", "system": "x" * 25},
    ],
)
async def test_bad_questions_are_refused(client, on, question):
    r = await client.post(URL, json={"questions": [question]})
    assert r.status_code == 422


async def test_at_most_100_questions(client, on):
    qs = [{"id": str(i), "text": "First name"} for i in range(100)]
    assert (await client.post(URL, json={"questions": qs})).status_code == 200
    qs.append({"id": "100", "text": "First name"})
    assert (await client.post(URL, json={"questions": qs})).status_code == 422


async def test_company_is_accepted_never_stored_never_logged(
    client, on, db_session, caplog
):
    caplog.set_level(logging.DEBUG)
    q = {
        "id": "1",
        "text": f"Why do you want to work at {COMPANY}?",
        "kind": "textarea",
    }
    body = await _one(client, q, company=COMPANY)
    assert body["matches"][0]["field_key"] == "app.why_company"
    assert COMPANY not in caplog.text
    assert COMPANY.lower() not in caplog.text
    words = (await db_session.scalars(select(ProfileWording))).all()
    answers = (await db_session.scalars(select(ProfileAnswer))).all()
    assert words == [] and answers == []
    r = await client.post(URL, json={"questions": [q], "company": "x" * 201})
    assert r.status_code == 422


async def test_an_unconfirmed_sensitive_answer_is_dropped(client, on, db_session):
    await write.set_answer(db_session, on.id, "auth.citizen", True, source="claude")
    await db_session.commit()
    m = (
        await _one(
            client,
            {
                "id": "1",
                "text": "Are you a U.S. citizen?",
                "kind": "radio",
                "options": ["Yes", "No"],
            },
        )
    )["matches"][0]
    assert (m["field_key"], m["decision"]) == ("auth.citizen", "fill")
    assert m["answer"] is None


async def test_no_answer_unless_the_decision_fills(client, on, db_session):
    """``ask`` (a near tie): the field and the runner-up, never the answer."""
    await write.set_answer(
        db_session, on.id, "contact.email", "ada@example.com", source="you"
    )
    await write.set_answer(db_session, on.id, "contact.phone", "555-0100", source="you")
    await db_session.commit()
    m = (
        await _one(
            client,
            {
                "id": "1",
                "text": "Phone number (mobile preferred)",
                "attrs": {"autocomplete": "email"},
            },
        )
    )["matches"][0]
    assert m["decision"] == "ask" and m["runner_up"]
    assert m["answer"] is None


async def test_a_never_box_and_a_file_box_get_no_answer(client, on):
    body = (
        await client.post(
            URL,
            json={
                "questions": [
                    {
                        "id": "1",
                        "text": "I certify that the information above is true",
                        "kind": "checkbox",
                    },
                    {"id": "2", "text": "Resume", "kind": "file"},
                ]
            },
        )
    ).json()
    never, file = body["matches"]
    assert (never["field_key"], never["decision"]) == ("legal.agreement", "never")
    assert never["answer"] is None
    assert file["answer"] is None


async def test_job_answers_only_for_their_job(client, on, db_session):
    job = await _saved_job(db_session, on, "Larkspur")
    await write.set_answer(
        db_session,
        on.id,
        "app.why_company",
        "Your quills are the best.",
        source="you",
        saved_job_id=job.id,
    )
    await db_session.commit()
    q = {"id": "1", "text": "Why do you want to work here?", "kind": "textarea"}

    m = (await _one(client, q))["matches"][0]
    assert m["field_key"] == "app.why_company" and m["answer"] is None
    m = (await _one(client, q, company_key="acme"))["matches"][0]
    assert m["answer"] is None
    m = (await _one(client, q, company_key="Larkspur"))["matches"][0]
    assert m["answer"]["value"] == "Your quills are the best."
    m = (await _one(client, q, saved_job_id=str(job.id)))["matches"][0]
    assert m["answer"]["value"] == "Your quills are the best."
    # The saved job wins even when the company key names another.
    m = (await _one(client, q, saved_job_id=str(job.id), company_key="acme"))[
        "matches"
    ][0]
    assert m["answer"]["value"] == "Your quills are the best."


async def test_no_ai_while_the_switch_is_off(client, on, db_session, monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "test-key")
    q = {"id": "1", "text": "Shoe size", "kind": "select", "options": ["8", "9"]}
    body = await _one(client, q)
    assert body["ai"] == "off"
    assert body["matches"][0]["decision"] == "fallback"
    assert body["matches"][0]["ai"] is None
    # The caller can say no too, whatever the switch says.
    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    await db_session.commit()
    body = await _one(client, q, ai=False)
    assert body["ai"] == "off"


async def test_still_409_while_the_store_is_off(client):
    r = await client.post(URL, json={"questions": [{"id": "1", "text": "Age"}]})
    assert r.status_code == 409


# ── PR 1 review fixes ──────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "text, options, field",
    [
        ("Gender", ["Male", "Female", "Decline to self-identify"], "selfid.gender"),
        ("What is your gender?", ["Male", "Female", "Decline"], "selfid.gender"),
    ],
)
async def test_an_old_client_with_choices_and_no_kind_keeps_its_match(
    client, on, db_session, text, options, field
):
    """A 083 client sends no kind: with choices the box is read as a select,
    so a self-ID field ExactMatcher matched is still matched."""
    await write.set_answer(
        db_session,
        on.id,
        "selfid.gender",
        {"on": True, "choices": ["Female"]},
        source="you",
    )
    await db_session.commit()
    (m,) = (await _one(client, {"id": "g", "text": text, "options": options}))[
        "matches"
    ]
    assert (m["field_key"], m["decision"]) == (field, "fill")
    assert m["answer"] is not None


async def test_an_old_client_never_gets_an_answer_it_must_negate(
    client, on, db_session
):
    """A 083 client reads ``answer`` and not ``transform``: a negated
    wording's answer goes only to a caller that sent ``kind`` (PR 3's)."""
    await write.set_answer(db_session, on.id, "age.over_18", True, source="you")
    await db_session.commit()
    old = {"id": "u", "text": "Are you under 18?", "options": ["Yes", "No"]}
    (m,) = (await _one(client, old))["matches"]
    assert (m["field_key"], m["transform"]) == ("age.over_18", "negate")
    assert m["answer"] is None
    (m,) = (await _one(client, {**old, "kind": "radio"}))["matches"]
    assert m["transform"] == "negate" and m["answer"]["value"] is True
