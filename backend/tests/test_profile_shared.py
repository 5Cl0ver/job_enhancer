"""Shared wordings (spec 083, T029, research D9)."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.profile import shared, store, write
from app.profile.interfaces import ExactMatcher, Question
from app.profile.models import ProfileWording
from app.services.users import create_user

OLD = datetime.now(UTC) - timedelta(days=30)
Q = "What is the total of years you have worked?"


async def _people(db, n, *, age=OLD):
    out = []
    for i in range(n):
        u = await create_user(
            db, email=f"p{uuid.uuid4().hex[:8]}@test.dev", name=f"P{i}"
        )
        u.created_at = age
        out.append(u)
    await db.flush()
    return out


async def _link(db, user, text, key, *, from_form=True):
    await write.link_wording(
        db,
        user.id,
        text,
        key,
        site="jobs.example.com",
        from_form=from_form,
        linked_by="form",
    )


async def _shared(db):
    return {w.cleaned: w for w in await store.shared_wordings(db)}


async def test_three_people_share_a_wording(db_session):
    a, b, c = await _people(db_session, 3)
    for u in (a, b):
        await _link(db_session, u, Q, "exp.years_total")
    assert await shared.promote(db_session) == 0
    await _link(db_session, c, Q, "exp.years_total")
    assert await shared.promote(db_session) == 1
    (row,) = (await _shared(db_session)).values()
    assert row.field_key == "exp.years_total" and row.people == 3
    assert row.user_id is None and row.linked_by == "shared"
    # A fourth person now matches it with no link of their own.
    (d,) = await _people(db_session, 1)
    (m,) = await ExactMatcher().match(db_session, d.id, [Question("1", Q)])
    assert (m.field_key, m.layer) == ("exp.years_total", "shared_wording")


async def test_new_accounts_and_app_typed_links_dont_count(db_session):
    young = await _people(db_session, 3, age=datetime.now(UTC) - timedelta(days=2))
    for u in young:
        await _link(db_session, u, Q, "exp.years_total")
    old = await _people(db_session, 3)
    for u in old:
        await _link(db_session, u, Q, "exp.years_total", from_form=False)
    assert await shared.promote(db_session) == 0


async def test_a_rival_field_blocks_sharing(db_session):
    people = await _people(db_session, 5)
    for u in people[:3]:
        await _link(db_session, u, Q, "exp.years_total")
    for u in people[3:]:
        await _link(db_session, u, Q, "avail.notice_period")
    assert await shared.promote(db_session) == 0


async def test_custom_fields_are_never_shared(db_session):
    people = await _people(db_session, 3)
    for u in people:
        cf = await write.create_custom_field(
            db_session, u.id, "Lift 50 lbs?", type="yes_no", created_from="form"
        )
        await _link(db_session, u, "Lift 50 lbs?", cf.key)
    assert await shared.promote(db_session) == 0


async def test_never_a_value_and_sensitive_only_as_a_link(db_session):
    people = await _people(db_session, 3)
    for u in people:
        await write.set_answer(
            db_session,
            u.id,
            "selfid.veteran",
            {"on": True, "choices": ["Secret-choice"]},
            source="form",
            wording="Your veteran status, please",
            site="jobs.example.com",
        )
    assert await shared.promote(db_session) == 1
    rows = (
        await db_session.scalars(
            select(ProfileWording).where(ProfileWording.user_id.is_(None))
        )
    ).all()
    assert len(rows) == 1
    flat = str({c.name: getattr(rows[0], c.name) for c in ProfileWording.__table__.c})
    assert "Secret-choice" not in flat and "jobs.example.com" not in flat


async def test_a_dispute_later_withdraws_it(db_session):
    people = await _people(db_session, 5)
    for u in people[:3]:
        await _link(db_session, u, Q, "exp.years_total")
    await shared.promote(db_session)
    for u in people[3:]:
        await _link(db_session, u, Q, "avail.notice_period")
    await shared.promote(db_session)
    assert await _shared(db_session) == {}


async def test_deleted_with_the_account(db_session):
    people = await _people(db_session, 3)
    for u in people:
        await _link(db_session, u, Q, "exp.years_total")
    await shared.promote(db_session)
    people[0].deleted_at = datetime.now(UTC)
    await db_session.flush()
    await shared.promote(db_session)
    assert await _shared(db_session) == {}


# ── review fixes (PR #241) ───────────────────────────────────────────────
async def test_a_move_in_the_app_is_not_a_form_vote(db_session):
    people = await _people(db_session, 3)
    for u in people:
        await _link(db_session, u, Q, "avail.notice_period")
        await write.link_wording(
            db_session, u.id, Q, "exp.years_total", from_form=False, linked_by="you"
        )
    assert await shared.promote(db_session) == 0


async def test_never_over_a_catalog_wording(db_session):
    people = await _people(db_session, 3)
    for u in people:
        await _link(db_session, u, "First name", "contact.email")
    assert await shared.promote(db_session) == 0
