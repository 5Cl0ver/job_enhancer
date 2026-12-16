"""Search (spec 083, T009, contracts 1.3)."""

import pytest

from app.profile import search, write


@pytest.mark.parametrize(
    ("q", "first"),
    [
        ("address", "address.line1"),
        ("how old", "age.years"),
        ("What is your age?", "age.years"),
        ("veteran", "selfid.veteran"),
        ("salary", "pay.expected"),
        ("how did you hear", "app.how_heard"),
        ("email", "contact.email"),
    ],
)
async def test_catalog_vectors(db_session, test_user, q, first):
    hits = await search.search(db_session, test_user.id, q)
    assert hits and hits[0].field_key == first, [h.field_key for h in hits[:3]]


async def test_custom_field_by_its_own_wording(db_session, test_user):
    uid = test_user.id
    cf = await write.create_custom_field(
        db_session, uid, "Earliest start date?", type="text", created_from="form"
    )
    await write.set_answer(
        db_session,
        uid,
        cf.key,
        "June 1",
        source="form",
        wording="When is the earliest you could join?",
    )
    hits = await search.search(db_session, uid, "earliest you could join")
    assert hits[0].field_key == cf.key and hits[0].match == "wording"
    assert hits[0].answer.value_text == "June 1"


async def test_user_wording_beats_catalog_example(db_session, test_user):
    uid = test_user.id
    await write.link_wording(
        db_session,
        uid,
        "Desired salary",
        "pay.current",
        from_form=False,
        linked_by="you",
    )
    hits = await search.search(db_session, uid, "desired salary")
    assert hits[0].field_key == "pay.current"


async def test_values_are_searched_and_one_hit_per_field(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "address.city", "Fernwick", source="you")
    hits = await search.search(db_session, uid, "fernwick")
    assert hits[0].field_key == "address.city" and hits[0].match == "value"
    keys = [h.field_key for h in await search.search(db_session, uid, "address")]
    assert len(keys) == len(set(keys))


async def test_sensitive_values_only_for_the_user(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "auth.visa_type", "H-1B", source="you")
    assert (await search.search(db_session, uid, "h 1b"))[
        0
    ].field_key == "auth.visa_type"
    hidden = await search.search(db_session, uid, "h 1b", include_values=False)
    assert all(h.match != "value" for h in hidden)
    assert all(h.answer is None for h in hidden if h.field_key == "auth.visa_type")


async def test_forgotten_and_merged_are_left_out(db_session, test_user):
    uid = test_user.id
    a = await write.create_custom_field(
        db_session, uid, "Zorblax?", type="text", created_from="form"
    )
    b = await write.create_custom_field(
        db_session, uid, "Quuxly?", type="text", created_from="form"
    )
    await write.merge_fields(db_session, uid, a.key, b.key)
    keys = [h.field_key for h in await search.search(db_session, uid, "zorblax")]
    assert a.key not in keys


async def test_empty_query(db_session, test_user):
    assert await search.search(db_session, test_user.id, "  ?? ") == []
