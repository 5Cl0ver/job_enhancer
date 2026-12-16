"""The read API (spec 083, T008)."""

from datetime import date
from types import SimpleNamespace

from app.models.resume import Resume
from app.profile import read, write

SENSITIVE_VALUES = ("I am not a protected veteran", "H-1B")


async def _resume(db, user, *, master=False, active=False, text="", history=None):
    r = Resume(
        user_id=user.id,
        filename="r.pdf",
        mime_type="application/pdf",
        file_size_bytes=1,
        extracted_text=text,
        is_master=master,
        is_active=active,
        parsed_history=history,
    )
    db.add(r)
    await db.flush()
    return r


async def _fill(db, user):
    uid = user.id
    s = write.set_answer
    await s(db, uid, "contact.first_name", "Robin", source="you")
    await s(db, uid, "contact.last_name", "Vale", source="you")
    await s(db, uid, "contact.preferred_name", "Rob", source="you")
    await s(db, uid, "contact.email", "robin@work.example", source="you")
    await s(db, uid, "contact.phone", "+1 555 0100", source="you")
    await s(db, uid, "address.line1", "1 Main St", source="you")
    await s(db, uid, "address.city", "Fernwick", source="you")
    await s(db, uid, "address.state", "OR", source="you")
    await s(db, uid, "links.github", "https://github.com/rvale", source="you")
    await s(db, uid, "pay.expected", {"amount": 90000, "currency": "USD"}, source="you")
    await s(db, uid, "auth.authorized", True, source="you")
    await s(db, uid, "auth.visa_type", "H-1B", source="you")
    await s(
        db,
        uid,
        "selfid.veteran",
        {"on": True, "choices": ["I am not a protected veteran"]},
        source="you",
    )
    await s(db, uid, "avail.notice_period", "2 weeks", source="you")
    await s(
        db,
        uid,
        "app.how_heard",
        "LinkedIn",
        source="you",
        wording="How did you hear about us?",
    )
    await s(db, uid, "wants.avoid_words", ["senior"], source="you")
    cf = await write.create_custom_field(
        db, uid, "Earliest start date?", type="text", created_from="claude"
    )
    await s(db, uid, cf.key, "June 1", source="you", wording="Earliest start date?")
    return cf


async def test_get_profile_sections_and_answers(db_session, test_user):
    cf = await _fill(db_session, test_user)
    view = await read.get_profile(db_session, test_user, include_sensitive=True)
    assert [s.id for s in view.sections][-2:] == ["other", "essays"]
    fields = {f.key: f for s in view.sections for f in s.fields}
    assert fields["address.city"].answer.value == "Fernwick"
    assert fields["app.how_heard"].also_answers[0].text == "How did you hear about us?"
    assert fields[cf.key].answer.value == "June 1"
    assert fields["selfid.veteran"].answer is not None

    hidden = await read.get_profile(db_session, test_user, include_sensitive=False)
    fields = {f.key: f for s in hidden.sections for f in s.fields}
    assert fields["selfid.veteran"].answer is None
    assert fields["auth.visa_type"].answer is None


async def test_answer_for_job_first_and_forgotten(db_session, test_user):
    uid = test_user.id
    await write.set_answer(
        db_session, uid, "app.why_company", "Mission", source="you", company_key="acme"
    )
    a = await read.answer_for(db_session, uid, "app.why_company", company_key="acme")
    assert a.value == "Mission" and a.scope == "job"
    assert await read.answer_for(db_session, uid, "app.why_company") is None
    await write.set_answer(db_session, uid, "address.city", "X", source="you")
    await write.forget_answer(db_session, uid, "address.city")
    assert await read.answer_for(db_session, uid, "address.city") is None


async def test_derived_age_and_names(db_session, test_user):
    uid = test_user.id
    assert await read.answer_for(db_session, uid, "age.years") is None
    born = date(date.today().year - 30, 1, 1).isoformat()
    await write.set_answer(db_session, uid, "age.birth_date", born, source="you")
    await write.set_answer(db_session, uid, "contact.first_name", "Robin", source="you")
    await write.set_answer(db_session, uid, "contact.last_name", "Vale", source="you")
    got = await read.values(
        db_session, uid, ["age.years", "age.over_21", "contact.full_name"]
    )
    assert got["age.years"].value == 30 and got["age.years"].source == "derived"
    assert got["age.over_21"].value is True
    assert got["contact.full_name"].value == "Robin Vale"


async def test_experience_reads_the_master(db_session, test_user):
    await _resume(db_session, test_user, active=True, text="usual")
    await _resume(
        db_session,
        test_user,
        master=True,
        text="master",
        history={"jobs": [], "skills": ["Python"]},
    )
    exp = await read.experience(db_session, test_user.id)
    assert exp.resume.extracted_text == "master"
    assert exp.skills == ["Python"]


async def test_ai_safe_answers_leave_out_sensitive_and_forgotten(db_session, test_user):
    await _fill(db_session, test_user)
    await write.forget_answer(db_session, test_user.id, "avail.notice_period")
    safe = await read.ai_safe_answers(db_session, test_user.id)
    keys = {a.field_key for a in safe}
    assert "app.how_heard" in keys
    assert not keys & {"selfid.veteran", "auth.authorized", "auth.visa_type"}
    assert "avail.notice_period" not in keys


async def test_personal_details(db_session, test_user):
    await _fill(db_session, test_user)
    names, private = await read.personal_details(db_session, test_user)
    assert {"Robin", "Vale", "Rob", "Test User"} <= set(names)
    assert {"robin@work.example", "user@test.dev", "+1 555 0100", "1 Main St"} <= set(
        private
    )


async def test_master_profile_text(db_session, test_user):
    await _fill(db_session, test_user)
    await _resume(db_session, test_user, master=True, text="Engineer at Northwind")
    text = await read.master_profile_text(db_session, test_user)
    assert "- Email: robin@work.example" in text
    assert "user@test.dev" not in text
    assert "90,000" in text
    assert "Engineer at Northwind" in text
    assert '"Earliest start date?" -> June 1 [id: ' in text
    for v in SENSITIVE_VALUES:
        assert v not in text
    assert "Authorized to work" not in text


async def test_tailoring_context(db_session, test_user):
    await _fill(db_session, test_user)
    ctx = await read.tailoring_context(db_session, test_user)
    assert ctx.goes_by == "Rob Vale"
    assert ctx.email == "robin@work.example"
    assert "robin@work.example" in ctx.contact_line
    assert all(a.field_key != "selfid.veteran" for a in ctx.answers)


async def test_search_settings_floor_from_the_profile(db_session, test_user):
    await _fill(db_session, test_user)
    eff = await read.search_settings(db_session, test_user)
    assert eff.min_pay == {"amount": 90000, "currency": "USD", "period": "year"}
    assert eff.min_pay_from == "profile"
    assert eff.avoid_words == ["senior"]
    bot = SimpleNamespace(
        min_pay={"amount": 50, "currency": "USD", "period": "hour"},
        place=None,
        radius=None,
        remote=None,
        rules=None,
    )
    eff = await read.search_settings(db_session, test_user, bot=bot)
    assert eff.min_pay_from == "bot"


async def test_profile_row_matches_legacy_columns(db_session, test_user):
    await _fill(db_session, test_user)
    row = await read.profile_row(db_session, test_user)
    assert row.first_name == "Robin" and row.email == "robin@work.example"
    assert row.min_pay == {"amount": 90000, "currency": "USD", "period": "year"}
    assert row.desired_salary == 90000
    assert row.authorized_to_work is True
    assert row.sensitive_answers == {
        "veteran": {"on": True, "choices": ["I am not a protected veteran"]}
    }


# ── live test fixes (2026-12-16): legal and personal custom answers ───────
async def test_legal_and_personal_custom_answers_never_reach_claude(
    db_session, test_user
):
    uid = test_user.id
    asked = [
        ("Have you ever been convicted of a felony?", "No"),
        ("What kind of visa do you currently hold?", "US Citizen"),
        ("Would you like to receive communications via SMS and/or WhatsApp?", "Yes"),
        # A vague question whose answer says it all.
        ("Identify Your Current Status", "U.S. Citizen"),
        ("Favourite office plant?", "Fern"),
    ]
    for question, answer in asked:
        cf = await write.create_custom_field(
            db_session, uid, question, type="text", created_from="form"
        )
        await write.set_answer(
            db_session, uid, cf.key, answer, source="form", wording=question
        )
    safe = {a.question for a in await read.ai_safe_answers(db_session, uid)}
    assert safe == {"Favourite office plant?"}
    text = await read.master_profile_text(db_session, test_user)
    assert "Fern" in text
    for word in ("felony", "visa", "SMS", "Current Status"):
        assert word not in text
    ctx = await read.tailoring_context(db_session, test_user)
    assert {a.question for a in ctx.answers} == {"Favourite office plant?"}


async def test_the_catalog_decides_for_its_own_fields(db_session, test_user):
    """A driver's license is a catalog field the catalog calls not sensitive:
    its answer stays in the AI-safe list even though its words are legal-ish."""
    await write.set_answer(
        db_session,
        test_user.id,
        "legal.drivers_license",
        True,
        source="form",
        wording="Do you have a valid Driver's License?",
    )
    keys = {a.field_key for a in await read.ai_safe_answers(db_session, test_user.id)}
    assert "legal.drivers_license" in keys


def test_private_question_rule():
    assert read.private_question("May we contact you by SMS?")
    # Every pattern counts on its own: "certify" doesn't hide the age.
    assert read.private_question("I certify that I am at least 18 years of age")
    assert not read.private_question("Favourite office plant?")
    assert not read.private_question("Desired salary")
    # A short answer can say what a vague question asked...
    assert read.private_answer("U.S. Citizen")
    # ...but ordinary answers that merely mention such words are kept.
    assert not read.private_answer("Built a fraud model for a bank")
    assert not read.private_answer("18 years")
    assert not read.private_answer("A minor in math")
    long = "I organised a hackathon on citizenship data for the city council in 2024."
    assert not read.private_answer(long)
