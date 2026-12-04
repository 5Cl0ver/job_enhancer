"""Spec 053 (E): a posting's facts, read the same way everywhere.

Real postings (tests/fixtures/real053/: public Greenhouse postings, the
company's names replaced, structure and formatting as saved) for remote /
hybrid / on-site, pay and places. Invented companies and places for the
reading errors the owner's reports showed (the end of a title run into the
search city, line breaks one letter early, a block twice) and for Scout.
"""

import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import select

import app.mcp_server as mcp_mod
from app.models.job_listing import JobListing
from app.models.scout import ScoutCapture, ScoutFinding, ScoutRun
from app.models.user import User
from app.schemas.job import JobListingSchema
from app.schemas.saved_job import ManualJobCreate
from app.schemas.scout import CaptureIn, MissionCreate, TrackCreate
from app.services import job_facts, scout_runs, scout_tracks
from app.services.job_facts import (
    NOT_SPECIFIED,
    clean_description,
    clean_location,
    drop_repeats,
    mend_breaks,
    pay_read,
    places,
    posting_closed,
    remote_states,
    stated_pay,
)
from app.services.workplace import workplace
from tests.test_mcp_server import _connected_user

REAL = Path(__file__).parent / "fixtures" / "real053"


def real(name: str) -> dict:
    return json.loads((REAL / name).read_text(encoding="utf-8"))


# --------------------------------------------------------------------------- #
# Remote, hybrid, on-site — on real postings
# --------------------------------------------------------------------------- #
class TestWorkplaceOnRealPostings:
    @pytest.mark.parametrize(
        ("fixture", "want"),
        [
            # "#LI-HYBRID" at the end, two cities in the location.
            ("greenhouse-hybrid.json", "hybrid"),
            # "#LI-Hybrid", a city only in the location.
            ("greenhouse-days-office.json", "hybrid"),
            # The text says the role is on-site; the page may still flag remote.
            ("greenhouse-onsite.json", "onsite"),
            # "Remote (U.S.)" and "#LI-Remote".
            ("greenhouse-remote.json", "remote"),
        ],
    )
    def test_reads_the_posting_itself(self, fixture, want):
        job = real(fixture)
        # The page's own remote flag never beats the posting's words.
        got = workplace(job["title"], job["location"], job["description"], True)
        assert got == want

    def test_without_the_text_the_flag_still_counts(self):
        job = real("greenhouse-onsite.json")
        assert workplace(job["title"], job["location"], "", True) == "remote"

    @pytest.mark.parametrize(
        ("text", "want"),
        [
            # The labeled line a Workday posting writes (invented company).
            (
                "Where We Work\nSchedule Type: Hybrid (4 days per week in-office / "
                "1 day remote).",
                "hybrid",
            ),
            (
                "Location & Hybrid Expectations:\nHybrid Work Environment in Fernwick, QX",
                "hybrid",
            ),
            ("This position is located on-site at our Fernwick plant.", "onsite"),
            ("Fully remote working environment available in these states.", "remote"),
            # A passing mention decides nothing.
            ("We use remote support tools daily.", "unknown"),
            ("Experience with hybrid Agile methods.", "unknown"),
        ],
    )
    def test_plain_statements(self, text, want):
        assert workplace("Field Technician", "Fernwick, QX", text, False) == want

    @pytest.mark.parametrize(
        "text",
        [
            "You will manage a hybrid environment of on-prem and cloud servers.",
            "We offer a hybrid work environment and great benefits.",
            "Our hybrid schedule gives teams flexibility.",
        ],
    )
    def test_remote_title_and_place_beat_vague_hybrid_words(self, text):
        assert (
            workplace("Remote Systems Engineer", "Remote - US", text, True) == "remote"
        )

    def test_explicit_hybrid_still_wins(self):
        text = "Schedule Type: Hybrid (3 days per week in-office)."
        assert workplace("Systems Engineer", "Remote - US", text, True) == "hybrid"

    @pytest.mark.parametrize(
        ("text", "want"),
        [
            ("This role is not on-site; it is fully remote.", "remote"),
            ("This position is never on-site. It is 100% remote.", "remote"),
            ("While we are not fully remote, we are flexible.", "unknown"),
            ("We are not 100% remote.", "unknown"),
        ],
    )
    def test_denials_never_count(self, text, want):
        assert workplace("Field Technician", "Fernwick, QX", text, False) == want


# --------------------------------------------------------------------------- #
# Places
# --------------------------------------------------------------------------- #
class TestLocation:
    @pytest.mark.parametrize(
        ("title", "location", "want"),
        [
            # The end of the title run into the search city (the reports).
            (
                "Forward Deployed Engineer",
                "Deployed Engineer Fernwick, QX",
                "Fernwick, QX",
            ),
            ("Technology Analyst", "Technology Analyst Fernwick, QX", "Fernwick, QX"),
            (
                "Desktop Specialist I - IT Support Services",
                "Support Services Dunmore, QX",
                "Dunmore, QX",
            ),
            ("Junior AI Engineer", "Junior AI EngineerFernwick, QX", "Fernwick, QX"),
            (
                "Application Engineer- Stillwell Health",
                "Stillwell HealthDunmore, ZV",
                "Dunmore, ZV",
            ),
            # A place is never emptied, even one that reads like the title.
            (
                "Support Engineer, AI Tools & Platform",
                "Support Engineer, AI",
                "Support Engineer, AI",
            ),
            ("Remote Customer Service Representative", "Remote", "Remote"),
            ("Hybrid Product Manager", "Hybrid", "Hybrid"),
            ("Chicago Area Sales Manager", "Chicago", "Chicago"),
            ("Boston Children's Nurse", "Boston", "Boston"),
            # A city in the title and the place is never cut from the place.
            (
                "Sales Rep - New York, NY",
                "New York, NY, United States",
                "New York, NY, United States",
            ),
            ("Nurse - Dallas", "Dallas, Fort Worth, TX", "Dallas, Fort Worth, TX"),
            ("Driver - Fernwick", "Fernwick Dunmore, QX", "Fernwick Dunmore, QX"),
            ("Nurse - Salt Lake", "Salt Lake City, UT", "Salt Lake City, UT"),
            # Read errors in the place itself.
            ("Endpoint Engineer", "Dunmore,, QX", "Dunmore, QX"),
            ("Program Analyst", "LocationsUS-QX-Dunmore", "Dunmore, QX"),
            ("Program Analyst", "", NOT_SPECIFIED),
            # A real place is never cut.
            ("Nurse - Dunmore", "Dunmore, QX", "Dunmore, QX"),
            ("Field Technician", "Remote - US", "Remote - US"),
            ("Analyst", "Fernwick, QX; Dunmore, ZV", "Fernwick, QX; Dunmore, ZV"),
        ],
    )
    def test_clean_location(self, title, location, want):
        assert clean_location(title, location) == want

    def test_multi_city_posting_names_every_place(self):
        job = real("greenhouse-hybrid.json")
        assert places(job["location"], job["description"]) == [
            "San Francisco, CA, US",
            "Seattle, WA, US",
        ]
        line = "Location & Hybrid Expectations:\nHybrid Work Environment in Fernwick, QX or Dunmore, ZV or Lowell, PA"
        assert places("Fernwick, QX", line) == [
            "Fernwick, QX",
            "Dunmore, ZV",
            "Lowell, PA",
        ]
        assert places("Fernwick, QX", "No list here.") == []

    def test_remote_states(self):
        text = (
            "Benefits at a glance\nFully remote working environment available in "
            "the following states: AZ, CA, CO, FL, OR, WA\nFull benefits"
        )
        assert remote_states(text) == ["AZ", "CA", "CO", "FL", "OR", "WA"]
        assert remote_states("Remote in the US.") == []


# --------------------------------------------------------------------------- #
# Text
# --------------------------------------------------------------------------- #
# The fault as it came in (invented words, the same shape): every break one or
# two letters early.
EARLY = (
    "BACKGROUND\n\nProvides support for the team's systems and keeps them running\n\n.\n"
    "KEY RESPONSIBILITI\nESApplication Support: Provides support for assigned "
    "application(s\n).Collaboration: Partners with the business to meet their chang\n"
    "esFeature Work: Works with the team on the workflow\ns.System Care: Runs "
    "updates before they reach user\ns.IDEAL CANDIDATE PROFI\nLEStrong skills in "
    "troubleshooti\nngExcellent writing"
)


class TestText:
    def test_mends_early_breaks(self):
        out = mend_breaks(EARLY)
        assert "KEY RESPONSIBILITIES\nApplication Support" in out
        assert "application(s).\nCollaboration" in out
        assert "changes\nFeature Work" in out
        assert "workflows.\nSystem Care" in out
        assert "IDEAL CANDIDATE PROFILE\nStrong skills" in out
        assert "troubleshooting\nExcellent writing" in out
        assert "running.\n" in out

    def test_leaves_normal_text_alone(self):
        for name in (
            "greenhouse-hybrid.json",
            "greenhouse-onsite.json",
            "greenhouse-pay.json",
        ):
            text = real(name)["description"]
            assert clean_description(text) == text

    @pytest.mark.parametrize(
        "text",
        [
            # Lettered lists.
            "Steps:\na.Install the agent\nb.Configure the policy\nc.Report back\nd.Close",
            "Choose one:\na.\nb.\nc.\nd.",
            # Product names and acronyms after a break.
            "Skills\n.NET Core\n.NET Framework\n.NET MAUI\nC#",
            "Platforms we support\niOS\nmacOS\niPhone and iPad\nwatchOS",
            # ALL-CAPS headings and plural acronyms.
            "REQUIREMENTS\nBSc in Computer Science\nQUALIFICATIONS\nMSc preferred",
            "Experience with AWS\nAPIs and SDKs\nCRMs\nKPIs\nLLMs and RAG",
        ],
    )
    def test_real_text_is_never_mended(self, text):
        assert mend_breaks(text) == text
        assert clean_description(text) == text

    def test_a_few_odd_breaks_are_not_the_fault(self):
        # Three look-alikes among many normal breaks: not the clear majority.
        # Headings and bullets end without a stop: many breaks after a word.
        normal = "\n".join(f"Bullet {i} has no stop" for i in range(20))
        text = (
            f"{normal}\nchang\nesFeature one\nworkflow\ns.System two\nPROFI\nLEStrong"
        )
        assert mend_breaks(text) == text

    def test_drops_a_block_given_twice(self):
        block = (
            "Overview We are looking for an engineer who joins delivery teams.\n"
            "Key Responsibilities Embed with application teams and lead the work.\n"
            "Required Qualifications 5+ years of software engineering.\n\n"
            "Job Location – Remote (USA & Canada)"
        )
        text = f"Stillwell Software is a home for software businesses.\n\n{block}\n\n{block}\nThe expected base salary is USD 150,000."
        out = drop_repeats(text)
        assert out.count("Overview We are looking") == 1
        assert out.endswith("The expected base salary is USD 150,000.")
        assert out.startswith("Stillwell Software")

    def test_short_lines_may_repeat(self):
        text = "Benefits\nMedical\nBenefits\nMedical\nEnd"
        assert drop_repeats(text) == text

    @pytest.mark.parametrize(
        ("text", "closed"),
        [
            ("Job not found\nThe job you're looking for may have been removed.", True),
            ("Sorry, this position is no longer accepting applications.", True),
            ("410 Gone - the page is not found", True),
            ("This job has expired.", True),
            ("About the role\nWe build tools. " + "x " * 300 + "Job not found", False),
            ("About the role\nApplications close on June 1.", False),
            (
                "This job is no longer posted on Indeed. Apply on the company site.",
                False,
            ),
            ("This position is closed to agencies. We hire directly.", False),
            # A whole posting is never read as closed.
            (
                "This job has expired?\n" + "We build tools and hire builders. " * 60,
                False,
            ),
        ],
    )
    def test_closed_pages(self, text, closed):
        assert posting_closed(text) is closed


# --------------------------------------------------------------------------- #
# Pay
# --------------------------------------------------------------------------- #
class TestPay:
    def test_the_postings_own_range(self):
        said = stated_pay(real("greenhouse-pay.json")["description"])
        assert (said.low, said.high, said.period) == (72000, 90000, "yearly")

    def test_the_posting_wins_over_a_sites_number(self):
        text = real("greenhouse-onsite.json")["description"]
        read = pay_read(60000, 70000, "yearly", text)
        assert (read.low, read.high, read.source) == (88560, 110700, "posting")

    def test_a_sites_number_stays_when_the_posting_says_none(self):
        read = pay_read(90000, 140000, "yearly", "We hire builders. Great benefits.")
        assert (read.low, read.high, read.source) == (90000, 140000, "listing")
        assert pay_read(None, None, None, "No pay here.").source is None

    @pytest.mark.parametrize(
        "text",
        [
            "Stillwell is endowed with $100 million in stock.",
            "401(k) match and a $5,000 sign-on bonus.",
            "Revenue of $45,000,000 last year.",
        ],
    )
    def test_not_a_wage(self, text):
        assert stated_pay(text) is None

    def test_hourly(self):
        said = stated_pay("Benefits and more.\nHourly rate of pay: $22.34\nPTO")
        assert (said.low, said.period) == (22, "hourly")


# --------------------------------------------------------------------------- #
# Every write, and what the app sends
# --------------------------------------------------------------------------- #
def _listing(**kw):
    job = real("greenhouse-onsite.json")
    base = {
        "title": job["title"],
        "location": job["location"],
        "description": job["description"],
        "is_remote": True,
        "salary_min": None,
        "salary_max": None,
        "salary_period": None,
        "currency": None,
    }
    return SimpleNamespace(**{**base, **kw})


class TestFill:
    def test_records_workplace_and_fills_missing_pay(self):
        listing = _listing()
        job_facts.fill(listing)
        assert listing.workplace == "onsite"
        assert listing.is_remote is True  # the saver's flag is never changed
        assert (listing.salary_min, listing.salary_max) == (88560, 110700)
        assert (listing.salary_source, listing.currency) == ("posting", "USD")

    def test_never_changes_pay_or_place_it_was_given(self):
        listing = _listing(
            location="Operations Manager Nashville, TN",
            salary_min=60000,
            salary_max=70000,
            salary_period="yearly",
            currency="USD",
        )
        job_facts.fill(listing)
        assert listing.location == "Operations Manager Nashville, TN"
        assert (listing.salary_min, listing.salary_max) == (60000, 70000)
        assert listing.salary_source == "listing"

    def test_never_puts_dollars_over_a_sites_currency(self):
        listing = _listing(currency="GBP")
        job_facts.fill(listing)
        assert (listing.salary_min, listing.currency) == (None, "GBP")
        assert listing.salary_source is None

    def test_the_text_is_never_rewritten(self):
        listing = _listing(description=EARLY)
        job_facts.fill(listing)
        assert listing.description == EARLY

    def test_a_typed_in_save_keeps_its_pay(self):
        text = real("greenhouse-onsite.json")["description"]
        typed = ManualJobCreate(
            url="https://jobs.example.com/9",
            title="Associate Operations Manager",
            company="Quillon",
            description=text,
            salary_min=60000,
            salary_max=70000,
        )
        assert (typed.salary_min, typed.salary_max) == (60000, 70000)
        caught = ManualJobCreate(
            url="https://jobs.example.com/9",
            title="Associate Operations Manager",
            company="Quillon",
            description=text,
            salary_min=60000,
            salary_max=70000,
            origin="extension",
        )
        assert (caught.salary_min, caught.salary_max) == (88560, 110700)

    @pytest.mark.asyncio
    async def test_an_update_reads_again_only_when_its_words_change(self, db_session):
        job = real("greenhouse-hybrid.json")
        listing = JobListing(
            id=uuid.uuid4(),
            external_id=uuid.uuid4().hex,
            source="manual",
            title=job["title"],
            company="Brambleworks",
            location=job["location"],
            is_remote=False,
            description=job["description"],
            apply_url="https://jobs.example.com/3",
            content_hash=uuid.uuid4().hex,
            company_normalized="brambleworks",
            title_normalized="client account manager ii travel",
        )
        db_session.add(listing)
        await db_session.flush()
        assert listing.workplace == "hybrid"
        # Something else changes: the reading stays as it was.
        listing.workplace = "kept"
        listing.job_type = "Full-time"
        await db_session.flush()
        assert listing.workplace == "kept"
        # The text changes: read again.
        listing.description = "This role is fully remote. " * 10
        await db_session.flush()
        assert listing.workplace == "remote"

    def test_manual_save_cleans_its_place_before_the_repeat_check(self):
        data = ManualJobCreate(
            url="https://jobs.example.com/1",
            title="Technology Analyst",
            company="Quillon",
            location="Technology Analyst Fernwick, QX",
        )
        assert data.location == "Fernwick, QX"

    def test_capture_mends_its_text(self):
        data = CaptureIn(
            url="https://jobs.example.com/1",
            title="Application Support",
            company="Quillon",
            location="Application Support Fernwick, QX",
            description=EARLY + " and more words." * 5,
        )
        assert data.location == "Fernwick, QX"
        assert "KEY RESPONSIBILITIES\n" in data.description

    @pytest.mark.asyncio
    async def test_a_written_listing_is_read(self, db_session):
        job = real("greenhouse-hybrid.json")
        listing = JobListing(
            id=uuid.uuid4(),
            external_id=uuid.uuid4().hex,
            source="manual",
            title=job["title"],
            company="Brambleworks",
            location=job["location"],
            is_remote=True,
            description=job["description"],
            apply_url="https://jobs.example.com/2",
            content_hash=uuid.uuid4().hex,
            company_normalized="brambleworks",
            title_normalized="client account manager ii travel",
        )
        db_session.add(listing)
        await db_session.flush()
        assert listing.workplace == "hybrid"
        assert listing.salary_source == "posting"
        out = JobListingSchema.model_validate(listing).model_dump()
        assert out["workplace"] == "hybrid"
        assert out["places"] == ["San Francisco, CA, US", "Seattle, WA, US"]
        assert out["pay_said"].startswith("$88,520")


# --------------------------------------------------------------------------- #
# Claude Scout: the remote rule, closed postings, a redirected link
# --------------------------------------------------------------------------- #
POSTING = (
    "About the job\nQuillon is hiring a Field Technician to install equipment at "
    "customer sites around Fernwick.\n\nResponsibilities\n- Install and test "
    "equipment\n- Train staff\n\nRequirements\n- 2+ years in the field\n"
)


async def _run(maker, email, remote="any"):
    async with maker() as db:
        user = await db.scalar(select(User).where(User.email == email))
        track = await scout_tracks.create_track(
            db,
            user.id,
            TrackCreate(
                name="Field", target_titles=["Field Technician"], key_skills=["Install"]
            ),
        )
        mission = await scout_runs.create_mission(
            db,
            user.id,
            MissionCreate(
                source="google_jobs",
                track_id=track.id,
                job_count=3,
                location="Fernwick, QX",
                remote=remote,
            ),
        )
        run = await scout_runs.queue_run(db, mission.id, user.id)
        await db.commit()
        return user.id, run.id


async def _copy(maker, user_id, url, **kw):
    async with maker() as db:
        data = {
            "url": url,
            "title": "Field Technician",
            "company": "Quillon",
            "location": "Fernwick, QX",
            "description": POSTING,
            **kw,
        }
        stored = await scout_runs.record_capture(db, user_id, CaptureIn(**data))
        await db.commit()
        return stored


@pytest.mark.asyncio
class TestScout:
    async def test_an_onsite_search_leaves_a_remote_job(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="rem053@test.dev")
        user_id, run_id = await _run(maker, "rem053@test.dev", remote="no_remote")
        await mcp_mod.get_scout_brief()
        url = "https://jobs.example.com/quillon/1"
        assert await _copy(maker, user_id, url, location="Remote - US")
        out = await mcp_mod.report_job(str(run_id), url, 8, "Fits", "None")
        assert out["outcome"] == "too_far"
        assert "Remote" in out["note"]

    async def test_a_closed_posting_is_remembered(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="closed053@test.dev")
        _, run_id = await _run(maker, "closed053@test.dev")
        await mcp_mod.get_scout_brief()
        url = "https://jobs.example.com/quillon/gone"
        out = await mcp_mod.report_job(str(run_id), url, 0, "", "", closed=True)
        assert out["outcome"] == "closed"
        # A later run: the dead link is already known.
        async with maker() as db:
            finding = await db.scalar(
                select(ScoutFinding).where(ScoutFinding.run_id == run_id)
            )
            assert finding.app_note == "Closed: the posting is gone"
            seen = await scout_runs._seen_jobs(
                db, finding.user_id, set(), {finding.url_key}
            )
            assert seen == {finding.url_key: "seen_before"}

    async def test_a_redirected_link_finds_its_copy(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="redir053@test.dev")
        user_id, run_id = await _run(maker, "redir053@test.dev")
        await mcp_mod.get_scout_brief()
        # The page landed on another address than the link Claude opened.
        assert await _copy(maker, user_id, "https://careers.quillon.example/jobs/77")
        sent = "https://jobs.example.com/apply?id=77&src=google"
        out = await mcp_mod.report_job(
            str(run_id),
            sent,
            8,
            "Installs equipment",
            "None",
            title="Field Technician",
            company="Quillon",
        )
        assert out["outcome"] == "picked"
        async with maker() as db:
            copies = (
                await db.scalars(
                    select(ScoutCapture).where(ScoutCapture.run_id == run_id)
                )
            ).all()
            assert len(copies) == 2  # filed under Claude's link too

    async def test_an_old_copy_is_not_borrowed(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="old053@test.dev")
        user_id, run_id = await _run(maker, "old053@test.dev")
        await mcp_mod.get_scout_brief()
        assert await _copy(maker, user_id, "https://careers.quillon.example/jobs/78")
        async with maker() as db:
            cap = await db.scalar(
                select(ScoutCapture).where(ScoutCapture.run_id == run_id)
            )
            cap.captured_at = datetime.now(UTC) - timedelta(hours=2)
            await db.commit()
        out = await mcp_mod.report_job(
            str(run_id),
            "https://jobs.example.com/apply?id=78",
            8,
            "Fits",
            "None",
            title="Field Technician",
            company="Quillon",
        )
        assert out["outcome"] == "waiting_for_copy"

    async def test_a_copy_from_another_city_is_not_borrowed(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="city053@test.dev")
        user_id, run_id = await _run(maker, "city053@test.dev")
        await mcp_mod.get_scout_brief()
        assert await _copy(
            maker,
            user_id,
            "https://careers.quillon.example/jobs/79",
            location="Dunmore, ZV",
        )
        out = await mcp_mod.report_job(
            str(run_id),
            "https://jobs.example.com/apply?id=80",
            8,
            "Fits",
            "None",
            title="Field Technician",
            company="Quillon",
            location="Fernwick, QX",
        )
        assert out["outcome"] == "waiting_for_copy"

    async def test_a_page_that_merely_mentions_closing_is_not_closed(
        self, engine, monkeypatch
    ):
        maker = await _connected_user(engine, monkeypatch, email="weak053@test.dev")
        user_id, run_id = await _run(maker, "weak053@test.dev")
        await mcp_mod.get_scout_brief()
        url = "https://jobs.example.com/quillon/5"
        text = "This position is closed to agencies.\n" + POSTING
        assert await _copy(maker, user_id, url, description=text)
        out = await mcp_mod.report_job(str(run_id), url, 8, "Fits", "None")
        assert out["outcome"] == "picked"

    async def test_the_run_counts_closed(self, engine, monkeypatch):
        maker = await _connected_user(engine, monkeypatch, email="count053@test.dev")
        user_id, run_id = await _run(maker, "count053@test.dev")
        await mcp_mod.get_scout_brief()
        await mcp_mod.report_job(
            str(run_id), "https://jobs.example.com/x/1", 0, "", "", closed=True
        )
        async with maker() as db:
            runs = await scout_runs.runs_out(db, [await db.get(ScoutRun, run_id)])
        assert runs[0].counts.closed == 1
        assert runs[0].hidden.closed == 1
