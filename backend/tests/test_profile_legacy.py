"""The legacy mapping (spec 083, T012, data-model section 9): where every
kind of old row lands in the store."""

import uuid

import pytest

from app.profile import legacy, write


async def _place(db, user, key, text="", **kw):
    return await legacy.key_to_field(db, user.id, key, text, **kw)


@pytest.mark.parametrize(
    ("key", "text", "field", "flip"),
    [
        ("@first_name", "First Name*", "contact.first_name", False),
        ("@email_confirm", "Confirm email", "contact.email", False),
        ("@desired_salary", "Desired salary", "pay.expected", False),
        ("@how_heard", "How did you hear about us?", "app.how_heard", False),
        ("@background_check", "Background check?", "legal.background_check", False),
        ("@authorized_to_work", "Authorized?", "auth.authorized", False),
        ("@not_authorized_to_work", "Not authorized?", "auth.authorized", True),
        ("@no_sponsorship_needed", "No sponsorship?", "auth.sponsorship", True),
        ("@sensitive_veteran", "Veteran status", "selfid.veteran", False),
        ("@sensitive_sms_consent", "Text me?", "consent.sms", False),
        ("@m:lift_weight", "Can you lift heavy things?", "avail.lift", False),
        ("@m:salary", "Pay?", "pay.expected", False),
    ],
)
async def test_known_keys(db_session, test_user, key, text, field, flip):
    p = await _place(db_session, test_user, key, text)
    assert (p.field_key, p.flip, p.scope) == (field, flip, "everywhere")
    assert p.custom is None


async def test_meaning_with_detail_is_its_own_custom_field(db_session, test_user):
    p = await _place(
        db_session, test_user, "@m:lift_weight#50lb", "Can you lift 50 lbs?"
    )
    assert p.field_key is None and p.custom.label == "Can you lift 50 lbs?"
    q = await _place(
        db_session, test_user, "@m:lift_weight#25lb", "Can you lift 25 lbs?"
    )
    assert q.custom.label != p.custom.label


async def test_own_keys(db_session, test_user):
    p = await _place(
        db_session, test_user, "@own:are you at least 18", "Are you at least 18?"
    )
    assert p.field_key == "age.over_18"
    q = await _place(
        db_session,
        test_user,
        "@own:do you have a disability that needs help",
        "Do you have a disability that needs help?",
    )
    assert q.field_key is None and q.custom.sensitive is True


async def test_site_keys(db_session, test_user):
    p = await _place(
        db_session, test_user, "careers.acme.com|desired salary", "Desired salary"
    )
    assert (p.field_key, p.scope) == ("pay.expected", "everywhere")
    q = await _place(
        db_session,
        test_user,
        "boards.greenhouse.io/acme|why do you want to work here",
        "Why do you want to work here?",
    )
    assert q.scope == "job" and q.company_key == "boards.greenhouse.io/acme"
    r = await _place(
        db_session,
        test_user,
        "careers.acme.com|have you previously worked for this company",
        "Have you previously worked for this company?",
    )
    assert (r.field_key, r.scope) == ("app.worked_here_before", "job")


async def test_essay_and_plain_keys(db_session, test_user):
    p = await _place(
        db_session,
        test_user,
        "essay|tell us about a project you led",
        "Tell us about a project you led",
    )
    assert p.custom.type == "essay" and p.custom.reuse == "offer"
    q = await _place(db_session, test_user, "what is your age", "What is your age?")
    assert q.field_key == "age.years" or q.field_key == "age.birth_date" or q.custom
    r = await _place(
        db_session, test_user, "favourite office plant", "Favourite office plant?"
    )
    assert r.field_key is None and r.custom.type == "text"
    s = await _place(
        db_session,
        test_user,
        "can you work weekends",
        "Can you work weekends?",
        options=["Yes", "No"],
    )
    assert s.custom is None or s.custom.type == "yes_no"


async def test_plain_matches_own_wording_first(db_session, test_user):
    await write.link_wording(
        db_session,
        test_user.id,
        "Favourite office plant?",
        "links.other",
        from_form=False,
        linked_by="you",
    )
    p = await _place(
        db_session, test_user, "favourite office plant", "Favourite office plant?"
    )
    assert p.field_key == "links.other"


async def test_company_question_without_a_site_is_offered_only(db_session, test_user):
    p = await _place(
        db_session,
        test_user,
        "why do you want to work here",
        "Why do you want to work here?",
    )
    assert p.field_key is None and p.custom.reuse == "offer"


async def test_flip_values():
    assert legacy.flip_value("Yes") == "No"
    assert legacy.flip_value("no") == "Yes"
    assert legacy.flip_value(True) is False
    assert legacy.flip_value("I am authorized") == "I am authorized"


async def test_custom_answer_rows_round_trip_shape(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session,
        uid,
        "app.how_heard",
        "LinkedIn",
        source="form",
        legacy_key="@how_heard",
        wording="How did you hear about us?",
        value_text="LinkedIn",
    )
    await write.set_answer(
        db_session,
        uid,
        "auth.authorized",
        "Yes",
        source="form",
        legacy_key="@not_authorized_to_work",
        value_text="Yes",
    )
    await write.set_answer(db_session, uid, "address.city", "Fernwick", source="you")
    rows = {
        r["question_key"]: r for r in await legacy.custom_answer_rows(db_session, uid)
    }
    assert rows["@how_heard"]["answer"] == "LinkedIn"
    assert rows["@how_heard"]["question_text"] == "How did you hear about us?"
    assert rows["@not_authorized_to_work"]["answer"] == "No"
    assert "@city" not in rows and all(not k.startswith("=") for k in rows)


async def test_job_answer_row_is_site_keyed(db_session, test_user):
    await write.set_answer(
        db_session,
        test_user.id,
        "app.why_company",
        "Mission",
        source="form",
        company_key="careers.acme.com",
        wording="Why do you want to work here?",
    )
    rows = await legacy.custom_answer_rows(db_session, test_user.id)
    assert [r["question_key"] for r in rows] == [
        "careers.acme.com|why do you want to work here"
    ]


async def test_fact_rows(db_session, test_user):
    uid = test_user.id
    fid = uuid.uuid4()
    cf = await write.create_custom_field(
        db_session, uid, "Earliest start?", type="text", created_from="import"
    )
    await write.set_answer(
        db_session,
        uid,
        cf.key,
        "June 1",
        source="import",
        wording="Earliest start?",
        legacy_key=f"=fact:{fid}",
        source_detail=f"profile_facts:{fid}",
    )
    facts = await legacy.fact_rows(db_session, uid)
    assert facts[0]["id"] == fid and facts[0]["answer"] == "June 1"
    assert facts[0]["question"] == "Earliest start?"


# ── live test fixes (2026-12-16) ──────────────────────────────────────────
@pytest.mark.parametrize(
    "question",
    [
        "Have you ever been convicted of a felony?",
        "What's your citizenship / employment eligibility?",
        "Would you like to receive communications via SMS and/or WhatsApp?",
        "Do you have a disability?",
    ],
)
async def test_legal_and_personal_questions_become_sensitive_custom_fields(
    db_session, test_user, question
):
    from app.profile import catalog

    p = await _place(db_session, test_user, legacy.legacy_key(question), question)
    if p.field_key is not None:  # an exact catalog wording: its own sensitive field
        assert catalog.field(p.field_key).sensitive is True
    else:
        assert p.custom.sensitive is True


async def test_an_ordinary_question_stays_ordinary(db_session, test_user):
    p = await _place(
        db_session, test_user, "favourite office plant", "Favourite office plant?"
    )
    assert p.custom.sensitive is False
