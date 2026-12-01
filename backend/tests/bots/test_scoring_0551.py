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
    "Customer Support Specialist",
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
    assert titles.similarity(title, "IT Support Specialist") < titles.CLOSE
    assert not titles.close(title, ["IT Support Specialist"])
    c = {"track": {"titles": ["IT Support Specialist"]}}
    assert not engine.title_fits(title, c)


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


def test_unknown_skills_count_nothing_and_cap_the_score():
    # No key skills, no résumé, no "Have it" skills: no evidence.
    s = score(
        {
            "title": "IT Support Specialist",
            "place": "Maplecrest, OR",
            "posted": "today",
            "text": IT_TEXT,
        },
        bot_criteria(),
    )
    assert s.parts["skills"].earned == 0
    assert s.total <= 5
    assert any("No skills of yours to compare" in r for r in s.reasons)
    # The bar the caller gives is the one kept below.
    assert (
        score(
            {"title": "IT Support Specialist", "text": IT_TEXT}, bot_criteria(), bar=4
        ).total
        <= 3
    )


def test_soft_skills_never_count():
    soft = "We want communication, teamwork, leadership and documentation."
    s = score(
        {"title": "IT Support Specialist", "posted": "today", "text": soft},
        bot_criteria(skills=["Communication", "Teamwork"]),
        IT_RESUME,
    )
    assert s.parts["skills"].earned == 0
    assert s.total <= 5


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
    # Still a word inside a sentence.
    assert place_mod.read_place("Austin, TX or Remote").mode == "remote"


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
# The engine: master résumé, "Have it" skills, title filter on every source
# --------------------------------------------------------------------------- #
@pytest.mark.asyncio
async def test_a_run_scores_from_the_master_resume_and_filters_api_titles(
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
    assert ctx.have == ("jamf",)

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
    assert run.stats["dropped"] == {"title_off": 2}
    kept = await findings(db_session, run)
    assert [f.title for f in kept] == ["Help Desk Analyst"]
    assert "résumé covers" in kept[0].why_fit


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
