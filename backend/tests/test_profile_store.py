"""The store's low-level writes (spec 083, T006): answers, history, forget,
restore, the partial unique indexes, and who the store serves."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.models.usage import AppSetting
from app.profile import store, switch
from app.profile.models import ProfileAnswer, ProfileAnswerHistory
from app.services.users import create_user


async def _history(db, answer_id):
    rows = await db.execute(
        select(ProfileAnswerHistory)
        .where(ProfileAnswerHistory.answer_id == answer_id)
        .order_by(ProfileAnswerHistory.created_at, ProfileAnswerHistory.id)
    )
    return list(rows.scalars())


async def test_insert_then_update_keeps_history(db_session, test_user):
    uid = test_user.id
    first = await store.save_answer(
        db_session, uid, "address.city", "Fernwick", value_text="Fernwick", source="you"
    )
    assert first.changed and first.previous_value is None
    assert first.answer.confirmed_at is not None  # typed by the user (D14)
    assert await _history(db_session, first.answer.id) == []

    second = await store.save_answer(
        db_session,
        uid,
        "address.city",
        "Portland",
        value_text="Portland",
        source="form",
    )
    assert second.answer.id == first.answer.id
    assert second.changed and second.previous_value == "Fernwick"
    (h,) = await _history(db_session, first.answer.id)
    assert (h.old_value, h.new_value, h.changed_by, h.reason) == (
        "Fernwick",
        "Portland",
        "form",
        "form_change",
    )
    assert second.history_id == h.id


async def test_same_value_only_counts(db_session, test_user):
    uid = test_user.id
    a = await store.save_answer(db_session, uid, "links.github", "gh/x", source="you")
    again = await store.save_answer(
        db_session, uid, "links.github", "gh/x", source="form"
    )
    assert not again.changed
    assert again.answer.seen_count == 2
    assert await _history(db_session, a.answer.id) == []


async def test_history_keeps_50(db_session, test_user):
    uid = test_user.id
    for i in range(55):
        r = await store.save_answer(db_session, uid, "pay.current", i, source="you")
    rows = await _history(db_session, r.answer.id)
    assert len(rows) == 50
    assert rows[-1].new_value == 54


async def test_import_history_is_never_trimmed(db_session, test_user):
    uid = test_user.id
    a = await store.save_answer(db_session, uid, "pay.current", 1, source="you")
    await store.add_history(
        db_session,
        a.answer,
        old_value=0,
        old_source="import",
        changed_by="import",
        reason="import_clash",
    )
    for i in range(60):
        await store.save_answer(db_session, uid, "pay.current", i + 2, source="you")
    rows = await _history(db_session, a.answer.id)
    assert any(r.reason == "import_clash" for r in rows)


async def test_claude_never_overwrites_the_user(db_session, test_user):
    uid = test_user.id
    await store.save_answer(
        db_session, uid, "avail.start_date", "2027-01-04", source="you"
    )
    r = await store.save_answer(
        db_session, uid, "avail.start_date", "2027-02-01", source="claude"
    )
    assert not r.changed and r.answer.value == "2027-01-04"


async def test_forget_is_soft_and_claude_cannot_bring_it_back(db_session, test_user):
    uid = test_user.id
    a = await store.save_answer(
        db_session, uid, "app.how_heard", "LinkedIn", source="you"
    )
    await store.forget(db_session, a.answer, changed_by="you")
    assert a.answer.value is None and a.answer.forgotten_at is not None
    (h,) = await _history(db_session, a.answer.id)
    assert (h.old_value, h.reason) == ("LinkedIn", "forget")

    r = await store.save_answer(
        db_session, uid, "app.how_heard", "Indeed", source="claude"
    )
    assert not r.changed and r.answer.forgotten_at is not None
    r = await store.save_answer(
        db_session, uid, "app.how_heard", "Indeed", source="you"
    )
    assert r.changed and r.answer.forgotten_at is None and r.answer.value == "Indeed"


async def test_restore_puts_the_old_value_back(db_session, test_user):
    uid = test_user.id
    await store.save_answer(db_session, uid, "address.city", "Fernwick", source="you")
    r = await store.save_answer(
        db_session, uid, "address.city", "Portland", source="you"
    )
    back = await store.restore(db_session, uid, r.history_id)
    assert back.value == "Fernwick" and back.source == "restore"
    assert (
        await store.restore(db_session, test_user.id.__class__(int=1), r.history_id)
        is None
    )


async def test_restore_refuses_another_users_history(db_session, test_user):
    other = await create_user(db_session, email="o@test.dev", name="O")
    await store.save_answer(db_session, other.id, "address.city", "A", source="you")
    r = await store.save_answer(db_session, other.id, "address.city", "B", source="you")
    assert await store.restore(db_session, test_user.id, r.history_id) is None


async def test_job_scope_is_its_own_row(db_session, test_user):
    uid = test_user.id
    await store.save_answer(
        db_session,
        uid,
        "app.why_company",
        "Mission",
        source="you",
        scope="job",
        company_key="acme",
    )
    await store.save_answer(
        db_session,
        uid,
        "app.why_company",
        "Product",
        source="you",
        scope="job",
        company_key="globex",
    )
    n = await db_session.scalar(
        select(func.count())
        .select_from(ProfileAnswer)
        .where(ProfileAnswer.user_id == uid)
    )
    assert n == 2
    got = await store.get_answer(db_session, uid, "app.why_company", company_key="acme")
    assert got.value == "Mission"


async def test_partial_unique_indexes(db_session, test_user):
    uid = test_user.id
    db_session.add(ProfileAnswer(user_id=uid, field_key="x.y", source="you"))
    db_session.add(ProfileAnswer(user_id=uid, field_key="x.y", source="you"))
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()


async def test_custom_field_key(db_session, test_user):
    cf = await store.create_custom_field(
        db_session,
        test_user.id,
        "Can you lift 50 lbs?",
        type="yes_no",
        reuse="everywhere",
        created_from="form",
    )
    assert cf.key.startswith("custom.") and len(cf.key) == 15
    assert cf.key[7:].isalnum() and cf.key[7:] == cf.key[7:].lower()
    assert (await store.get_custom_field(db_session, test_user.id, cf.key)).id == cf.id


async def test_wording_relink_moves_it(db_session, test_user):
    uid = test_user.id
    w = await store.upsert_wording(
        db_session,
        uid,
        "What is your age?",
        "custom.aaaaaaaa",
        linked_by="form",
        site="jobs.example.com",
        from_form=True,
    )
    w2 = await store.upsert_wording(
        db_session,
        uid,
        "what is your AGE",
        "age.years",
        linked_by="you",
    )
    assert w2.id == w.id and w2.field_key == "age.years" and w2.times_seen == 2
    assert w2.sites_seen == ["jobs.example.com"]


async def test_uses_store_needs_switch_on_and_user_moved(db_session, test_user):
    # Spec 088: no row is on; a user not moved yet is still not served.
    assert await switch.mode(db_session) == "on"
    assert not await switch.uses_store(db_session, test_user)
    await switch.set_mode(db_session, "off")
    test_user.profile_store_since = datetime.now(UTC)
    assert not await switch.uses_store(db_session, test_user)
    test_user.profile_store_since = None
    await switch.set_mode(db_session, "on")
    assert not await switch.uses_store(db_session, test_user)
    test_user.profile_store_since = datetime.now(UTC)
    assert await switch.uses_store(db_session, test_user)
    await switch.set_mode(db_session, "shadow")
    assert not await switch.uses_store(db_session, test_user)
    assert await db_session.get(AppSetting, "profile_store")
    with pytest.raises(ValueError):
        await switch.set_mode(db_session, "maybe")
