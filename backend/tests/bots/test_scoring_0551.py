"""Bots: honest scores that know your résumé (0.55.1 fixes, spec 049 PR A).

The Tester Bot's report: every result scored 6–7 ("great") only because
"Title is close to IT Support Specialist" — FinOps Specialist, Program
Management Specialist CRM (Boston), HR Specialist – New College Grad, IT Site
Specialist (NY HQ) — and three "Not my field" skips offered nothing.

Covers: title closeness on field words, the title filter on every source,
the caps that keep "great" honest, the master résumé and "Have it" skills in
the score, far places dropped, and skip reasons that offer a rule.
Invented people, companies and résumé; no network, no AI.
"""

import uuid

import httpx
import pytest
from sqlalchemy import select

from app.models.resume import Resume
from app.models.scout import SKIPPED, ScoutFinding
from app.models.skill_inventory import SkillInventory
from app.schemas.bots import RuleIn
from app.services.bots import engine, learn, service
from app.services.scout_rules import Criteria, Drop, Keep, decide_row, score, titles
from app.services.scout_rules import place as place_mod
from tests.bots.test_engine import Fake, findings, item, make_bot, start

IT_RESUME = (
    "IT support technician. Supported 300 users on Windows 11 and Active "
    "Directory; managed Microsoft 365 accounts and ServiceNow tickets; set up "
    "VPN and printers; imaged laptops with SCCM. Strong communication, "
    "teamwork and documentation."
)
IT_TEXT = (
    "Join our help desk. You'll support Windows laptops, reset accounts in "
    "Active Directory, manage Microsoft 365 and work tickets in ServiceNow. "
    "Good communication and teamwork."
)


def bot_criteria(**track) -> Criteria:
    """The tester's bot: an IT Support Specialist template near home, 25 mi,
    no typed key skills."""
    return Criteria.from_scout(
        {
            "location": "Maplecrest, OR",
            "country": "US",
            "radius_miles": 25,
            "remote": "any",
            "posted_within_days": 7,
            "track": {
                "name": "IT Support",
                "titles": ["IT Support Specialist"],
                "related": [],
                "skills": [],
                "levels": ["entry", "mid"],
                "years": 2,
                **track,
            },
        },
        country="US",
    )


# --------------------------------------------------------------------------- #
# Titles: field words, not role nouns
# --------------------------------------------------------------------------- #
NOT_CLOSE = [
    "FinOps Specialist",
    "Program Management Specialist CRM",
    "HR Specialist – New College Grad",
    "Marketing Specialist",
    "Staff Accountant",
]
CLOSE = [
    "Desktop Support Technician",
    "Help Desk Analyst",
    "IT Support Engineer",
    "Service Desk Specialist",
    "Senior IT Support Specialist II",
    "Technical Support Engineer",
]


@pytest.mark.parametrize("title", NOT_CLOSE)
def test_a_shared_role_noun_is_not_close(title):
    assert titles.similarity(title, "IT Support Specialist") == 0
    assert not titles.close(title, ["IT Support Specialist"])
    c = {"track": {"titles": ["IT Support Specialist"]}}
    assert not engine.title_fits(title, c)


def test_a_partial_overlap_is_kept_but_not_close():
    # "Support" in common: a company feed keeps it, but it scores no title.
    title = "Customer Support Specialist"
    assert 0 < titles.similarity(title, "IT Support Specialist") < titles.CLOSE
    assert engine.title_fits(title, {"track": {"titles": ["IT Support Specialist"]}})
    s = score({"title": title, "text": IT_TEXT}, bot_criteria(), IT_RESUME)
    assert s.parts["title"].earned == 0 and s.total <= 5


# The lead's probes: some field word in common, so a company feed keeps them
# (how close they are counts in the score).
OVERLAP = [
    ("3rd Grade Teacher", "Elementary Teacher"),
    ("Class A Truck Driver", "CDL Driver"),
    ("Systems Support Specialist", "IT Support Specialist"),
    ("2nd Shift Welder", "Welder"),
]


@pytest.mark.parametrize(("title", "mine"), OVERLAP)
def test_any_field_word_in_common_keeps_a_feed_job(title, mine):
    assert titles.similarity(title, mine) > 0
    assert engine.title_fits(title, {"track": {"titles": [mine]}})


def test_grades_classes_and_ordinals_are_not_field_words():
    assert titles.read("3rd Grade Teacher")[0] == {"teacher"}
    assert titles.read("Class A Truck Driver")[0] == {"truck", "driver"}
    assert titles.read("Class B CDL Driver")[0] == {"cdl", "driver"}


@pytest.mark.parametrize("title", CLOSE)
def test_the_same_work_under_another_name_is_close(title):
    assert titles.close(title, ["IT Support Specialist"])
    assert engine.title_fits(title, {"track": {"titles": ["IT Support Specialist"]}})


def test_close_titles_in_other_fields_and_languages():
    assert titles.close("Staff Nurse - Surgical Ward", ["Registered Nurse"])
    assert titles.close("Elektriker (m/w/d)", ["Elektriker"])
    assert titles.close("Vendeuse H/F", ["Vendeur"])
    assert not titles.close("Forklift Operator", ["Registered Nurse"])
    # A title with no field words is compared whole.
    assert titles.close("Store Manager", ["Manager"])


def test_a_related_title_keeps_a_job():
    c = {"track": {"titles": ["IT Support Specialist"], "related": ["Network Admin"]}}
    assert engine.title_fits("Network Administrator", c)


# --------------------------------------------------------------------------- #
# Scores: the tester's results, now honest
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("title", NOT_CLOSE[:3])
def test_off_title_jobs_never_reach_the_bar(title):
    c = bot_criteria()
    s = score(
        {"title": title, "place": "Maplecrest, OR", "posted": "today", "text": IT_TEXT},
        c,
        IT_RESUME,
        bar=6,
    )
    assert s.total <= 5
    assert s.parts["title"].earned == 0
    assert "Title doesn't match your titles" in s.reasons
    assert not any("close to" in r for r in s.reasons)


@pytest.mark.parametrize("title", CLOSE[:4])
def test_real_it_jobs_score_great_from_the_resume(title):
    s = score(
        {"title": title, "place": "Maplecrest, OR", "posted": "today", "text": IT_TEXT},
        bot_criteria(),
        IT_RESUME,
    )
    assert s.total >= 6, s.reasons
    assert any("résumé covers" in r for r in s.reasons)


IT_JOB = {
    "title": "IT Support Specialist",
    "place": "Maplecrest, OR",
    "posted": "today",
    "text": IT_TEXT,
}


def test_skills_compared_and_low_cap_the_score():
    # The posting names Windows, Active Directory, Microsoft 365, ServiceNow;
    # this résumé shows none of them.
    s = score(IT_JOB, bot_criteria(), "Python and React developer.")
    assert s.parts["skills"].earned == 0
    assert s.total <= 5
    assert any("covers 0 of" in r for r in s.reasons)
    # The bar the caller gives is the one kept below.
    assert score(IT_JOB, bot_criteria(), "Python only.", bar=4).total <= 3


def test_nothing_to_compare_is_neutral_and_never_caps():
    # No key skills, résumé or "Have it" skills: half, with the hint.
    s = score(IT_JOB, bot_criteria())
    assert s.parts["skills"].earned == s.parts["skills"].weight / 2
    assert s.total >= 6
    assert any("No skills of yours to compare" in r for r in s.reasons)
    # An unopened posting (no text): half, no reason, no cap.
    bare = score({**IT_JOB, "text": ""}, bot_criteria(), IT_RESUME)
    assert bare.parts["skills"].earned == bare.parts["skills"].weight / 2
    assert bare.total >= 6


def test_soft_skills_never_count():
    soft = "We want communication, teamwork, leadership and documentation."
    s = score(
        {"title": "IT Support Specialist", "posted": "today", "text": soft},
        bot_criteria(skills=["Communication", "Teamwork"]),
        IT_RESUME,
    )
    # Not a match (the résumé names them too): nothing was compared.
    assert s.parts["skills"].earned == s.parts["skills"].weight / 2
    assert not any("covers" in r or "key skills" in r for r in s.reasons)


# Other fields: the word lists know only office/tech skills for now, so a
# matching résumé must not be capped as "no evidence".
FIELDS = [
    (
        "Registered Nurse – Med/Surg",
        ["Registered Nurse"],
        "Provide patient care on a med/surg unit: assessments, medication "
        "administration, IV starts, charting in the EHR. BLS and ACLS.",
        "Registered nurse, 2 years on a med/surg floor. Patient care, "
        "medication administration, IV therapy, charting. BLS, ACLS.",
    ),
    (
        "MIG Welder - 2nd Shift",
        ["Welder"],
        "MIG and TIG welding of steel frames; read blueprints; use grinders.",
        "Welder: MIG and TIG welding, blueprint reading, grinding, fabrication.",
    ),
    (
        "3rd Grade Teacher",
        ["Elementary Teacher"],
        "Plan lessons, manage the classroom and assess reading for 3rd grade.",
        "Elementary teacher: lesson planning, classroom management, reading.",
    ),
    (
        "Class A Truck Driver",
        ["CDL Driver", "Truck Driver"],
        "Regional routes, clean MVR, pre-trip inspections, ELD logs.",
        "Class A CDL driver: regional routes, pre-trip inspections, ELD logs.",
    ),
]


@pytest.mark.parametrize(("title", "mine", "text", "resume"), FIELDS)
def test_other_fields_with_a_matching_resume_reach_the_bar(title, mine, text, resume):
    s = score(
        {"title": title, "place": "Maplecrest, OR", "posted": "today", "text": text},
        bot_criteria(titles=mine),
        resume,
    )
    assert s.parts["title"].earned > 0
    assert s.total >= 6, s.reasons
    assert not any("add your résumé" in r for r in s.reasons)


def test_have_it_skills_and_key_skills_blend_in():
    text = "Help desk role: Windows, Active Directory, Jamf and Okta."
    p = {"title": "Help Desk Analyst", "posted": "today", "text": text}
    only_resume = score(p, bot_criteria(), IT_RESUME)
    with_have = score(p, bot_criteria(), IT_RESUME, have=["jamf", "okta"])
    assert with_have.parts["skills"].earned > only_resume.parts["skills"].earned
    keyed = score(p, bot_criteria(skills=["Jamf", "Windows"]), IT_RESUME)
    assert any(r.startswith("Has 2 of 2 key skills") for r in keyed.reasons)
    # "Have it" skills alone are evidence too.
    alone = score(p, bot_criteria(), have=["windows", "active directory"])
    assert alone.parts["skills"].earned > 0
    assert any(r.startswith("Your skills cover") for r in alone.reasons)


# --------------------------------------------------------------------------- #
# Place: far on-site jobs are dropped before scoring
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "where",
    ["Boston, MA", "Boston", "NY HQ", "New York HQ", "New York City", "Boston Office"],
)
def test_far_places_drop_for_a_25_mile_bot(where):
    d = decide_row({"title": "IT Site Specialist", "place": where}, bot_criteria())
    assert isinstance(d, Drop) and d.reason == "too_far", d


@pytest.mark.parametrize("where", ["Cedar Hollow, OR", "Fernbrook, WA", "Remote (US)"])
def test_near_places_and_remote_stay(where):
    d = decide_row({"title": "Help Desk Analyst", "place": where}, bot_criteria())
    assert isinstance(d, Keep), d


def test_a_state_code_that_is_also_a_small_word_is_read():
    # "OR" and "IN" used to be read as the words "or" / "in" and lost, so a
    # bot near "Maplecrest, OR" knew only "the US" and kept Boston.
    assert place_mod.search_place("Maplecrest, OR", "US").state == "OR"
    assert place_mod.read_place("Carmel, IN", "US").state == "IN"
    # Still a word inside a sentence, in any case.
    assert place_mod.read_place("Austin, TX or Remote").mode == "remote"
    shouted = place_mod.read_place("REMOTE OR HYBRID", "US")
    assert all(s.state != "OR" for s in shouted.spots)
    assert place_mod.read_place("Remote, OR", "US").state == "OR"


# --------------------------------------------------------------------------- #
# Learning: skip reasons offer a rule after 3 (made only on Yes)
# --------------------------------------------------------------------------- #
def _skips(reason, titles_, **kw):
    return [
        learn.Skip(reason, t, f"Company {i}", kw.get("pay"))
        for i, t in enumerate(titles_)
    ]


def test_not_my_field_offers_to_leave_out_the_field_word():
    skips = _skips(
        "not_my_field", ["FinOps Specialist", "FinOps Analyst", "HR Specialist"]
    )
    out = learn.offers(skips, own_titles=["IT Support Specialist"])
    offer = out[0]
    assert offer.kind == "exclude_word" and offer.value == "FinOps"
    assert offer.text.startswith("You skipped 3 jobs as not your field")
    # The user's own title words are never offered.
    own = learn.offers(
        _skips("not_my_field", ["Support Specialist"] * 3),
        own_titles=["IT Support Specialist"],
    )
    assert all(o.value.lower() not in ("support", "specialist") for o in own)
    # Two skips: nothing yet; a "No" is remembered.
    assert learn.offers(skips[:2], own_titles=["IT Support Specialist"]) == []
    assert all(
        o.key != offer.key
        for o in learn.offers(
            skips, own_titles=["IT Support Specialist"], dismissed=[offer.key]
        )
    )


def test_too_far_offers_a_smaller_radius():
    skips = _skips("too_far", ["Help Desk Analyst"] * 3)
    out = learn.offers(skips, settings=learn.Settings(radius=25))
    assert (out[0].kind, out[0].value) == ("radius", "15")
    assert "within 15 mi instead of 25" in out[0].text
    # Already as small as it goes, or no radius: nothing to offer.
    for radius in (5, None):
        out = learn.offers(skips, settings=learn.Settings(radius=radius))
        assert all(o.kind != "radius" for o in out)


def test_pay_offers_a_higher_minimum():
    skips = _skips("pay", ["Help Desk Analyst"] * 3, pay=52000)
    out = learn.offers(skips, settings=learn.Settings(min_pay=45000, currency="USD"))
    pay = next(o for o in out if o.kind == "min_pay")
    assert pay.value == "53000"
    assert "raise your minimum to $53,000 a year" in pay.text
    # Pay not listed: 10% over the old minimum.
    bare = _skips("pay", ["Help Desk Analyst"] * 3)
    raised = learn.offers(bare, settings=learn.Settings(min_pay=20, pay_period="hour"))
    assert next(o for o in raised if o.kind == "min_pay").value == "22"
    # No minimum and no pay known: nothing to offer.
    assert all(o.kind != "min_pay" for o in learn.offers(bare))


def test_too_senior_offers_the_level_word():
    skips = _skips(
        "too_senior",
        ["Senior Help Desk Analyst", "Senior Desktop Technician", "Lead IT Support"],
    )
    out = learn.offers(skips, own_titles=["Help Desk Analyst"])
    level = next(o for o in out if o.kind == "block_level_word")
    assert level.value == "Senior"
    assert "too senior" in level.text
    made = learn.offers(
        skips,
        own_titles=["Help Desk Analyst"],
        settings=learn.Settings(too_senior=("Senior",)),
    )
    assert all(o.key != level.key for o in made)


# --------------------------------------------------------------------------- #
# The engine: master résumé, "Have it" skills, where the title filter runs
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_run_scores_from_the_master_resume_and_ranks_api_titles(
    db_session, sessions, test_user, track
):
    track.key_skills = []
    db_session.add_all(
        [
            Resume(
                id=uuid.uuid4(),
                user_id=test_user.id,
                filename="master.pdf",
                mime_type="application/pdf",
                file_size_bytes=10,
                extracted_text=IT_RESUME,
                is_active=False,
                is_master=True,
            ),
            SkillInventory(user_id=test_user.id, skill="jamf", level="have"),
        ]
    )
    await db_session.commit()
    bot = await make_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)

    ctx = await engine.context(db_session, run)
    assert ctx.resume_text == IT_RESUME
    # About me (049 B): the résumé's skills join the "Have it" ones.
    assert "jamf" in ctx.have
    assert {"Active Directory", "ServiceNow"} <= set(ctx.have)

    api = Fake(
        "remotive",
        [
            item("remotive", 1, title="Help Desk Analyst", text=IT_TEXT),
            item("remotive", 2, title="FinOps Specialist", text=IT_TEXT),
            item("remotive", 3, title="HR Specialist – New College Grad"),
        ],
    )
    await engine.execute(
        run.id, sessions=sessions, apis=[api], client=httpx.AsyncClient()
    )
    await db_session.refresh(run)
    # A source searched by title never drops on title: off-title jobs are
    # scored, and stay below the bar.
    assert "title_off" not in run.stats["dropped"]
    by_title = {f.title: f for f in await findings(db_session, run)}
    assert by_title["Help Desk Analyst"].fit_score >= 6
    assert "résumé covers" in by_title["Help Desk Analyst"].why_fit
    assert by_title["FinOps Specialist"].fit_score <= 5
    assert by_title["HR Specialist – New College Grad"].fit_score <= 5


@pytest.mark.asyncio
async def test_company_lists_drop_titles_with_no_field_word_in_common(
    db_session, test_user, track
):
    bot = await make_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    ctx = await engine.context(db_session, run)
    names = [
        "FinOps Specialist",
        "HR Specialist – New College Grad",
        "Program Management Specialist CRM",
        "Systems Support Specialist",
        "Help Desk Analyst",
    ]
    rows = [item("greenhouse", n, title=t) for n, t in enumerate(names)]
    kept = await engine.judge_rows(
        db_session, ctx, rows, engine._tally(), by_company=True
    )
    assert [it.title for _, it in kept] == names[3:]
    # The same rows from a title search all stay (scored instead).
    again = [item("adzuna", n, title=t) for n, t in enumerate(names)]
    ctx2 = await engine.context(db_session, run)
    ctx2.ids.clear(), ctx2.urls.clear(), ctx2.jobs.clear()
    assert len(await engine.judge_rows(db_session, ctx2, again, engine._tally())) == 5


@pytest.mark.asyncio
async def test_saying_yes_to_a_radius_or_pay_offer_changes_the_bot(
    db_session, test_user, track
):
    bot = await make_bot(db_session, test_user, track)
    await service.change_rule(
        db_session, test_user.id, bot.id, RuleIn(kind="radius", value="15")
    )
    await service.change_rule(
        db_session, test_user.id, bot.id, RuleIn(kind="min_pay", value="53000")
    )
    assert bot.radius == 15
    assert bot.min_pay["amount"] == 53000


@pytest.mark.asyncio
async def test_offers_read_the_bots_settings_and_skipped_pay(
    db_session, sessions, test_user, track
):
    bot = await make_bot(db_session, test_user, track)
    run = await start(db_session, test_user, bot)
    api = Fake(
        "remotive",
        [
            item("remotive", n, title="Help Desk Analyst", company=f"Firm {n}")
            for n in range(3)
        ],
    )
    await engine.execute(
        run.id, sessions=sessions, apis=[api], client=httpx.AsyncClient()
    )
    rows = list(
        await db_session.scalars(
            select(ScoutFinding).where(ScoutFinding.run_id == run.id)
        )
    )
    assert len(rows) == 3
    for f in rows:
        f.outcome = SKIPPED
        f.skip_reason = "too_far"
    await db_session.commit()
    out = await service.offers(db_session, test_user.id, bot.id)
    assert [(o.kind, o.value) for o in out] == [("radius", "15")]


@pytest.mark.asyncio
async def test_not_my_field_never_offers_a_related_title_word(
    db_session, sessions, test_user, track
):
    track.related_titles = ["Network Administrator"]
    await db_session.commit()
    bot = await make_bot(db_session, test_user, track, titles=["Help Desk Analyst"])
    run = await start(db_session, test_user, bot)
    api = Fake(
        "remotive",
        [
            item("remotive", n, title="Network Operations Tech", company=f"Firm {n}")
            for n in range(3)
        ],
    )
    await engine.execute(
        run.id, sessions=sessions, apis=[api], client=httpx.AsyncClient()
    )
    for f in await findings(db_session, run):
        f.outcome = SKIPPED
        f.skip_reason = "not_my_field"
    await db_session.commit()
    out = await service.offers(db_session, test_user.id, bot.id)
    assert out, "three skips offer a rule"
    assert all(o.value.lower() != "network" for o in out)
    assert any(o.value == "Operations" for o in out)
