"""Saving answers typed on a form (spec 084, T013; contracts/api.md sections
1.5 and 4, research D33 and D40)."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.profile import interfaces, store, switch, write
from app.profile.models import ProfileAnswer, ProfileCustomField, ProfileWording
from app.profile.write import FormAnswer

PASS = {"Authorization": "Bearer jcx_test-pass"}
URL = "/v1/profile/form-answers"


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture
def events(monkeypatch):
    seen: list[tuple[str, dict]] = []

    async def record(db, user_id, event, payload):
        seen.append((event, payload))

    monkeypatch.setattr(interfaces, "emit", record)
    return seen


async def _custom(db, user_id) -> list[ProfileCustomField]:
    return list(
        await db.scalars(
            select(ProfileCustomField).where(ProfileCustomField.user_id == user_id)
        )
    )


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


def test_multi_choice_is_a_custom_type():
    assert "multi_choice" in write.CUSTOM_TYPES


@pytest.mark.parametrize(
    ("kind", "options", "value", "ctype", "stored"),
    [
        ("text", None, "Rex", "text", "Rex"),
        ("textarea", None, "A long story.", "long_text", "A long story."),
        ("editable", None, "A long story.", "long_text", "A long story."),
        ("date", None, "2027-01-04", "date", "2027-01-04"),
        ("month", None, "2027-01", "date", "2027-01"),
        ("select", ["8", "9", "10"], "9", "choice", "9"),
        ("combobox", ["8", "9", "10"], "9", "choice", "9"),
        ("radio", ["Red", "Blue"], "Blue", "choice", "Blue"),
        ("buttons", ["Red", "Blue"], "Red", "choice", "Red"),
        (
            "checkbox_list",
            ["Go", "Rust", "C"],
            ["Go", "C"],
            "multi_choice",
            ["Go", "C"],
        ),
        ("chips", ["Go", "Rust", "C"], ["Rust"], "multi_choice", ["Rust"]),
        ("checkbox", None, True, "yes_no", True),
    ],
)
async def test_box_kind_to_custom_type(
    db_session, test_user, kind, options, value, ctype, stored
):
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="Which of these is yours?",
                kind=kind,
                options=options,
                value=value,
            )
        ],
        site="jobs.lever.co",
    )
    assert res.error is None and res.created and res.changed
    (cf,) = await _custom(db_session, test_user.id)
    assert (cf.key, cf.type, cf.created_from) == (res.field_key, ctype, "form")
    if ctype in {"choice", "multi_choice"}:
        assert cf.options == options
    answer = await store.get_answer(db_session, test_user.id, cf.key)
    assert answer.value == stored and answer.source == "form"
    assert answer.confirmed_at is not None


async def test_a_file_box_is_never_saved(db_session, test_user):
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [FormAnswer(wording="Resume", kind="file", value="cv.pdf")],
        site=None,
    )
    assert (res.field_key, res.error) == (None, "FILE")
    assert await _custom(db_session, test_user.id) == []


async def test_one_custom_field_per_question_wording_linked(
    db_session, test_user, events
):
    results = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="What's the name of your first pet?", kind="text", value="Rex"
            ),
            FormAnswer(
                wording="Shoe size", kind="select", options=["8", "9", "10"], value="9"
            ),
        ],
        site="jobs.lever.co",
    )
    assert [r.n for r in results] == [0, 1]
    fields = await _custom(db_session, test_user.id)
    assert len(fields) == 2
    assert {r.field_key for r in results} == {f.key for f in fields}
    words = list(await db_session.scalars(select(ProfileWording)))
    assert {(w.original, w.field_key) for w in words} == {
        ("What's the name of your first pet?", results[0].field_key),
        ("Shoe size", results[1].field_key),
    }
    assert all(w.from_form and w.linked_by == "form" for w in words)
    assert all(w.sites_seen == ["jobs.lever.co"] for w in words)
    # Learning events carry keys, never a value.
    assert {e for e, _ in events} == {"answer_saved", "wording_linked"}
    assert "Rex" not in str(events) and "'9'" not in str(events)


async def test_a_repeat_makes_no_duplicate(db_session, test_user):
    item = FormAnswer(
        wording="What is the name of your first pet?", kind="text", value="Rex"
    )
    (first,) = await write.save_form_answers(
        db_session, test_user.id, [item], site="a.com"
    )
    (again,) = await write.save_form_answers(
        db_session, test_user.id, [item], site="a.com"
    )
    assert again.field_key == first.field_key
    assert (again.created, again.changed) == (False, False)
    # The same question worded a little differently cleans the same.
    (third,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="What is the name of your first pet", kind="text", value="Max"
            )
        ],
        site="b.com",
    )
    assert third.field_key == first.field_key and third.changed
    assert len(await _custom(db_session, test_user.id)) == 1
    assert len(list(await db_session.scalars(select(ProfileWording)))) == 1
    answers = list(await db_session.scalars(select(ProfileAnswer)))
    assert len(answers) == 1 and answers[0].value == "Max"


async def test_secrets_and_junk_are_refused_the_rest_saved(db_session, test_user):
    results = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(wording="Choose a password", kind="text", value="hunter2"),
            FormAnswer(
                wording="Last employer", kind="text", value="Northwind Labs (continued)"
            ),
            FormAnswer(wording="Lucky number", kind="text", value="7"),
            FormAnswer(wording="Pick a date", kind="date", value=["not", "a", "date"]),
        ],
        site="a.com",
    )
    assert [r.error for r in results] == ["SECRET", "JUNK", None, "BAD_VALUE"]
    (cf,) = await _custom(db_session, test_user.id)
    assert cf.label == "Lucky number"


async def test_a_named_field(db_session, test_user):
    results = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="Town you call home",
                kind="text",
                value="Fernwick",
                field_key="address.city",
            ),
            FormAnswer(wording="Whatever", kind="text", value="x", field_key="no.such"),
            FormAnswer(
                wording="Over 18?", kind="radio", value="maybe", field_key="age.over_18"
            ),
        ],
        site="a.com",
    )
    assert results[0].field_key == "address.city" and results[0].error is None
    assert (results[1].field_key, results[1].error) == (None, "UNKNOWN_FIELD")
    assert results[2].error == "BAD_VALUE"
    answer = await store.get_answer(db_session, test_user.id, "address.city")
    assert answer.value == "Fernwick" and answer.source == "form"
    (w,) = list(await db_session.scalars(select(ProfileWording)))
    assert (w.field_key, w.from_form) == ("address.city", True)
    assert await _custom(db_session, test_user.id) == []


async def test_a_company_question_is_kept_for_that_job(db_session, test_user):
    """083 D13's company pattern ("our company", "worked for"...): one
    custom field, an answer per company."""
    job = await _saved_job(db_session, test_user, "Larkspur")
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="Why do you want to join our company?",
                kind="textarea",
                value="Quills.",
            )
        ],
        site="a.com",
        saved_job_id=job.id,
    )
    assert res.error is None
    (cf,) = await _custom(db_session, test_user.id)
    assert cf.reuse == "job"
    answer = await store.get_answer(
        db_session, test_user.id, cf.key, company_key="larkspur"
    )
    assert answer.scope == "job" and answer.saved_job_id == job.id
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="Why do you want to join our company?",
                kind="textarea",
                value="Anvils.",
            )
        ],
        site="a.com",
        company_key="acme",
    )
    assert len(await _custom(db_session, test_user.id)) == 1
    acme = await store.get_answer(
        db_session, test_user.id, res.field_key, company_key="acme"
    )
    assert acme.value == "Anvils."


# ── the routes ────────────────────────────────────────────────────────────
async def test_route_409_while_off(client):
    r = await client.post(URL, json={"items": []})
    assert r.status_code == 409


async def test_route(client, on):
    r = await client.post(
        URL,
        headers=PASS,
        json={
            "site": "jobs.lever.co",
            "saved_job_id": None,
            "company_key": "acme",
            "items": [
                {
                    "wording": "What's the name of your first pet?",
                    "kind": "text",
                    "options": None,
                    "value": "Rex",
                    "field_key": None,
                    "widget": "text",
                },
                {"wording": "Choose a password", "kind": "text", "value": "hunter2"},
            ],
        },
    )
    assert r.status_code == 200
    first, second = r.json()["results"]
    assert first["n"] == 0 and first["field_key"].startswith("custom.")
    assert first["created"] is True and first["changed"] is True
    assert second == {"n": 1, "field_key": None, "error": "SECRET"}
    field = (await client.get(f"/v1/profile/fields/{first['field_key']}")).json()
    assert field["answer"]["source"] == "form"


async def test_route_limits(client, on):
    items = [{"wording": f"Q{i}", "kind": "text", "value": "x"} for i in range(51)]
    assert (await client.post(URL, json={"items": items})).status_code == 422
    bad = [{"wording": "Q", "kind": "slider", "value": "x"}]
    assert (await client.post(URL, json={"items": bad})).status_code == 422


@pytest.mark.parametrize("linked_by", ["rule", "ai", "you"])
async def test_wordings_take_linked_by_from_the_pass(client, on, db_session, linked_by):
    r = await client.post(
        "/v1/profile/wordings",
        headers=PASS,
        json={
            "text": "Town you call home",
            "field_key": "address.city",
            "linked_by": linked_by,
        },
    )
    assert r.status_code == 200 and r.json()["wording"]["linked_by"] == linked_by
    (w,) = list(await db_session.scalars(select(ProfileWording)))
    assert w.from_form is True


async def test_wordings_linked_by_defaults(client, on):
    r = await client.post(
        "/v1/profile/wordings",
        headers=PASS,
        json={"text": "Town you call home", "field_key": "address.city"},
    )
    assert r.json()["wording"]["linked_by"] == "form"
    # From the app with no word on it, it is the user's own link.
    r = await client.post(
        "/v1/profile/wordings",
        json={"text": "Hamlet you call home", "field_key": "address.city"},
    )
    assert r.json()["wording"]["linked_by"] == "you"
    # A kept fill's match is never raised to the user's (085-E, W2), even
    # when Job Catcher signs in with the user's own session (no pass).
    r = await client.post(
        "/v1/profile/wordings",
        json={
            "text": "Village you call home",
            "field_key": "address.city",
            "linked_by": "ai",
        },
    )
    assert r.json()["wording"]["linked_by"] == "ai"
    r = await client.post(
        "/v1/profile/wordings",
        headers=PASS,
        json={"text": "Town", "field_key": "address.city", "linked_by": "shared"},
    )
    assert r.status_code == 422


async def test_a_company_question_with_no_company_is_only_offered(
    db_session, test_user
):
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [
            FormAnswer(
                wording="Have you ever worked for this company?",
                kind="radio",
                options=["Yes", "No"],
                value="No",
            )
        ],
        site="a.com",
    )
    assert res.error is None
    (cf,) = await _custom(db_session, test_user.id)
    assert cf.reuse == "offer"


# ── PR 1 review ───────────────────────────────────────────────────────────
async def test_a_wording_linked_to_a_catalog_field_saves_to_that_field(
    db_session, test_user
):
    """The user already linked this wording to a catalog field: a form
    answer with no field key goes there, never to a new custom field, and
    the link stays where it was."""
    await write.link_wording(
        db_session,
        test_user.id,
        "Town you call home",
        "address.city",
        from_form=True,
        linked_by="you",
    )
    (res,) = await write.save_form_answers(
        db_session,
        test_user.id,
        [FormAnswer(wording="Town you call home", kind="text", value="Fernwick")],
        site="a.com",
    )
    assert (res.field_key, res.created, res.error) == ("address.city", False, None)
    assert await _custom(db_session, test_user.id) == []
    (w,) = list(await db_session.scalars(select(ProfileWording)))
    assert w.field_key == "address.city"
    answer = await store.get_answer(db_session, test_user.id, "address.city")
    assert answer.value == "Fernwick"


async def test_not_saved_and_needs_job_are_documented_errors(client, on):
    """contracts/api.md section 4: a never field is ``NOT_SAVED``; a field
    kept per job, sent with no job and no company, is ``NEEDS_JOB``."""
    r = await client.post(
        URL,
        headers=PASS,
        json={
            "site": "a.com",
            "items": [
                {
                    "wording": "I certify the above is true",
                    "kind": "checkbox",
                    "value": "Yes",
                    "field_key": "legal.agreement",
                },
                {
                    "wording": "Why this company?",
                    "kind": "textarea",
                    "value": "Quills.",
                    "field_key": "app.why_company",
                },
            ],
        },
    )
    assert r.status_code == 200
    assert r.json()["results"] == [
        {"n": 0, "field_key": "legal.agreement", "error": "NOT_SAVED"},
        {"n": 1, "field_key": "app.why_company", "error": "NEEDS_JOB"},
    ]
