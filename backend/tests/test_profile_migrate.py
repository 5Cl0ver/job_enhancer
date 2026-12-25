"""The import (spec 083, T013): dry run, apply, idempotence, clashes, and the
write-back rollback round trip (SC-002)."""

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.taught_field import TaughtField
from app.models.user import User
from app.profile import migrate, read, store, write
from app.profile.models import (
    ProfileAnswer,
    ProfileAnswerHistory,
    ProfileCustomField,
    ProfileImportRun,
    ProfileWording,
)

T0 = datetime(2026, 11, 1, tzinfo=UTC)
VETERAN = {"on": True, "choices": ["I am not a protected veteran"]}


def _ca(user, key, text, answer, *, at, **kw):
    return CustomAnswer(
        user_id=user.id,
        question_key=key,
        question_text=text,
        answer=answer,
        updated_at=at,
        **kw,
    )


async def _every_kind(db, user):
    """A user with every kind of legacy row (data-model section 9)."""
    db.add(
        ApplicationProfile(
            user_id=user.id,
            first_name="Robin",
            last_name="Vale",
            phone="+1 555 0100",
            city="Fernwick",
            state="OR",
            min_pay={"amount": 90000, "currency": "USD", "period": "year"},
            desired_salary=95000,
            authorized_to_work=True,
            how_heard="LinkedIn",
            sensitive_answers={"veteran": VETERAN},
            search_place={"text": "Fernwick, OR"},
            search_radius=25,
            search_radius_unit="mi",
            avoid_words=["senior"],
            start_date="ASAP",
            updated_at=T0,
        )
    )
    db.add_all(
        [
            _ca(
                user,
                "@how_heard",
                "How did you hear about us?",
                "Indeed",
                at=T0 + timedelta(days=1),
            ),
            _ca(user, "@first_name", "First Name*", "Robin", at=T0),
            _ca(
                user,
                "careers.acme.com|desired salary",
                "Desired salary",
                "100,000",
                at=T0 + timedelta(days=2),
                host="careers.acme.com",
            ),
            _ca(
                user,
                "boards.greenhouse.io/acme|why do you want to work here",
                "Why do you want to work here?",
                "Your mission",
                at=T0,
            ),
            _ca(
                user,
                "essay|tell us about a project you led",
                "Tell us about a project you led",
                "I led a migration.",
                at=T0,
            ),
            _ca(
                user,
                "what is your favourite colour",
                "What is your favourite colour?",
                "Green",
                at=T0,
                use_count=3,
            ),
            _ca(user, "@m:lift_weight#50lb", "Can you lift 50 lbs?", "Yes", at=T0),
            _ca(
                user,
                "@own:do you have a disability that needs help",
                "Do you have a disability that needs help?",
                "No",
                at=T0,
            ),
            _ca(
                user,
                "@sensitive_veteran",
                "Veteran status",
                "I am a protected veteran",
                at=T0 + timedelta(days=3),
            ),
            _ca(
                user,
                "how many years of python",
                "How many years of Python?",
                "6",
                at=T0,
                source="claude",
            ),
            _ca(
                user,
                "current employer",
                "Current employer",
                "Northwind Labs (continued)",
                at=T0,
            ),
        ]
    )
    db.add(
        ProfileFact(user_id=user.id, question="Earliest start date?", answer="June 1")
    )
    db.add_all(
        [
            TaughtField(
                user_id=user.id,
                site="careers.acme.com",
                fingerprint={"label": "E-mail"},
                profile_key="email",
            ),
            TaughtField(
                user_id=user.id,
                site="careers.acme.com",
                fingerprint={"label": "Favourite shape"},
                answer="Circle",
            ),
        ]
    )
    user.forgotten_answers = ["@m:relatives_here"]
    await db.flush()
    # A code an older version kept: written straight to the table, past the
    # net that now refuses a secret by its words too (spec 093).
    from sqlalchemy import insert

    await (await db.connection()).execute(
        insert(CustomAnswer.__table__).values(
            user_id=user.id,
            question_key="enter the verification code",
            question_text="Enter the verification code",
            answer="481516",
            updated_at=T0,
        )
    )


LEGACY_ROWS = (
    13 + 1 + 12 + 1 + 2
)  # columns (radius unit is part of radius) + self-ID kind + answers + fact + taught


async def _legacy(db, user):
    """Everything in the old tables for one user, as comparable data."""
    p = await db.scalar(
        select(ApplicationProfile).where(ApplicationProfile.user_id == user.id)
    )
    cols = (
        {
            c: getattr(p, c)
            for c in ApplicationProfile.__table__.columns.keys()  # noqa: SIM118
            if c not in ("updated_at", "user_id")
        }
        if p
        else {}
    )
    answers = {
        r.question_key: (r.question_text, r.answer, r.source)
        for r in await db.scalars(
            select(CustomAnswer).where(CustomAnswer.user_id == user.id)
        )
    }
    facts = {
        f.id: (f.question, f.answer)
        for f in await db.scalars(
            select(ProfileFact).where(ProfileFact.user_id == user.id)
        )
    }
    taught = {
        t.id: (t.profile_key, t.answer)
        for t in await db.scalars(
            select(TaughtField).where(TaughtField.user_id == user.id)
        )
    }
    u = await db.get(User, user.id)
    return {
        "cols": cols,
        "answers": answers,
        "facts": facts,
        "taught": taught,
        "forgotten": sorted(u.forgotten_answers or []),
    }


async def _store(db, user):
    rows = lambda m: db.scalars(select(m).where(m.user_id == user.id))  # noqa: E731
    return {
        "answers": sorted(
            (
                a.field_key,
                a.scope,
                a.company_key,
                json.dumps(a.value, sort_keys=True),
                a.value_text,
                a.source,
                a.needs_look,
                a.forgotten_at is None,
                tuple(a.legacy_keys),
                a.seen_count,
                a.use_count,
            )
            for a in await rows(ProfileAnswer)
        ),
        "history": sorted(
            (json.dumps(h.old_value, sort_keys=True), h.reason)
            for h in await rows(ProfileAnswerHistory)
        ),
        "wordings": sorted(
            (w.cleaned, w.field_key) for w in await rows(ProfileWording)
        ),
        "custom": sorted(
            (c.label, c.type, c.reuse) for c in await rows(ProfileCustomField)
        ),
    }


async def test_dry_run_writes_only_the_run_row(db_session, test_user):
    await _every_kind(db_session, test_user)
    before = await _legacy(db_session, test_user)
    run = await migrate.run_user(db_session, test_user, "dry_run")
    assert run.mode == "dry_run" and run.finished_at and run.error is None
    assert (await _store(db_session, test_user))["answers"] == []
    assert (await db_session.scalars(select(ProfileCustomField))).all() == []
    assert await _legacy(db_session, test_user) == before
    assert test_user.profile_store_since is None
    c = run.counts
    placed = (
        c["moved"]
        + c["joined_field"]
        + c["custom"]
        + c["essays"]
        + c["skipped_secret"]
        + c["skipped_junk"]
        + c["taught_hints"]
    )
    assert placed == LEGACY_ROWS == len(run.report)
    assert c["skipped_secret"] == 1 and c["skipped_junk"] == 1


async def test_report_holds_no_values(db_session, test_user):
    await _every_kind(db_session, test_user)
    run = await migrate.run_user(db_session, test_user, "dry_run")
    text = json.dumps(run.report)
    for secret in (
        "481516",
        "Indeed",
        "Green",
        "June 1",
        "Fernwick",
        "90000",
        "+1 555",
        "protected veteran",
        "Your mission",
        "Circle",
    ):
        assert secret not in text


async def test_apply_places_every_row(db_session, test_user):
    await _every_kind(db_session, test_user)
    before = await _legacy(db_session, test_user)
    run = await migrate.run_user(db_session, test_user, "apply")
    assert run.error is None and test_user.profile_store_since is not None
    uid = test_user.id
    v = await read.values(
        db_session,
        uid,
        [
            "pay.expected",
            "app.how_heard",
            "contact.email",
            "selfid.veteran",
            "address.city",
            "wants.radius",
            "avail.start_date",
            "contact.first_name",
        ],
    )
    # D10: one pay figure, min_pay wins; the others wait in history.
    assert v["pay.expected"].value == {
        "amount": 90000,
        "currency": "USD",
        "period": "year",
    }
    assert v["pay.expected"].needs_look == "import_clash"
    # The newer @how_heard wins over the profile column.
    assert v["app.how_heard"].value == "Indeed"
    assert v["app.how_heard"].needs_look == "import_clash"
    # D11: the account email, unconfirmed.
    assert v["contact.email"].value == "user@test.dev"
    assert v["contact.email"].source == "account" and not v["contact.email"].confirmed
    # The profile's own self-ID wins over the @sensitive_ answer.
    assert v["selfid.veteran"].value == VETERAN
    assert v["wants.radius"].value == {"value": 25, "unit": "mi"}
    # The fact "Earliest start date?" is a catalog wording: it joins the
    # field and, newer, wins over the column; "ASAP" waits in history.
    assert v["avail.start_date"].value == "June 1"
    assert v["avail.start_date"].needs_look == "import_clash"
    hist = (await _store(db_session, test_user))["history"]
    assert any('"amount": 95000' in h for h, _ in hist)  # desired_salary kept
    # Claude's answer is unconfirmed; the fact is confirmed.
    py = await store.get_answer(db_session, uid, "exp.years_total")
    assert py is None or py.confirmed_at is None
    facts = [
        a
        for a in await store.user_answers(db_session, uid)
        if any(k.startswith("=fact:") for k in a.legacy_keys)
    ]
    assert len(facts) == 1 and facts[0].confirmed_at is not None
    # Job scope for the company question; offered essay.
    job = await store.get_answer(
        db_session, uid, "app.why_company", company_key="boards.greenhouse.io/acme"
    )
    assert job.value == "Your mission"
    # The forgotten key is a forgotten empty answer.
    lift = await store.get_answer(db_session, uid, "app.relatives_here")
    assert lift is None or lift.forgotten_at is not None
    # Taught boxes know their field.
    taught = {
        t.profile_key or t.answer: t.field_key
        for t in await db_session.scalars(select(TaughtField))
    }
    assert taught["email"] == "contact.email" and taught["Circle"]
    # Nothing old was changed (taught_fields.field_key aside).
    after = await _legacy(db_session, test_user)
    assert after == before
    c = run.counts
    assert c["facts"] == 1 and c["needs_look"] >= 2 and c["wordings"] > 0


async def test_apply_twice_is_the_same_store(db_session, test_user):
    await _every_kind(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    once = await _store(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    assert await _store(db_session, test_user) == once
    runs = (await db_session.scalars(select(ProfileImportRun))).all()
    assert len(runs) == 2


async def test_rollback_writes_back_later_changes(db_session, test_user):
    await _every_kind(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    uid = test_user.id
    await write.set_answer(db_session, uid, "address.city", "Portland", source="you")
    await write.forget_answer(db_session, uid, "app.how_heard")
    cf = await write.create_custom_field(
        db_session, uid, "Do you own a car?", type="yes_no", created_from="form"
    )
    await write.set_answer(
        db_session, uid, cf.key, "Yes", source="form", wording="Do you own a car?"
    )
    run = await migrate.run_user(db_session, test_user, "rollback")
    assert run.error is None and test_user.profile_store_since is None
    after = await _legacy(db_session, test_user)
    assert after["cols"]["city"] == "Portland"
    assert after["cols"]["how_heard"] is None
    assert "@how_heard" not in after["answers"]
    assert "@how_heard" in after["forgotten"]
    assert after["answers"]["do you own a car"][1] == "Yes"
    # The store is kept for a later switch-on.
    assert (await _store(db_session, test_user))["answers"]


async def _clean_user(db, user):
    """A clash-free user: legacy → apply → rollback → the same legacy."""
    db.add(
        ApplicationProfile(
            user_id=user.id,
            first_name="Robin",
            last_name="Vale",
            email="robin@x.dev",
            city="Fernwick",
            min_pay={"amount": 90000, "currency": "USD", "period": "year"},
            desired_salary=90000,
            requires_sponsorship=False,
            notice_period="2 weeks",
            sensitive_answers={"veteran": VETERAN},
            skip_companies=["Globex"],
            languages=[{"language": "Spanish", "overall": 4}],
            updated_at=T0,
        )
    )
    db.add_all(
        [
            _ca(user, "@how_heard", "How did you hear about us?", "", at=T0),
            _ca(
                user,
                "what is your favourite colour",
                "What is your favourite colour?",
                "Green",
                at=T0,
            ),
            _ca(
                user,
                "essay|tell us about a project you led",
                "Tell us about a project you led",
                "I led a migration.",
                at=T0,
            ),
            _ca(
                user,
                "boards.greenhouse.io/acme|why do you want to work here",
                "Why do you want to work here?",
                "Your mission",
                at=T0,
            ),
            _ca(
                user,
                "@own:do you have a disability that needs help",
                "Do you have a disability that needs help?",
                "No",
                at=T0,
            ),
            _ca(
                user,
                "how many years of python",
                "How many years of Python?",
                "6",
                at=T0,
                source="claude",
            ),
        ]
    )
    db.add(
        ProfileFact(
            user_id=user.id,
            question="What was your best project?",
            answer="The billing rebuild",
        )
    )
    await db.flush()


async def test_round_trip(db_session, test_user):
    await _clean_user(db_session, test_user)
    before = await _legacy(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    await migrate.run_user(db_session, test_user, "rollback")
    after = await _legacy(db_session, test_user)
    # An empty legacy answer is junk to the store, so its row is left as it was.
    assert after == before


async def test_a_fact_that_joins_a_column_fills_it_on_write_back(db_session, test_user):
    """The one intended difference of a round trip (Notes from the build):
    a fact that is a catalog wording joins its field, so the column gets it."""
    db_session.add(
        ProfileFact(
            user_id=test_user.id, question="Earliest start date?", answer="June 1"
        )
    )
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    await migrate.run_user(db_session, test_user, "rollback")
    after = await _legacy(db_session, test_user)
    assert after["cols"]["start_date"] == "June 1"
    assert list(after["facts"].values()) == [("Earliest start date?", "June 1")]


# ── review fixes (PR #239) ───────────────────────────────────────────────
async def test_a_secret_taught_box_never_stops_the_import(db_session, test_user):
    db_session.add(
        TaughtField(
            user_id=test_user.id,
            site="x.com",
            fingerprint={"label": "Social Security Number"},
            answer="123-45-6789",
        )
    )
    db_session.add(_ca(test_user, "@how_heard", "How did you hear?", "LinkedIn", at=T0))
    await db_session.flush()
    run = await migrate.run_user(db_session, test_user, "apply")
    # Spec 092: a Social Security number never reaches the table at all, so
    # the import has nothing to skip.
    assert run.error is None and run.counts["skipped_secret"] == 0
    assert (await db_session.scalars(select(TaughtField))).all() == []
    assert (await read.values(db_session, test_user.id, ["app.how_heard"]))[
        "app.how_heard"
    ].value == "LinkedIn"
    assert "123-45-6789" not in json.dumps(await _store(db_session, test_user))


async def test_dry_run_after_apply_says_already(db_session, test_user):
    await _clean_user(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    run = await migrate.run_user(db_session, test_user, "dry_run")
    assert run.counts["already"] > 0
    assert run.counts["moved"] == 0 and run.counts["custom"] == 0


async def test_reapply_after_an_old_table_edit_reuses_the_custom_field(
    db_session, test_user
):
    await _clean_user(db_session, test_user)
    await migrate.run_user(db_session, test_user, "apply")
    await migrate.run_user(db_session, test_user, "rollback")
    essay = await db_session.get(
        CustomAnswer, (test_user.id, "essay|tell us about a project you led")
    )
    essay.answer = "I led two migrations."
    await db_session.flush()
    before = len((await db_session.scalars(select(ProfileCustomField))).all())
    await migrate.run_user(db_session, test_user, "apply")
    after = (await db_session.scalars(select(ProfileCustomField))).all()
    assert len(after) == before


async def test_rollback_keeps_self_id_kinds_the_store_has_no_field_for(
    db_session, test_user
):
    db_session.add(
        ApplicationProfile(
            user_id=test_user.id,
            sensitive_answers={
                "veteran": VETERAN,
                "future_kind": {"on": True, "choices": ["x"]},
            },
            updated_at=T0,
        )
    )
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    await migrate.run_user(db_session, test_user, "rollback")
    p = await db_session.scalar(select(ApplicationProfile))
    assert set(p.sensitive_answers) == {"veteran", "future_kind"}


async def test_a_fact_is_listed_once(db_session, test_user):
    from app.profile import legacy

    db_session.add(
        ProfileFact(user_id=test_user.id, question="Best project?", answer="Billing")
    )
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    fact = (await db_session.scalars(select(ProfileFact))).one()
    fact.answer = "Search"
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    rows = await legacy.fact_rows(db_session, test_user.id)
    assert [r["id"] for r in rows] == [fact.id]


async def test_reapply_after_rollback_adds_no_noise(db_session, test_user):
    """Live test (2026-12-16): after a rollback, desired_salary holds the one
    pay figure; applying again must not log 80,000 -> 80,000 as a clash, nor
    put a settled pay answer back in Needs a look."""
    db_session.add(
        ApplicationProfile(
            user_id=test_user.id,
            min_pay={"amount": 80000, "currency": "USD", "period": "year"},
            desired_salary=95000,
            updated_at=T0,
        )
    )
    db_session.add(
        _ca(
            test_user,
            "careers.acme.com|desired salary",
            "Desired salary",
            "100,000",
            at=T0,
            host="careers.acme.com",
        )
    )
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    pay = await store.get_answer(db_session, test_user.id, "pay.expected")
    assert pay.needs_look == "import_clash"
    await write.confirm_answer(db_session, test_user.id, pay.id)  # the user settles it
    await migrate.run_user(db_session, test_user, "rollback")
    before = (await _store(db_session, test_user))["history"]
    run = await migrate.run_user(db_session, test_user, "apply")
    assert run.error is None
    assert (await _store(db_session, test_user))["history"] == before
    assert (
        await store.get_answer(db_session, test_user.id, "pay.expected")
    ).needs_look is None


async def test_reapply_flags_a_newer_old_value_that_replaces_a_settled_answer(
    db_session, test_user
):
    """Review of the live-test fixes: after a rollback, an old-table value
    changed to something new still replaces the answer (newer wins) and is
    flagged, so the user sees it."""
    db_session.add(
        ApplicationProfile(user_id=test_user.id, city="Fernwick", updated_at=T0)
    )
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    await migrate.run_user(db_session, test_user, "rollback")
    p = await db_session.scalar(select(ApplicationProfile))
    p.city = "Portland"
    p.updated_at = T0 + timedelta(days=30)
    await db_session.flush()
    await migrate.run_user(db_session, test_user, "apply")
    city = await store.get_answer(db_session, test_user.id, "address.city")
    assert city.value == "Portland" and city.needs_look == "import_clash"
