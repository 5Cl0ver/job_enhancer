"""The score (spec 085-D): boxes the user had to touch per application, per
hiring system and day, in Admin; and fill reports (085 B): a system whose
fill rate dropped today is flagged. Read only, counts only. Invented sites
and people only."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fill_record import FillBoxOutcome, FillRecord
from app.models.job_listing import JobListing
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import fill_score
from app.services.users import create_user

URL = "/v1/admin/fill-score"
NOW = datetime(2026, 12, 16, 15, 0, tzinfo=UTC)


async def _person(db: AsyncSession) -> User:
    return await create_user(db, email=f"scored-{uuid.uuid4().hex[:8]}@test.dev")


async def _saved_job(db: AsyncSession, user: User) -> uuid.UUID:
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=uuid.uuid4().hex,
        source="test",
        title="Field Technician",
        company="Larkspur",
        location="Harborview, OR",
        apply_url="https://larkspur.example/jobs/1",
        content_hash=uuid.uuid4().hex,
        company_normalized="larkspur",
        title_normalized="field technician",
    )
    db.add(listing)
    await db.flush()
    saved = SavedJob(id=uuid.uuid4(), user_id=user.id, job_listing_id=listing.id)
    db.add(saved)
    await db.commit()
    return saved.id


async def _record(
    db: AsyncSession,
    user: User,
    outcomes: dict[str, int],
    *,
    step: int = 0,
    at: datetime = NOW - timedelta(hours=1),
    system: str = "workday",
    host: str = "acme.wd5.myworkdayjobs.example",
    install: str = "install-one",
    job: uuid.UUID | None = None,
) -> None:
    r = FillRecord(
        user_id=user.id,
        install_id=install,
        client_record_id="rec-" + uuid.uuid4().hex,
        version="0.84.0",
        system=system,
        host=host,
        step_index=step,
        saved_job_id=job,
        created_at=at,
    )
    boxes = [o for o, n in outcomes.items() for _ in range(n)]
    r.boxes = [
        FillBoxOutcome(
            position=i, meaning="custom", widget="text", source="profile", outcome=o
        )
        for i, o in enumerate(boxes)
    ]
    db.add(r)
    await db.commit()


@pytest.mark.asyncio
async def test_steps_add_up_to_one_application_and_a_second_press_counts_once(
    db_session: AsyncSession,
):
    u = await _person(db_session)
    # Step 0 pressed twice: only the later record (how the step was left) counts.
    await _record(
        db_session,
        u,
        {"verified": 3, "left_no_answer": 4},
        step=0,
        at=NOW - timedelta(hours=2),
    )
    await _record(
        db_session,
        u,
        {"verified": 6, "left_no_answer": 1},
        step=0,
        at=NOW - timedelta(hours=1, minutes=59),
    )
    # Step 1: one changed, one left to check, one the page didn't keep; the
    # self-ID question is the "never" rules' (kept for you, not touched).
    await _record(
        db_session,
        u,
        {
            "verified": 2,
            "changed_by_user": 1,
            "left_unsure": 1,
            "did_not_stick": 1,
            "left_risky": 2,
        },
        step=1,
        at=NOW - timedelta(hours=1),
    )
    out = await fill_score.summary(db_session, 30, now=NOW)
    (s,) = out["systems"]
    assert s["system"] == "workday"
    assert s["applications"] == 1
    assert s["touched_mean"] == 4.0  # 1 + (1 + 1 + 1)
    assert s["kept_for_you_mean"] == 2.0
    # verified 8 over written 8 + changed 1 + did_not_stick 1
    assert s["verified_rate"] == 0.8
    (day,) = s["series"]
    assert day["day"] == "2026-12-16"
    assert (day["applications"], day["touched_median"]) == (1, 4.0)


@pytest.mark.asyncio
async def test_applications_are_the_saved_job_else_install_site_and_day(
    db_session: AsyncSession,
):
    u = await _person(db_session)
    # Two installs on one site the same day: two applications.
    await _record(db_session, u, {"left_no_answer": 2}, install="install-a")
    await _record(db_session, u, {"left_no_answer": 4}, install="install-b")
    # One install, one site, two days: two applications.
    await _record(
        db_session,
        u,
        {"left_no_answer": 6},
        install="install-a",
        at=NOW - timedelta(days=1),
    )
    out = await fill_score.summary(db_session, 30, now=NOW)
    (s,) = out["systems"]
    assert s["applications"] == 3
    assert [(d["day"], d["applications"], d["touched_mean"]) for d in s["series"]] == [
        ("2026-12-15", 1, 6.0),
        ("2026-12-16", 2, 3.0),
    ]


@pytest.mark.asyncio
async def test_records_of_one_saved_job_on_two_days_are_one_application(
    db_session: AsyncSession, test_user: User
):
    job_id = await _saved_job(db_session, test_user)
    await _record(
        db_session,
        test_user,
        {"left_no_answer": 1},
        step=0,
        at=NOW - timedelta(days=1),
        job=job_id,
        install="install-a",
    )
    await _record(
        db_session,
        test_user,
        {"left_no_answer": 2},
        step=1,
        at=NOW - timedelta(hours=1),
        job=job_id,
        install="install-b",
    )
    out = await fill_score.summary(db_session, 30, now=NOW)
    (s,) = out["systems"]
    assert s["applications"] == 1
    assert s["touched_mean"] == 3.0
    assert [d["day"] for d in s["series"]] == ["2026-12-15"]


@pytest.mark.asyncio
async def test_a_system_whose_rate_dropped_today_is_flagged(db_session: AsyncSession):
    u = await _person(db_session)
    for d in range(1, 8):
        await _record(
            db_session,
            u,
            {"verified": 9, "did_not_stick": 1},
            at=NOW - timedelta(days=d),
            system="icims",
            host="careers-acme.icims.example",
        )
    await _record(
        db_session, u, {"verified": 9, "did_not_stick": 1}, at=NOW - timedelta(days=1)
    )
    await _record(
        db_session, u, {"verified": 9, "did_not_stick": 1}, at=NOW - timedelta(days=2)
    )
    # Today: iCIMS fell from 90% to 50%; Workday held.
    await _record(
        db_session,
        u,
        {"verified": 10, "did_not_stick": 10},
        system="icims",
        host="careers-acme.icims.example",
    )
    await _record(db_session, u, {"verified": 18, "did_not_stick": 2})
    out = await fill_score.summary(db_session, 30, now=NOW)
    by = {s["system"]: s for s in out["systems"]}
    assert by["icims"]["drop"] == {"today": 0.5, "before": 0.9}
    assert by["workday"]["drop"] is None


@pytest.mark.asyncio
async def test_too_little_today_is_never_a_drop(db_session: AsyncSession):
    u = await _person(db_session)
    for d in range(1, 8):
        await _record(db_session, u, {"verified": 10}, at=NOW - timedelta(days=d))
    await _record(db_session, u, {"did_not_stick": 3})
    (s,) = (await fill_score.summary(db_session, 30, now=NOW))["systems"]
    assert s["drop"] is None


@pytest.mark.asyncio
async def test_admin_only(client: AsyncClient):
    assert (await client.get(URL)).status_code == 403


@pytest.mark.asyncio
async def test_counts_only(admin_client: AsyncClient, db_session: AsyncSession):
    u = await _person(db_session)
    await _record(
        db_session,
        u,
        {"verified": 2, "left_no_answer": 1},
        at=datetime.now(UTC) - timedelta(minutes=5),
        host="secret-company-name.wd1.myworkdayjobs.example",
        install="install-private-123",
    )
    r = await admin_client.get(URL, params={"days": 7})
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"days", "since", "applications", "touched_mean", "systems"}
    (s,) = body["systems"]
    assert set(s) == {
        "system",
        "applications",
        "touched_mean",
        "kept_for_you_mean",
        "verified_rate",
        "drop",
        "series",
    }
    for d in s["series"]:
        assert set(d) == {
            "day",
            "applications",
            "touched_mean",
            "touched_median",
            "kept_for_you_mean",
            "answer_known",
            "verified_rate",
        }
    for leak in (
        "secret-company-name",
        "install-private",
        str(u.id),
        "scored-",
        "@test.dev",
    ):
        assert leak not in r.text
    assert (await admin_client.get(URL, params={"days": 91})).status_code == 422
