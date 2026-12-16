"""The write API (spec 083, T007): set_answer's nine rules (contracts 1.2)
and the other writers."""

import pytest
from sqlalchemy import select

from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.profile import store, write
from app.profile.models import ProfileAnswer, ProfileCustomField, ProfileWording


async def _answer(db, uid, key, company_key=None):
    return await store.get_answer(db, uid, key, company_key=company_key)


async def _saved_job(db, user, company="Acme Corp"):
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


# Rule 1: the scope comes from the field.
async def test_job_field_needs_a_job_and_never_touches_everywhere(
    db_session, test_user
):
    uid = test_user.id
    with pytest.raises(write.NeedsJob):
        await write.set_answer(
            db_session, uid, "app.why_company", "Mission", source="you"
        )
    job = await _saved_job(db_session, test_user)
    r = await write.set_answer(
        db_session, uid, "app.why_company", "Mission", source="you", saved_job_id=job.id
    )
    assert r.answer.scope == "job" and r.answer.company_key == "acme corp"
    assert r.answer.saved_job_id == job.id
    assert await _answer(db_session, uid, "app.why_company") is None


async def test_everywhere_field_ignores_a_job(db_session, test_user):
    uid = test_user.id
    job = await _saved_job(db_session, test_user)
    r = await write.set_answer(
        db_session, uid, "address.city", "Fernwick", source="form", saved_job_id=job.id
    )
    assert r.answer.scope == "everywhere" and r.answer.company_key is None


async def test_never_fields_are_not_saved(db_session, test_user):
    with pytest.raises(write.NotSaved):
        await write.set_answer(
            db_session, test_user.id, "legal.agreement", "I agree", source="form"
        )


async def test_derived_fields_are_not_saved(db_session, test_user):
    with pytest.raises(write.NotSaved):
        await write.set_answer(
            db_session, test_user.id, "contact.full_name", "A B", source="you"
        )


async def test_unknown_field(db_session, test_user):
    with pytest.raises(write.UnknownField):
        await write.set_answer(db_session, test_user.id, "nope.nope", "x", source="you")


# Rule 2: Claude never replaces the user's answer.
async def test_claude_never_overwrites_the_user(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session, uid, "avail.notice_period", "2 weeks", source="you"
    )
    r = await write.set_answer(
        db_session, uid, "avail.notice_period", "1 month", source="claude"
    )
    assert not r.changed and r.answer.value == "2 weeks"


# Rules 3 and 4: confirmation, and a sensitive guess waits for the user.
async def test_sensitive_answer_from_claude_needs_a_look(db_session, test_user):
    uid = test_user.id
    r = await write.set_answer(
        db_session, uid, "auth.authorized", True, source="claude"
    )
    assert r.answer.confirmed_at is None
    assert r.answer.needs_look == "unconfirmed_sensitive"
    c = await write.confirm_answer(db_session, uid, r.answer.id)
    assert c.confirmed_at is not None and c.needs_look is None


async def test_typed_values_are_confirmed(db_session, test_user):
    r = await write.set_answer(
        db_session, test_user.id, "auth.sponsorship", "No", source="form"
    )
    assert r.answer.value is False and r.answer.confirmed_at is not None
    assert r.answer.needs_look is None


# Rule 5: the same value again only counts.
async def test_same_value_again(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "app.how_heard", "LinkedIn", source="you")
    r = await write.set_answer(
        db_session, uid, "app.how_heard", "LinkedIn", source="form"
    )
    assert not r.changed and r.answer.seen_count == 2


# Rule 6: saving un-forgets; Claude doesn't.
async def test_forget_then_save(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "app.how_heard", "LinkedIn", source="you")
    await write.forget_answer(db_session, uid, "app.how_heard")
    r = await write.set_answer(
        db_session, uid, "app.how_heard", "Indeed", source="claude"
    )
    assert not r.changed and r.answer.value is None
    r = await write.set_answer(db_session, uid, "app.how_heard", "Indeed", source="you")
    assert r.changed and r.answer.value == "Indeed" and r.answer.forgotten_at is None


# Rule 7: a birth date works out over 18 and over 21.
async def test_birth_date_derives_age_flags(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session, uid, "age.birth_date", "2007-06-01", source="you"
    )
    over_18 = await _answer(db_session, uid, "age.over_18")
    over_21 = await _answer(db_session, uid, "age.over_21")
    assert over_18.source == "derived" and over_18.value is True
    assert over_21.value is False
    assert over_18.confirmed_at is not None  # from a confirmed birth date


# Rule 8: secrets and junk are refused.
async def test_secret_and_junk_refused(db_session, test_user):
    uid = test_user.id
    with pytest.raises(write.SecretAnswer):
        await write.set_answer(
            db_session,
            uid,
            "contact.phone",
            "123456",
            source="form",
            wording="Enter the verification code we texted you",
        )
    with pytest.raises(write.JunkAnswer):
        await write.set_answer(
            db_session,
            uid,
            "exp.current_company",
            "Northwind Labs (continued)",
            source="form",
        )
    rows = (await db_session.execute(select(ProfileAnswer))).scalars().all()
    assert rows == []


# Rule 9: values are typed.
@pytest.mark.parametrize(
    ("key", "value", "stored", "text"),
    [
        ("auth.authorized", "yes", True, "Yes"),
        ("avail.relocate", False, False, "No"),
        (
            "pay.expected",
            {"amount": "85,000", "currency": "usd", "period": "year"},
            {"amount": 85000, "currency": "USD", "period": "year"},
            "85,000 USD a year",
        ),
        (
            "pay.expected",
            40,
            {"amount": 40, "currency": "USD", "period": "year"},
            "40 USD a year",
        ),
        (
            "pay.current",
            {"amount": 30, "currency": "USD", "period": "hour"},
            {"amount": 30, "currency": "USD", "period": "hour"},
            "30 USD an hour",
        ),
        ("exp.years_total", "7", 7, "7"),
        ("avail.start_date", "2027-01-04", "2027-01-04", "2027-01-04"),
        (
            "avail.start_date",
            "Two weeks after an offer",
            "Two weeks after an offer",
            "Two weeks after an offer",
        ),
        ("wants.avoid_words", ["senior", "lead"], ["senior", "lead"], "senior, lead"),
        ("wants.place", "Portland, OR", {"text": "Portland, OR"}, "Portland, OR"),
        (
            "wants.radius",
            {"value": 25, "unit": "mi"},
            {"value": 25, "unit": "mi"},
            "25 mi",
        ),
        (
            "selfid.veteran",
            {"on": True, "choices": ["I am not a protected veteran"]},
            {"on": True, "choices": ["I am not a protected veteran"]},
            "I am not a protected veteran",
        ),
    ],
)
async def test_values_are_typed(db_session, test_user, key, value, stored, text):
    r = await write.set_answer(db_session, test_user.id, key, value, source="you")
    assert r.answer.value == stored
    assert r.answer.value_text == text


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("auth.authorized", "maybe"),
        ("pay.expected", {"amount": -5}),
        ("pay.expected", {"amount": 5, "currency": "dollars"}),
        ("exp.years_total", "lots"),
        ("address.city", ""),
        ("address.city", {"a": 1}),
    ],
)
async def test_bad_values(db_session, test_user, key, value):
    with pytest.raises(write.BadValue) as err:
        await write.set_answer(db_session, test_user.id, key, value, source="you")
    assert err.value.field == key


async def test_wording_is_linked(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session,
        uid,
        "age.birth_date",
        "1990-01-01",
        source="form",
        wording="Date of birth (required)",
        site="jobs.example.com",
    )
    w = (await db_session.execute(select(ProfileWording))).scalar_one()
    assert w.field_key == "age.birth_date" and w.linked_by == "form"
    assert w.from_form and w.sites_seen == ["jobs.example.com"]


async def test_mark_used(db_session, test_user):
    uid = test_user.id
    r = await write.set_answer(
        db_session,
        uid,
        "app.how_heard",
        "LinkedIn",
        source="you",
        legacy_key="@how_heard",
    )
    await write.mark_used(db_session, uid, legacy_keys=["@how_heard"])
    await write.mark_used(db_session, uid, field_keys=["app.how_heard"])
    await write.mark_used(db_session, uid, answer_ids=[r.answer.id])
    assert r.answer.use_count == 3 and r.answer.last_used_at is not None


async def test_custom_fields_and_merge(db_session, test_user):
    uid = test_user.id
    a = await write.create_custom_field(
        db_session, uid, "Can you lift 50 lbs?", type="yes_no", created_from="form"
    )
    b = await write.create_custom_field(
        db_session, uid, "Able to lift 50 pounds?", type="yes_no", created_from="form"
    )
    await write.set_answer(
        db_session, uid, a.key, "Yes", source="you", wording="Can you lift 50 lbs?"
    )
    await write.set_answer(
        db_session, uid, b.key, "No", source="you", wording="Able to lift 50 pounds?"
    )
    target = await write.merge_fields(db_session, uid, a.key, b.key)
    assert target.key == b.key
    merged = (
        await db_session.execute(
            select(ProfileCustomField).where(ProfileCustomField.key == a.key)
        )
    ).scalar_one()
    assert merged.merged_into == b.key
    words = (await db_session.execute(select(ProfileWording))).scalars().all()
    assert {w.field_key for w in words} == {b.key}
    kept = await _answer(db_session, uid, b.key)
    assert kept.value is False  # the newer answer wins
    gone = await _answer(db_session, uid, a.key)
    assert gone is None or gone.forgotten_at is not None
    # Saving to a merged key lands on the target.
    r = await write.set_answer(db_session, uid, a.key, "Yes", source="you")
    assert r.answer.field_key == b.key


async def test_essays_are_offer_only(db_session, test_user):
    cf = await write.create_custom_field(
        db_session,
        test_user.id,
        "Tell us about a project",
        type="essay",
        created_from="import",
    )
    assert cf.reuse == "offer"


async def test_link_and_unlink_wording(db_session, test_user):
    uid = test_user.id
    w = await write.link_wording(
        db_session,
        uid,
        "What is your age?",
        "age.years",
        from_form=False,
        linked_by="you",
    )
    assert w.field_key == "age.years"
    assert await write.unlink_wording(db_session, uid, w.id)
    assert not await write.unlink_wording(db_session, uid, w.id)
    with pytest.raises(write.UnknownField):
        await write.link_wording(
            db_session, uid, "x y", "no.such", from_form=False, linked_by="you"
        )


async def test_resolve_needs_look(db_session, test_user):
    uid = test_user.id
    r = await write.set_answer(db_session, uid, "auth.citizen", True, source="claude")
    kept = await write.resolve_needs_look(db_session, uid, r.answer.id, "keep")
    assert kept.needs_look is None and kept.confirmed_at is not None
    r = await write.set_answer(
        db_session, uid, "auth.clearance", "None", source="claude"
    )
    changed = await write.resolve_needs_look(
        db_session, uid, r.answer.id, "change", value="Secret"
    )
    assert changed.value == "Secret" and changed.needs_look is None
    r = await write.set_answer(
        db_session, uid, "auth.visa_type", "H-1B", source="claude"
    )
    assert (
        await write.resolve_needs_look(db_session, uid, r.answer.id, "delete") is None
    )
    assert (await _answer(db_session, uid, "auth.visa_type")).forgotten_at is not None


# ── review fixes (PR #238) ───────────────────────────────────────────────
async def test_merge_never_into_itself(db_session, test_user):
    uid = test_user.id
    a = await write.create_custom_field(
        db_session, uid, "A?", type="text", created_from="form"
    )
    b = await write.create_custom_field(
        db_session, uid, "B?", type="text", created_from="form"
    )
    await write.set_answer(db_session, uid, a.key, "kept", source="you")
    await write.merge_fields(db_session, uid, b.key, a.key)
    with pytest.raises(write.BadValue):
        await write.merge_fields(db_session, uid, a.key, b.key)
    assert (await _answer(db_session, uid, a.key)).value == "kept"


async def test_merge_needs_a_field_that_can_hold_it(db_session, test_user):
    uid = test_user.id
    a = await write.create_custom_field(
        db_session, uid, "A?", type="text", created_from="form"
    )
    with pytest.raises(write.NotSaved):
        await write.merge_fields(db_session, uid, a.key, "contact.full_name")
    with pytest.raises(write.BadValue):
        await write.merge_fields(db_session, uid, a.key, "app.why_company")


async def test_derived_sensitive_value_is_unconfirmed_from_a_guess(
    db_session, test_user
):
    from app.profile import read

    uid = test_user.id
    await write.set_answer(db_session, uid, "auth.authorized", True, source="claude")
    await write.set_answer(db_session, uid, "auth.sponsorship", False, source="claude")
    got = await read.values(db_session, uid, ["auth.unrestricted"])
    assert got["auth.unrestricted"].value is True
    assert got["auth.unrestricted"].confirmed is False


async def test_unconfirmed_birth_date_never_overrides_the_user(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "age.over_21", True, source="you")
    await write.set_answer(
        db_session, uid, "age.birth_date", "2010-01-01", source="claude"
    )
    a = await _answer(db_session, uid, "age.over_21")
    assert a.value is True and a.source == "you"


async def test_forget_finds_what_set_answer_saved(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session, uid, "app.referred_by", "Sam", source="you", company_key="Acme"
    )
    gone = await write.forget_answer(
        db_session, uid, "app.referred_by", company_key="Acme"
    )
    assert gone is not None and gone.forgotten_at is not None
    await write.set_answer(db_session, uid, "address.city", "X", source="you")
    job = await _saved_job(db_session, test_user)
    gone = await write.forget_answer(
        db_session, uid, "address.city", saved_job_id=job.id
    )
    assert gone is not None and gone.forgotten_at is not None


async def test_another_users_job_is_never_linked(db_session, test_user):
    from app.services.users import create_user

    other = await create_user(db_session, email="o2@test.dev", name="O")
    theirs = await _saved_job(db_session, other, company="Globex")
    with pytest.raises(write.NeedsJob):
        await write.set_answer(
            db_session,
            test_user.id,
            "app.referred_by",
            "x",
            source="you",
            saved_job_id=theirs.id,
        )
    r = await write.set_answer(
        db_session,
        test_user.id,
        "app.referred_by",
        "x",
        source="you",
        saved_job_id=theirs.id,
        company_key="acme",
    )
    assert r.answer.saved_job_id is None and r.answer.company_key == "acme"


async def test_restore_an_empty_value_forgets(db_session, test_user):
    uid = test_user.id
    await write.set_answer(db_session, uid, "app.how_heard", "LinkedIn", source="you")
    await write.forget_answer(db_session, uid, "app.how_heard")
    back = await write.set_answer(
        db_session, uid, "app.how_heard", "Indeed", source="you"
    )
    a = await write.restore(db_session, uid, back.history_id)
    assert a.forgotten_at is not None and a.value is None
