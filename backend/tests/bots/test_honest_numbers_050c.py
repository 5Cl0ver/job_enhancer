"""Honest numbers (spec 050 C): old bot results scored again, an off-title
cap that never reads as a near miss, one years value per job, "A little"
skills the builder can add when asked, the name the user goes by on files,
and filtered-out counts that say what's stored. Invented people and
companies throughout; no network, no AI."""

import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.bots import ScoutDrop
from app.models.scout import (
    BELOW_BAR,
    FILTERED,
    PICKED,
    SAVED,
    SKIPPED,
    ScoutCapture,
    ScoutFinding,
    ScoutRun,
)
from app.models.skill_inventory import SkillInventory
from app.schemas.scout import CaptureIn, SaveFindingIn
from app.services import apply_resume, person_names, scout_results, scout_runs
from app.services import resume_builder as b
from app.services import scout_review as review
from app.services import skill_inventory as si
from app.services.bots import engine, rescore, service
from app.services.scout_rules import Criteria, score
from app.services.scout_rules.score import OFF_TITLE_CAP, SCORE_VERSION
from tests.bots.test_engine import Fake, item, make_bot, start
from tests.scout_rules.profiles import criteria
from tests.test_scout_results_levels import _report, _run, _url

IT_TEXT = (
    "Support our office staff. Windows, Active Directory, Microsoft 365, "
    "ticketing and hardware. Requirements: 2+ years of experience in IT "
    "support."
)


# --------------------------------------------------------------------------- #
# The off-title cap
# --------------------------------------------------------------------------- #
class TestOffTitleCap:
    @pytest.mark.parametrize("bar", [6, 8, 9])
    def test_an_it_resume_never_sees_another_field_as_a_near_miss(self, bar):
        s = score(
            {
                "title": "Risk Operations Specialist",
                "place": "Austin, TX",
                "posted": "Just posted",
                "text": IT_TEXT,
            },
            criteria("it_us"),
            "IT support: Windows, Active Directory, Microsoft 365.",
            bar=bar,
        )
        assert s.parts["title"].earned == 0
        assert s.total <= OFF_TITLE_CAP < bar

    def test_a_nurse_resume_caps_an_it_job_too(self):
        s = score(
            {"title": "Help Desk Analyst", "text": IT_TEXT},
            criteria("nurse_uk"),
            "Registered nurse: medication administration, patient care.",
            bar=8,
        )
        assert s.total <= OFF_TITLE_CAP

    def test_on_title_jobs_are_not_capped(self):
        s = score(
            {
                "title": "IT Support Specialist",
                "place": "Austin, TX",
                "posted": "Just posted",
                "text": IT_TEXT,
            },
            criteria("it_us"),
            "IT support: Windows, Active Directory, Microsoft 365.",
            bar=8,
        )
        assert s.total > OFF_TITLE_CAP


# --------------------------------------------------------------------------- #
# Old results scored again
# --------------------------------------------------------------------------- #
async def _old(db, run, user, title, *, source="remotive", outcome=PICKED, fit=7):
    """A result stored by an older version: a high score and a stale reason."""
    key = f"{source}-{uuid.uuid4().hex[:8]}"
    url = f"https://jobs.example.com/{key}"
    f = ScoutFinding(
        id=uuid.uuid4(),
        user_id=user.id,
        run_id=run.id,
        track_id=run.track_id,
        source=source,
        url=url,
        url_key=key,
        company="Kestrel Byte",
        title=title,
        fit_score=fit,
        why_fit="Title is close to IT Support Specialist",
        outcome=outcome,
        posted="2 days ago",
        score_parts={"title": 1.0, "total": fit},
        created_at=datetime.now(UTC),
    )
    db.add(f)
    db.add(
        ScoutCapture(
            id=uuid.uuid4(),
            user_id=user.id,
            run_id=run.id,
            url_key=key,
            url=url,
            title=title,
            company="Kestrel Byte",
            description=IT_TEXT,
            via="bot",
            captured_at=datetime.now(UTC),
        )
    )
    return f


async def _bot_run(db, user, track, sessions):
    bot = await make_bot(db, user, track, sources={"feeds": False, "apis": True})
    run = await start(db, user, bot)
    await engine.execute(
        run.id,
        sessions=sessions,
        apis=[Fake("remotive", [item("remotive", 1)])],
        client=httpx.AsyncClient(),
    )
    await db.refresh(run)
    return run


@pytest.mark.asyncio
async def test_a_new_run_stores_the_version(db_session, sessions, test_user, track):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await db_session.scalar(
        select(ScoutFinding).where(ScoutFinding.run_id == run.id)
    )
    assert f.score_version == SCORE_VERSION
    # One years number: the same read the score uses (2+ years asked, the
    # user has 3: no flag, still shown).
    assert f.years_asked is None or isinstance(f.years_asked, int)


@pytest.mark.asyncio
async def test_listing_scores_old_open_results_again(
    db_session, sessions, test_user, track
):
    run = await _bot_run(db_session, test_user, track, sessions)
    off = await _old(db_session, run, test_user, "Fraud Operations Specialist")
    on = await _old(db_session, run, test_user, "IT Support Specialist", fit=2)
    feed = await _old(
        db_session, run, test_user, "Business Controls Specialist", source="lever"
    )
    kept = await _old(
        db_session, run, test_user, "Risk Operations Specialist", outcome=SAVED
    )
    skipped = await _old(
        db_session, run, test_user, "Industry Development Specialist", outcome=SKIPPED
    )
    await db_session.commit()
    ids = [f.id for f in (off, on, feed, kept, skipped)]
    db_session.expunge_all()  # read back as stored

    page = await scout_results.list_findings(
        db_session, test_user.id, run=str(run.id), status="new"
    )
    await db_session.commit()
    off, on, feed, kept, skipped = [await db_session.get(ScoutFinding, i) for i in ids]

    # Off-title from a search source: under the bar, at the cap, honest why.
    assert off.outcome == BELOW_BAR and off.fit_score <= OFF_TITLE_CAP
    assert "Title is close" not in off.why_fit
    # A miss is a gap, never a reason it fits (spec 082 R4).
    assert "Title doesn't match your titles" in off.gaps
    assert "Title doesn't match your titles" not in off.why_fit
    assert off.score_version == SCORE_VERSION
    # On-title: today's score, filed against the bar.
    assert on.fit_score > 2 and on.outcome in (PICKED, BELOW_BAR)
    # Off-title from a company's own job list: a run today leaves it out.
    assert feed.outcome == FILTERED and feed.app_note == "Not one of your titles"
    # Kept and skipped results never change.
    assert (kept.outcome, kept.fit_score) == (SAVED, 7) and kept.score_version is None
    assert (skipped.outcome, skipped.fit_score) == (SKIPPED, 7)
    shown = {i["title"]: i for i in page["items"]}
    assert "Business Controls Specialist" not in shown
    assert shown["Fraud Operations Specialist"]["fit"] <= OFF_TITLE_CAP

    # Up to date now: listing again scores nothing.
    assert await rescore.refresh_stale(db_session, test_user.id) == 0


@pytest.mark.asyncio
async def test_the_badge_matches_results_new_right_after_a_deploy(
    client, db_session, sessions, test_user, track
):
    """Stale rows (scored before this version), one of which a run today
    leaves out: the badge, read first, already counts what Results lists."""
    run = await _bot_run(db_session, test_user, track, sessions)
    await _old(db_session, run, test_user, "IT Support Specialist")
    await _old(db_session, run, test_user, "Fraud Operations Specialist")
    await _old(db_session, run, test_user, "Payroll Clerk", source="lever")
    await db_session.commit()
    db_session.expunge_all()

    badge = (await client.get("/v1/attention")).json()["scout_review"]
    today = (await client.get("/v1/notify/today")).json()["counts"]["to_review"]
    page = (await client.get("/v1/scout/findings", params={"status": "new"})).json()
    assert badge == today == page["counts"]["new"] == len(page["items"])
    assert "Payroll Clerk" not in {i["title"] for i in page["items"]}
    # The refresh was kept: nothing is out of date any more.
    assert await rescore.refresh_stale(db_session, test_user.id) == 0


@pytest.mark.asyncio
async def test_rescore_open_after_a_resume_change(
    db_session, sessions, test_user, track
):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await _old(db_session, run, test_user, "IT Support Specialist")
    f.score_version = SCORE_VERSION  # current, but the résumé changed
    await db_session.commit()
    assert await rescore.refresh_stale(db_session, test_user.id) == 0
    assert await rescore.rescore_open(db_session, test_user.id) >= 1
    await db_session.commit()
    await db_session.refresh(f)
    assert f.why_fit != "Title is close to IT Support Specialist"


# --------------------------------------------------------------------------- #
# One years value
# --------------------------------------------------------------------------- #
class TestYears:
    def test_claude_saying_zero_is_unknown(self):
        assert "years_asked" not in scout_runs.clean_facts({"years_asked": 0})
        assert scout_runs.clean_facts({"years_asked": "4"})["years_asked"] == 4

    def test_the_bots_read_one_number(self):
        assert engine.years_asked(IT_TEXT) == 2
        assert engine.years_asked("No experience needed.") is None

    @pytest.mark.asyncio
    async def test_the_page_copy_wins_over_claudes_years(self, db_session, test_user):
        run = await _run(db_session, test_user, years=5)
        url = _url(1)
        short = (
            "Vellacor is hiring a Systems Administrator to run Microsoft 365 for "
            "our offices. You will manage users, devices and backups, and help "
            "staff with their questions. Requirements: 3+ years of experience. "
        )
        for text in (short, short + "Nice to have: PowerShell, Intune and Entra."):
            assert await scout_runs.record_capture(
                db_session,
                test_user.id,
                CaptureIn(
                    url=url,
                    title="Systems Administrator",
                    company="Vellacor",
                    location="Springfield, IL",
                    description=text,
                    via="linkedin",
                ),
            )
        # Claude said 9; the page (its longest copy) says 3+.
        await scout_runs.report_job(
            db_session,
            test_user.id,
            str(run.id),
            url,
            8,
            "fits",
            "gaps",
            facts={"title": "Systems Administrator", "years_asked": 9},
        )
        f = await db_session.scalar(
            select(ScoutFinding).where(ScoutFinding.run_id == run.id)
        )
        assert f.years_asked == 3
        # Claude's 9 would have capped it; the page's 3 doesn't.
        assert f.fit_score == 8

    @pytest.mark.asyncio
    async def test_no_years_on_the_page_keeps_claudes(self, db_session, test_user):
        run = await _run(db_session, test_user)
        await _report(db_session, test_user, run, 2, 7, years_asked=4)
        f = await db_session.scalar(
            select(ScoutFinding).where(ScoutFinding.run_id == run.id)
        )
        assert f.years_asked == 4


# --------------------------------------------------------------------------- #
# Résumé builder: answered skills
# --------------------------------------------------------------------------- #
def _inv(skill, level):
    return SkillInventory(user_id=uuid.uuid4(), skill=skill, level=level)


class TestAnsweredSkills:
    rows = [_inv("kubernetes", "have"), _inv("terraform", "some"), _inv("go", "no")]

    def test_a_little_is_added_only_when_chosen(self):
        assert si.for_resume(self.rows, []) == ["kubernetes"]
        assert si.for_resume(self.rows, ["Terraform"]) == ["kubernetes", "terraform"]
        # Never a "No", whatever is sent.
        assert si.for_resume(self.rows, ["go"]) == ["kubernetes"]

    def test_answered_ones_are_shown_with_the_answer(self):
        missing = ["Go", "Terraform", "Kubernetes", "Ansible"]
        assert si.answered(missing, self.rows) == [("Go", "no"), ("Terraform", "some")]


class TestNoSkillsRowNote:
    def test_the_note_says_what_to_do(self):
        assert "Skills:" in b.NO_SKILLS_ROW and "Me → Résumés" in b.NO_SKILLS_ROW


# --------------------------------------------------------------------------- #
# The name the user goes by
# --------------------------------------------------------------------------- #
class TestNames:
    def test_preferred_names_win(self):
        p = ApplicationProfile(
            first_name="Margarethe",
            last_name="Quillon",
            preferred_name="Greta",
            preferred_last_name="",
        )
        assert person_names.goes_by(p) == "Greta Quillon"
        assert person_names.for_file(p) == "Greta Quillon"
        assert person_names.goes_by(None) == ""

    @pytest.mark.asyncio
    async def test_resume_files_use_it(self, db_session, test_user):
        db_session.add(
            ApplicationProfile(
                user_id=test_user.id,
                first_name="Bartholomew",
                last_name="Fenwick",
                preferred_name="Bart",
            )
        )
        await db_session.flush()
        assert await apply_resume.person_name(db_session, test_user) == "Bart Fenwick"
        assert b.file_name("Bart Fenwick", "Help Desk Analyst") == (
            "Bart Fenwick - Help Desk Analyst Résumé.pdf"
        )


# --------------------------------------------------------------------------- #
# Filtered-out counts
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_drops_are_capped_per_reason_and_the_view_says_so(
    db_session, sessions, test_user, track, monkeypatch
):
    monkeypatch.setattr(engine, "MAX_DROPS_PER_REASON", 2)
    bot = await make_bot(
        db_session, test_user, track, sources={"feeds": False, "apis": True}
    )
    run = await start(db_session, test_user, bot)
    same = [item("remotive", 1)] * 5  # four "Listed twice"
    senior = [
        item(
            "remotive", 10 + n, title="Senior IT Support Specialist", company=f"Co {n}"
        )
        for n in range(3)
    ]
    await engine.execute(
        run.id,
        sessions=sessions,
        apis=[Fake("remotive", same + senior)],
        client=httpx.AsyncClient(),
    )
    db_session.expunge_all()
    stored = list(
        await db_session.scalars(select(ScoutDrop).where(ScoutDrop.run_id == run.id))
    )
    by = {}
    for d in stored:
        by[d.reason] = by.get(d.reason, 0) + 1
    # A flood of one reason never crowds out the others.
    assert by == {"repeat": 2, "too_senior": 2}
    view = await service.run_view(db_session, test_user.id, run.id)
    got = {d.reason: (d.count, d.stored) for d in view.dropped}
    assert got == {"repeat": (4, 2), "too_senior": (3, 2)}


# --------------------------------------------------------------------------- #
# Review fixes: a Keep or Skip always wins, failures aren't retried, the
# level and an unreadable pay are kept, FILTERED is told plainly
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_skip_made_meanwhile_wins(db_session, sessions, test_user, track):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await _old(db_session, run, test_user, "Fraud Operations Specialist")
    await db_session.commit()
    # Read as picked; the user skips it before the new score is written.
    f.outcome = SKIPPED
    await db_session.commit()
    wrote = await rescore._write(db_session, f.id, PICKED, {"fit_score": 2})
    await db_session.commit()
    db_session.expunge_all()
    got = await db_session.get(ScoutFinding, f.id)
    assert not wrote and (got.outcome, got.fit_score) == (SKIPPED, 7)


@pytest.mark.asyncio
async def test_a_result_that_cant_be_scored_isnt_tried_again(
    db_session, sessions, test_user, track, monkeypatch
):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await _old(db_session, run, test_user, "IT Support Specialist")
    await db_session.commit()

    def broken(*_a):
        raise ValueError("unreadable")

    monkeypatch.setattr(rescore, "changes", broken)
    assert await rescore.refresh_stale(db_session, test_user.id) == 0
    await db_session.commit()
    db_session.expunge_all()
    got = await db_session.get(ScoutFinding, f.id)
    assert got.score_version == SCORE_VERSION and got.fit_score == 7
    monkeypatch.undo()
    assert await rescore.refresh_stale(db_session, test_user.id) == 0


def test_the_level_is_kept_and_a_foreign_pay_part_too():
    row = ScoutFinding(
        source="remotive",
        url_key="k",
        url="https://jobs.example.com/k",
        title="IT Support Specialist",
        company="Kestrel Byte",
        level="mid",
        posted=None,
        score_parts={"pay": 0.0, "total": 5},
    )
    assert rescore.item_of(row, None).level == "mid"
    ctx = SimpleNamespace(criteria=criteria("it_us"))
    # Same currency as the minimum: pay is scored again.
    assert rescore._kept_pay(row, ctx) is None
    euros = SimpleNamespace(
        criteria=Criteria.from_scout(
            {"track": {"name": "IT"}, "min_pay": 50000}, min_pay_currency="EUR"
        )
    )
    assert rescore._kept_pay(row, euros) == 0.0


@pytest.mark.asyncio
async def test_after_a_change_open_results_are_scored_again(
    db_session, sessions, test_user, track
):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await _old(db_session, run, test_user, "IT Support Specialist")
    f.score_version = SCORE_VERSION
    await db_session.commit()
    await rescore.after_change(test_user.id, sessions=sessions)
    db_session.expunge_all()
    got = await db_session.get(ScoutFinding, f.id)
    assert got.why_fit != "Title is close to IT Support Specialist"
    # Never fails the save it follows.
    await rescore.after_change(test_user.id)  # tests refuse its own sessions


@pytest.mark.asyncio
async def test_a_filtered_result_says_why(db_session, sessions, test_user, track):
    run = await _bot_run(db_session, test_user, track, sessions)
    f = await _old(db_session, run, test_user, "Payroll Clerk", source="lever")
    await db_session.commit()
    await rescore.refresh_stale(db_session, test_user.id)
    await db_session.commit()
    with pytest.raises(HTTPException) as kept:
        await review.save_one(db_session, test_user.id, f.id, SaveFindingIn())
    assert kept.value.status_code == 409
    assert "isn't one of your titles" in kept.value.detail
    with pytest.raises(HTTPException) as passed:
        await scout_results.pass_finding(db_session, test_user.id, f.id)
    assert "isn't one of your titles" in passed.value.detail
    db_session.expunge_all()
    bands = await scout_runs._bands(
        db_session, [await db_session.get(ScoutRun, run.id)]
    )
    assert bands[run.id].get("off_title") == 1 and "repeats" not in bands[run.id]
