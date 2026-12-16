"""``GET /v1/profile/match-index`` (spec 084, T012; contracts/api.md
section 3, research D25): the exact wordings Job Catcher fills from at
once, with an ETag, and never a value."""

from dataclasses import replace
from datetime import UTC, datetime

import pytest

from app.profile import catalog, match_index, matcher, switch, write
from app.profile.clean import clean_question
from app.profile.models import ProfileWording

URL = "/v1/profile/match-index"


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


def _shared(text: str, field_key: str, people: int = 3) -> ProfileWording:
    return ProfileWording(
        user_id=None,
        cleaned=clean_question(text),
        original=text,
        field_key=field_key,
        linked_by="shared",
        people=people,
    )


async def _get(client, etag: str | None = None):
    headers = {"If-None-Match": etag} if etag else {}
    return await client.get(URL, headers=headers)


async def test_409_while_the_store_is_off(client):
    assert (await _get(client)).status_code == 409


async def test_the_shape(client, on):
    r = await _get(client)
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == 1
    assert body["data_version"] == matcher.data().version
    assert body["catalog_version"] == catalog.VERSION
    assert set(body) == {
        "version",
        "data_version",
        "catalog_version",
        "wordings",
        "fields",
        "attest",
        "attest_except",
        "type_compat",
        "option_sets",
    }
    assert body["attest_except"] == ["consent.sms"]
    assert "certify" in body["attest"] and "agree" in body["attest"]
    assert set(body["type_compat"]) == {"types", "fields"}
    assert body["type_compat"]["fields"]["consent.sms"]
    sets = body["option_sets"]
    assert set(sets) == {"placeholders", "decline", "sets", "veto", "veto_fields"}
    yes_no = sets["sets"]["yes_no"]
    assert set(yes_no) == {"labels", "share", "min"}
    assert "yes" in yes_no["labels"]
    assert "labels_start" in sets["sets"]["yes_no_long"]
    # No scores, no discover: only what the local fit check needs.
    assert all("score" not in s and "discover" not in s for s in sets["sets"].values())


async def test_catalog_and_seed_wordings(client, on):
    wordings = (await _get(client)).json()["wordings"]
    assert wordings["first name"] == ["contact.first_name", "catalog_example"]
    seed = matcher.data().seed
    cleaned, key = next(iter(seed.items()))
    assert wordings[cleaned] == [key, "seed_wording"]
    # Every catalog example and seed wording is there.
    assert set(catalog.cleaned_examples()) | set(seed) <= set(wordings)


async def test_user_and_shared_wordings_win_in_order(client, on, db_session):
    db_session.add(_shared("Preferred moniker", "contact.preferred_name"))
    db_session.add(_shared("First name", "contact.preferred_name"))
    db_session.add(_shared("Town you live in", "address.city"))
    await write.link_wording(
        db_session,
        on.id,
        "Town you live in",
        "address.line1",
        from_form=False,
        linked_by="you",
    )
    await db_session.commit()
    wordings = (await _get(client)).json()["wordings"]
    # Shared over catalog, the user's own over shared.
    assert wordings["first name"] == ["contact.preferred_name", "shared_wording"]
    assert wordings[clean_question("Preferred moniker")] == [
        "contact.preferred_name",
        "shared_wording",
    ]
    assert wordings[clean_question("Town you live in")] == [
        "address.line1",
        "user_wording",
    ]


async def test_fields(client, on, db_session):
    cf = await write.create_custom_field(
        db_session,
        on.id,
        "What's the name of your first pet?",
        type="text",
        created_from="app",
    )
    gone = await write.create_custom_field(
        db_session, on.id, "Name of first pet", type="text", created_from="app"
    )
    await write.merge_fields(db_session, on.id, gone.key, cf.key)
    await db_session.commit()
    fields = (await _get(client)).json()["fields"]
    assert {f.id for f in catalog.CATALOG.fields} <= set(fields)
    assert len(fields) == len(catalog.CATALOG.fields) + 1  # the merged one left
    assert fields["auth.citizen"] == {
        "type": "yes_no",
        "reuse": "everywhere",
        "sensitive": True,
        "label": catalog.field("auth.citizen").label,
        "legacy_key": "citizen",
        "legacy_not_key": "not_citizen",
        "legacy_keys": ["citizen", "not_citizen"],
    }
    assert fields["auth.sponsorship"]["legacy_not_key"] == "no_sponsorship_needed"
    # A second key that isn't a "not_"/"no_" flip is not the not-key.
    assert fields["contact.email"]["legacy_key"] == "email"
    assert fields["contact.email"]["legacy_not_key"] is None
    # Every legacy key, for shadow mode's agreement (contracts section 5).
    assert fields["contact.email"]["legacy_keys"] == ["email", "email_confirm"]
    assert fields["avail.start_date"]["legacy_keys"][1:] == [
        "start_date_day",
        "start_date_month",
        "start_date_year",
    ]
    assert fields[cf.key] == {
        "type": "text",
        "reuse": "everywhere",
        "sensitive": False,
        "label": "What's the name of your first pet?",
        "legacy_key": None,
        "legacy_not_key": None,
        "legacy_keys": [],
    }


async def test_no_value_is_in_the_index(client, on, db_session):
    await write.set_answer(
        db_session, on.id, "address.city", "Quillhaven", source="you", wording="Town"
    )
    await write.set_answer(
        db_session, on.id, "contact.first_name", "Zebedia", source="you"
    )
    cf = await write.create_custom_field(
        db_session, on.id, "Shoe size", type="text", created_from="app"
    )
    await write.set_answer(db_session, on.id, cf.key, "Elevenish", source="you")
    await db_session.commit()
    text = (await _get(client)).text
    for value in ("Quillhaven", "Zebedia", "Elevenish"):
        assert value not in text
    assert '"value"' not in text


async def test_etag_and_304(client, on):
    r = await _get(client)
    etag = r.headers["etag"]
    assert etag.startswith('"') and etag.endswith('"') and len(etag) == 34
    again = await _get(client, etag)
    assert again.status_code == 304 and again.headers["etag"] == etag
    assert again.content == b""
    assert (await _get(client, '"stale"')).status_code == 200


async def test_etag_changes_with_each_wording_and_field(client, on, db_session):
    seen = [(await _get(client)).headers["etag"]]

    async def changed():
        await db_session.commit()
        etag = (await _get(client)).headers["etag"]
        assert etag != seen[-1]
        seen.append(etag)
        assert etag == await match_index.etag(db_session, on.id)

    w = await write.link_wording(
        db_session, on.id, "Town", "address.city", from_form=False, linked_by="you"
    )
    await changed()
    await write.relink_wording(db_session, on.id, w.id, "address.line1")
    await changed()
    await write.unlink_wording(db_session, on.id, w.id)
    await changed()
    assert seen[-1] == seen[0]  # back to no wordings: back to the first
    await write.create_custom_field(
        db_session, on.id, "Shoe size", type="text", created_from="app"
    )
    await changed()
    db_session.add(_shared("Town of birth", "address.city"))
    await changed()


async def test_etag_changes_with_the_data_and_the_catalog(client, on, monkeypatch):
    first = (await _get(client)).headers["etag"]
    d = replace(matcher.data(), version="0" * 64)
    monkeypatch.setattr(matcher, "data", lambda: d)
    second = (await _get(client)).headers["etag"]
    assert second != first
    monkeypatch.setattr(catalog, "VERSION", catalog.VERSION + 1)
    assert (await _get(client)).headers["etag"] not in (first, second)


async def test_shared_wordings_are_capped(client, on, db_session, monkeypatch):
    monkeypatch.setattr(match_index, "SHARED_CAP", 2)
    db_session.add(_shared("Town of birth", "address.city", people=3))
    db_session.add(_shared("Hometown name", "address.city", people=9))
    db_session.add(_shared("Village you live in", "address.city", people=5))
    await db_session.commit()
    wordings = (await _get(client)).json()["wordings"]
    assert clean_question("Hometown name") in wordings
    assert clean_question("Village you live in") in wordings
    assert clean_question("Town of birth") not in wordings


async def test_job_catchers_pass_gets_it_too(client, on):
    r = await client.get(URL, headers={"Authorization": "Bearer jcx_test-pass"})
    assert r.status_code == 200


async def test_the_users_rows_are_read_once_per_request(client, on, monkeypatch):
    """PR 1 review: the ETag and the index share one read of the rows."""
    calls = []
    real = match_index.user_rows

    async def counted(db, user_id):
        calls.append(user_id)
        return await real(db, user_id)

    monkeypatch.setattr(match_index, "user_rows", counted)
    r = await _get(client)
    assert r.status_code == 200 and len(calls) == 1
    assert (await _get(client, r.headers["etag"])).status_code == 304
    assert len(calls) == 2
