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


# ── spec 084, T014: the bundle's new parts when the matcher is on ─────────
async def _saved_job(db, user, company):
    from app.models.job_listing import JobListing
    from app.models.saved_job import SavedJob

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


NEW_PARTS = {"job_fields", "needs_confirm"}


async def test_bundle_is_083s_while_the_matcher_is_not_on(db_session, test_user):
    await _fill(db_session, test_user)
    plain = await read.autofill_bundle(db_session, test_user)
    off = await read.autofill_bundle(db_session, test_user, matcher_on=False)
    assert off == plain
    assert not NEW_PARTS & set(off)
    assert all(f["source"] != "derived" for f in off["fields"].values())


async def test_bundle_with_the_matcher_on(db_session, test_user):
    uid = test_user.id
    await _fill(db_session, test_user)
    await _resume(
        db_session,
        test_user,
        master=True,
        text="master",
        history={"jobs": [], "skills": ["Python", "SQL"]},
    )
    await write.set_answer(db_session, uid, "auth.sponsorship", False, source="you")
    # Saved by Claude: sensitive and not confirmed yet.
    await write.set_answer(db_session, uid, "auth.citizen", True, source="claude")
    job = await _saved_job(db_session, test_user, "Larkspur")
    await write.set_answer(
        db_session,
        uid,
        "app.why_company",
        "Your quills are the best.",
        source="you",
        saved_job_id=job.id,
    )
    plain = await read.autofill_bundle(db_session, test_user)
    on = await read.autofill_bundle(db_session, test_user, matcher_on=True)

    # Everything 083 had is still there, the same; the version moves, so a
    # Job Catcher holding the 083 bundle fetches the new one.
    assert on["version"] != plain["version"]
    for key, value in plain.items():
        if key not in ("fields", "version"):
            assert on[key] == value, key
    for key, value in plain["fields"].items():
        assert on["fields"][key] == value, key
    assert set(on) - set(plain) == NEW_PARTS

    # Derived fields, worked out, with source "derived".
    derived = {k: v for k, v in on["fields"].items() if v["source"] == "derived"}
    assert derived["contact.full_name"]["value"] == "Robin Vale"
    assert derived["contact.full_name"]["confirmed"] is True
    assert derived["address.location"]["value"] == "Fernwick, OR"
    assert derived["exp.skills"]["value"] == ["Python", "SQL"]
    assert derived["auth.unrestricted"]["value"] is True
    # Worked out from an unconfirmed sensitive answer: left out (D14).
    assert "auth.citizen_or_resident" not in derived
    assert set(derived) <= {k for k in on["fields"] if k not in plain["fields"]}

    # The job answers, for Job Catcher to use on that job's page only.
    assert on["job_fields"] == [
        {
            "field_key": "app.why_company",
            "value": "Your quills are the best.",
            "value_text": "Your quills are the best.",
            "saved_job_id": str(job.id),
            "company_key": "larkspur",
            "confirmed": True,
        }
    ]
    # Keys only, never the value.
    assert on["needs_confirm"] == ["auth.citizen"]


async def test_a_forgotten_company_answer_never_hides_the_live_one(
    db_session, test_user
):
    """values(): a forgotten company answer never beats the live everywhere
    one (PR 1 review). ``_load`` already leaves forgotten rows out; the
    company map filters them too, as the saved-job map does, so this holds
    whatever ``_load`` reads."""
    from app.profile import store

    uid = test_user.id
    await store.save_answer(
        db_session, uid, "app.why_company", "Everywhere", source="you"
    )
    change = await store.save_answer(
        db_session,
        uid,
        "app.why_company",
        "For Acme",
        source="you",
        scope="job",
        company_key="acme",
    )
    got = await read.values(db_session, uid, ["app.why_company"], company_key="acme")
    assert got["app.why_company"].value == "For Acme"
    await store.forget(db_session, change.answer, changed_by="you")
    got = await read.values(db_session, uid, ["app.why_company"], company_key="acme")
    assert got["app.why_company"].value == "Everywhere"
