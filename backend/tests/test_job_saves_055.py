"""Spec 055: Remote / Hybrid / On-site kept when Job Catcher saves a job (row
3), and "Save this page for testing" fitting a whole test session (row 5).

Row 3, field by field for every job page we have a saved copy of:
``tests/fixtures/job_saves_055.json`` holds what Job Catcher sends from each
page (``extension/test/saves-055.spec.js`` checks the extension really sends
it); here the app is sent exactly that and must keep ``saved``, and My Jobs
must show it. A change that drops a field on either side fails.

Invented companies, places and people throughout.
"""

import gzip
import json
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select, update

from app.api.v1 import recordings as rec_api
from app.models.job_listing import JobListing
from app.models.page_recording import PageRecording
from app.services import page_recordings as svc
from app.services.workplace import workplace
from tests.test_migration_email_sync import _alembic, _ok

CONTRACT = json.loads(
    (Path(__file__).parent / "fixtures" / "job_saves_055.json").read_text("utf-8")
)
SAVES = CONTRACT["saves"]
FIELDS = ("title", "company", "location", "salary_min", "salary_max", "salary_period")


@pytest.mark.asyncio
@pytest.mark.parametrize("save", SAVES, ids=[s["site"] for s in SAVES])
async def test_each_page_is_kept_field_by_field_and_my_jobs_shows_it(client, save):
    r = await client.post(
        "/v1/saved-jobs/manual", json={**save["sent"], "origin": "extension"}
    )
    assert r.status_code == 201, r.text
    kept = r.json()["job_listing"]
    want = save["saved"]
    assert {k: kept[k] for k in FIELDS} == {k: want[k] for k in FIELDS}
    assert kept["workplace"] == want["workplace"], save["site"]
    assert kept["is_remote"] is want["is_remote"]
    if save["sent"]["description"]:
        assert kept["description"].startswith(save["sent"]["description"][:60])
    # My Jobs: the list shows the same place and workplace.
    [row] = (await client.get("/v1/saved-jobs/")).json()
    assert row["job_listing"]["workplace"] == want["workplace"]
    assert row["job_listing"]["location"] == want["location"]


class TestWhatThePostingSays:
    """The tester's own pages' wording (0.60.0), with invented places."""

    def test_a_label_with_a_dash(self):
        text = "Help Desk Analyst\n\nLocation - Fernwick, QX\nWork Arrangement - Onsite"
        assert workplace("Desk Support", "Fernwick, QX", text) == "onsite"

    def test_location_label_naming_the_workplace(self):
        text = "LOCATION: On-Site in Fernwick, QX\n\nSUMMARY: Supports staff."
        assert workplace("Helpdesk Specialist", "Fernwick, QX, US", text) == "onsite"
        assert workplace("Analyst", "Fernwick", "Location: Remote (US)") == "remote"
        assert (
            workplace("Analyst", "Fernwick", "Location: Hybrid, Fernwick") == "hybrid"
        )
        # A label naming only a place says nothing about it.
        assert workplace("Analyst", "", "Location: Fernwick, QX") == "unknown"

    def test_five_days_a_week_in_the_office_is_on_site(self):
        note = "Ability to be onsite 5 days a week in Fernwick, QX area."
        assert workplace("Electrical Engineer", "Fernwick, QX", note) == "onsite"
        assert (
            workplace("X", "Y", "You will work 5 days per week in-office.") == "onsite"
        )
        # Fewer days is hybrid, either way round.
        assert workplace("X", "Y", "3 days a week in the office") == "hybrid"
        assert workplace("X", "Y", "Ability to be onsite 3 days a week.") == "hybrid"

    def test_the_page_field_wins_over_the_text_but_not_a_hybrid_title(self):
        assert workplace("Data Scientist", "", "We value focus.", stated="hybrid") == (
            "hybrid"
        )
        # Its own remote flag never beats the page's field.
        assert workplace("Analyst", "", "", True, stated="onsite") == "onsite"
        assert workplace("Analyst (Hybrid)", "", "", stated="remote") == "hybrid"
        assert workplace("Analyst", "", "", stated="other") == "unknown"
        # Decided: "Engineer (Remote)" with an On-site field on the page is
        # On-site. The site's own field is what the poster set for this job;
        # only a hybrid title or place beats it (a hybrid job asks you in).
        assert workplace("Engineer (Remote)", "", "", stated="onsite") == "onsite"

    def test_a_bare_location_label_counts_only_at_the_start_of_a_line(self):
        # About the interview, not the job: the text's own remote wins.
        text = "Interview location: On-site at our HQ. This is a remote role."
        assert workplace("Analyst", "Fernwick", text) == "remote"
        text = "Job Location: Remote\nInterview location: on-site"
        assert workplace("Analyst", "Fernwick", text) == "remote"
        text = "Interview Location - Onsite\nThis is a remote position."
        assert workplace("Analyst", "Fernwick", text) == "remote"
        # A place whose name starts with the word is a place.
        text = "Location: Remote Hills, CA office"
        assert workplace("Analyst", "", text) == "unknown"


@pytest.mark.asyncio
async def test_a_page_field_is_kept_when_the_text_changes(client, db_session):
    """The page's field is stored apart (``stated_workplace``): a later edit of
    the text reads it again, never loses it."""
    sent = {
        "url": "https://careers.quillon.example/jobs/9",
        "title": "Data Scientist",
        "company": "Quillon Analytics",
        "location": "Fernwick, QX",
        "workplace": "hybrid",
        "description": "Build models.",
        "origin": "extension",
    }
    r = await client.post("/v1/saved-jobs/manual", json=sent)
    assert r.json()["job_listing"]["workplace"] == "hybrid"
    listing = await db_session.scalar(select(JobListing))
    assert listing.stated_workplace == "hybrid"
    listing.description = "Build models. Ship them."
    await db_session.flush()
    assert listing.workplace == "hybrid"


@pytest.mark.asyncio
async def test_saving_again_from_the_page_fills_the_field(client, db_session):
    base = {
        "url": "https://careers.quillon.example/jobs/10",
        "title": "Support Engineer",
        "company": "Quillon Tools",
        "location": "Fernwick, QX",
        "origin": "extension",
    }
    first = await client.post("/v1/saved-jobs/manual", json=base)
    assert first.json()["job_listing"]["workplace"] == "unknown"
    again = await client.post(
        "/v1/saved-jobs/manual", json={**base, "workplace": "On-site"}
    )
    assert again.json()["job_listing"]["workplace"] == "onsite"
    # Saved once more without the field and with the page's remote flag: the
    # kept field still decides, so it's never On-site and Remote at once.
    third = await client.post("/v1/saved-jobs/manual", json={**base, "is_remote": True})
    kept = third.json()["job_listing"]
    assert (kept["workplace"], kept["is_remote"]) == ("onsite", False)


@pytest.mark.asyncio
async def test_a_backfill_keeps_remote_and_the_field_together(client, db_session):
    base = {
        "url": "https://careers.quillon.example/jobs/12",
        "title": "Field Engineer",
        "company": "Quillon Grid",
        "location": "Fernwick, QX",
        "workplace": "onsite",
        "origin": "extension",
    }
    await client.post("/v1/saved-jobs/manual", json=base)
    r = await client.post(
        "/v1/saved-jobs/backfill",
        json={**base, "workplace": None, "is_remote": True, "description": "Long."},
    )
    assert r.status_code == 200, r.text
    listing = await db_session.scalar(select(JobListing))
    assert (listing.workplace, listing.is_remote) == ("onsite", False)


@pytest.mark.asyncio
async def test_an_unknown_field_value_is_none(client):
    r = await client.post(
        "/v1/saved-jobs/manual",
        json={
            "url": "https://careers.quillon.example/jobs/11",
            "title": "Analyst",
            "company": "Quillon Data",
            "workplace": "unknown",
        },
    )
    assert r.status_code == 201 and r.json()["job_listing"]["workplace"] == "unknown"


# --- Row 5: a whole test session fits --------------------------------------


@pytest.fixture
def _fresh_limits():
    rec_api._limiter.reset()
    yield
    rec_api._limiter.reset()


def _gz() -> bytes:
    body = {
        "kind": "job_catcher_recording",
        "version": "0.61.0",
        "url": "https://quillon.wd1.myworkdayjobs.com/en-US/External/job/1/apply",
        "frames": [
            {"frameId": 0, "html": "<form><input name='a'></form>", "boxes": []}
        ],
    }
    return gzip.compress(json.dumps(body).encode())


async def _send(client):
    return await client.post(
        "/v1/recordings", content=_gz(), headers={"Content-Type": "application/gzip"}
    )


async def _kept_earlier(db_session, user_id, n: int, minutes_ago: int) -> None:
    """``n`` pages sent ``minutes_ago`` (the burst guard is per minute)."""
    at = datetime.now(UTC) - timedelta(minutes=minutes_ago)
    for i in range(n):
        db_session.add(
            PageRecording(
                user_id=user_id,
                place="quillon.wd1.myworkdayjobs.com/x",
                size=10,
                raw_size=20,
                data=b"x",
                created_at=at + timedelta(seconds=i),
            )
        )
    await db_session.flush()


@pytest.mark.asyncio
async def test_eight_applications_of_five_steps_fit_in_an_hour(
    client, db_session, test_user, _fresh_limits
):
    # 35 pages already this hour, then the last application's 5 steps.
    await _kept_earlier(db_session, test_user.id, 35, 30)
    for _ in range(5):
        assert (await _send(client)).status_code == 201


@pytest.mark.asyncio
async def test_over_the_hours_limit_says_when_in_plain_words(
    client, db_session, test_user, _fresh_limits
):
    await _kept_earlier(db_session, test_user.id, svc.HOURLY_MAX, 40)
    r = await _send(client)
    assert r.status_code == 429
    body = r.json()
    assert body["detail"] == "You've sent a lot of pages this hour."
    # The oldest of the hour's pages is an hour old in about 20 minutes.
    retry = datetime.fromisoformat(body["retry_at"].replace("Z", "+00:00"))
    assert timedelta(minutes=19) < retry - datetime.now(UTC) < timedelta(minutes=21)
    assert 19 * 60 <= int(r.headers["Retry-After"]) <= 21 * 60
    # Pages from over an hour ago don't count.
    await db_session.execute(
        update(PageRecording).values(
            created_at=datetime.now(UTC) - timedelta(minutes=61)
        )
    )
    assert (await _send(client)).status_code == 201


@pytest.mark.asyncio
async def test_a_burst_is_still_guarded(client, _fresh_limits):
    for _ in range(10):
        assert (await _send(client)).status_code == 201
    assert (await _send(client)).status_code == 429


@pytest.mark.asyncio
async def test_what_one_person_keeps_is_capped_by_size_too(
    client, monkeypatch, _fresh_limits
):
    monkeypatch.setattr(svc, "PER_USER_BYTES", len(_gz()) + 5)
    assert (await _send(client)).status_code == 201
    r = await _send(client)
    assert r.status_code == 429 and "enough" in r.json()["detail"]


# --- The migration ----------------------------------------------------------

PREV, HEAD = "b1c2d3e4f5a6", "c2d3e4f5a6b7"


def test_migration_round_trip(tmp_path):
    db = tmp_path / "m.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "CREATE TABLE job_listings (id VARCHAR(32) PRIMARY KEY, title TEXT);"
        "INSERT INTO job_listings VALUES ('a', 'Analyst');"
    )
    con.commit()
    con.close()
    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    assert con.execute("SELECT stated_workplace FROM job_listings").fetchone() == (
        None,
    )
    con.close()
    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(job_listings)")}
    assert "stated_workplace" not in cols and "title" in cols
    con.close()


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "ALTER TABLE job_listings ADD COLUMN stated_workplace VARCHAR(10)" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "ALTER TABLE job_listings DROP COLUMN stated_workplace" in down
