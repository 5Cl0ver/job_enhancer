"""Knows you: job data for every field + titles you'd be good at (spec 049 B).

Covers the O*NET-built field data (title → occupation without AI, level
hints, skill words), About me (résumé, past titles, years, skills, place),
field-aware scoring (a nurse's and a welder's postings get real skill
evidence), title suggestions for four invented résumés, the bot-setup API
(owner only) and the credits. Invented people, companies and places; no
network, no AI.
"""

import uuid
from datetime import UTC, date, datetime

import pytest

from app.models.application_profile import ApplicationProfile
from app.models.resume import Resume
from app.models.resume_track import ResumeTrack
from app.models.skill_inventory import SkillInventory
from app.services import about_me
from app.services.bots import titles as bot_titles
from app.services.field_data import lookup
from app.services.scout_rules import Criteria, score
from app.services.scout_rules import place as place_mod
from app.services.scout_rules.score import asked_skills
from tests import field_people as fp
from tests.api.test_scout_tracks import _other_user


# --------------------------------------------------------------------------- #
# Title → occupation, across fields
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("title", "code"),
    [
        # healthcare
        ("Registered Nurse", "29-1141"),
        ("RN - ICU Night Shift", "29-1141"),
        ("Sr. Registered Nurse (RN) - Med/Surg", "29-1141"),
        ("Licensed Practical Nurse", "29-2061"),
        ("LPN", "29-2061"),
        ("Certified Nursing Assistant", "31-1131"),
        ("Medical Assistant", "31-9092"),
        # trades
        ("Welder", "51-4121"),
        ("Structural Welder", "51-4121"),
        ("Welder/Fabricator", "51-4121"),
        ("HVAC Technician", "49-9021"),
        # teaching
        ("Elementary School Teacher", "25-2021"),
        ("High School Math Teacher", "25-20"),
        # driving and warehouse
        ("CDL Class A Truck Driver", "53-3032"),
        ("Truck Driver", "53-3032"),
        ("Forklift Operator", "53-7051"),
        # retail and food
        ("Cashier", "41-2011"),
        ("Retail Sales Associate", "41-2031"),
        ("Barista", "35-3023"),
        ("Line Cook", "35-201"),
        # finance and office
        ("Staff Accountant", "13-2011"),
        ("Senior Accountant", "13-2011"),
        ("Bookkeeper", "43-3031"),
        ("Customer Service Representative", "43-4051"),
        # IT
        ("IT Support Specialist", "15-1232"),
        ("Desktop Support Technician", "15-1232"),
        ("Software Engineer II", "15-1252"),
    ],
)
def test_titles_map_to_their_work(title, code):
    codes = lookup.occupations(title)
    assert codes, title
    assert codes[0].startswith(code), (title, codes)


def test_a_role_noun_alone_names_no_work():
    assert lookup.match("Specialist").codes == ()
    assert lookup.match("Senior Team Lead").codes == ()
    assert lookup.match("").how == "none"


def test_how_a_title_was_matched():
    assert lookup.match("Registered Nurse").how == "exact"
    assert lookup.match("High School Math Teacher").how == "fuzzy"
    assert lookup.match("HVAC Technician").how == "head"


def test_normalize_strips_levels_shifts_tags_and_brackets():
    assert lookup.normalize("Sr. Registered Nurse (RN) - Night Shift") == (
        "registered nurse"
    )
    assert lookup.normalize("Welder II - 2nd Shift, Remote") == "welder"
    assert lookup.normalize("3rd Grade Teacher") == "teacher"
    assert lookup.normalize("Class A CDL Driver") == "cdl driver"


def test_level_hint_reads_the_level_word_and_the_job_zone():
    nurse = lookup.level_hint("Senior Registered Nurse")
    assert nurse.tier == "senior" and nurse.zone == 4
    welder = lookup.level_hint("Welder")
    assert welder.tier is None and welder.zone == 2
    assert lookup.level_hint("Specialist") == lookup.LevelHint(None, None)


@pytest.mark.parametrize(
    ("title", "words"),
    [
        ("Registered Nurse", {"medication administration", "bls", "epic"}),
        ("Welder", {"tig welding", "blueprint reading", "plasma cutting"}),
        ("Truck Driver", {"class a cdl", "pre-trip inspection"}),
        ("Cashier", {"cash handling", "pos"}),
        ("Elementary School Teacher", {"lesson planning", "classroom management"}),
        ("Staff Accountant", {"general ledger", "account reconciliation"}),
    ],
)
def test_each_field_has_its_own_skill_words(title, words):
    vocab = set(lookup.skills_for(lookup.occupations(title)))
    assert words <= vocab
    assert not vocab & {"communication", "teamwork", "time management"}


def test_the_data_is_small_and_credited():
    total = sum(
        (lookup.DATA_DIR / n).stat().st_size
        for n in (lookup.TITLES_FILE, lookup.OCCUPATIONS_FILE, lookup.TERMS_FILE)
    )
    assert total < 8_000_000
    assert lookup.release() == "31.0"


# --------------------------------------------------------------------------- #
# About me
# --------------------------------------------------------------------------- #
def test_past_titles_most_recent_first_and_years_counted_once():
    titles = about_me.past_titles({"work": list(reversed(fp.NURSE_WORK))})
    assert [t.title for t in titles] == [
        "Registered Nurse",
        "Certified Nursing Assistant",
    ]
    # Mar 2016 – Dec 2026, no gaps
    assert about_me.years_total(titles, date(2026, 12, 1)) == 10.8
    overlapping = about_me.past_titles(
        {
            "work": [
                fp.job("Cook", "Example Diner", (2020, 1), (2021, 12)),
                fp.job("Dishwasher", "Example Diner", (2021, 1), (2022, 12)),
                {"title": "Volunteer", "company": "", "start_year": None},
            ]
        }
    )
    assert about_me.years_total(overlapping) == 3.0
    assert about_me.years_total(()) is None


def test_about_me_reads_field_skills_from_the_resume():
    nurse = fp.about("nurse")
    lowered = {s.lower() for s in nurse.skills}
    assert {"medication administration", "iv therapy", "wound care", "epic"} <= lowered
    assert nurse.occupations[0].startswith("29-1141")
    welder = fp.about("welder")
    assert {"tig welding", "plasma cutting", "blueprint reading"} <= {
        s.lower() for s in welder.skills
    }
    # The résumé's own wording is kept ("IV therapy", not "iv therapy").
    assert "IV therapy" in nurse.resume_skills


def test_about_me_picks_the_occupation_the_skills_fit():
    teacher = fp.about("teacher")
    # "Teaching Assistant" alone reads as a university one; IEPs and small
    # groups say school.
    assert "25-9042.00" in teacher.occupations


@pytest.mark.asyncio
async def test_about_me_from_the_database(db_session, test_user):
    master = Resume(
        id=uuid.uuid4(),
        user_id=test_user.id,
        filename="dana.pdf",
        mime_type="application/pdf",
        file_size_bytes=10,
        extracted_text=fp.NURSE_TEXT,
        is_active=True,
        is_master=True,
        parsed_history={"work": fp.NURSE_WORK, "skills": ["Pyxis"]},
    )
    other = Resume(
        id=uuid.uuid4(),
        user_id=test_user.id,
        filename="welding.pdf",
        mime_type="application/pdf",
        file_size_bytes=10,
        extracted_text=fp.WELDER_TEXT,
        is_active=False,
        parsed_history={"work": fp.WELDER_WORK},
    )
    track = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="Welding",
        target_titles=["Welder"],
        key_skills=["Oxy-acetylene"],
        min_pay=50000,
        resume_id=other.id,
    )
    db_session.add_all(
        [
            master,
            other,
            track,
            ApplicationProfile(
                user_id=test_user.id,
                city="Maplecrest",
                state="OR",
                country="United States",
            ),
            SkillInventory(user_id=test_user.id, skill="Hoyer lift", level="have"),
        ]
    )
    await db_session.commit()

    me = await about_me.about_me(db_session, test_user.id)
    assert me.resume_id == master.id and me.resume_is_master
    assert me.past_titles[0].title == "Registered Nurse"
    assert "Pyxis" in me.skills and "Hoyer lift" in me.have
    assert me.place == about_me.Place("Maplecrest", "OR", "US")
    assert me.place.text == "Maplecrest, OR"
    assert me.currency == "USD"
    assert me.min_pay is None

    typed = await about_me.about_me(db_session, test_user.id, track)
    assert typed.resume_id == other.id  # the type's own résumé
    assert typed.past_titles[0].title == "MIG Welder"
    assert "Oxy-acetylene" in typed.key_skills
    assert typed.min_pay == 50000 and typed.min_pay_currency == "USD"


@pytest.mark.asyncio
async def test_about_me_is_kept_per_run_until_the_resume_changes(db_session, test_user):
    resume = Resume(
        id=uuid.uuid4(),
        user_id=test_user.id,
        filename="dana.pdf",
        mime_type="application/pdf",
        file_size_bytes=10,
        extracted_text=fp.NURSE_TEXT,
        is_active=True,
        is_master=True,
        parsed_history={"work": fp.NURSE_WORK},
    )
    db_session.add(resume)
    await db_session.commit()
    run = uuid.uuid4()
    first = await about_me.about_me(db_session, test_user.id, cache_key=run)
    assert await about_me.about_me(db_session, test_user.id, cache_key=run) is first
    resume.parsed_history = {"work": fp.WELDER_WORK}
    resume.parsed_history_at = datetime(2026, 12, 1, tzinfo=UTC)
    await db_session.commit()
    again = await about_me.about_me(db_session, test_user.id, cache_key=run)
    assert again is not first and again.past_titles[0].title == "MIG Welder"


@pytest.mark.asyncio
async def test_about_me_with_nothing_yet(db_session, test_user):
    me = await about_me.about_me(db_session, test_user.id)
    assert me.resume_text is None and me.past_titles == () and me.skills == ()
    assert me.place == about_me.Place() and me.currency is None


@pytest.mark.asyncio
async def test_about_me_never_uses_another_users_type(db_session, test_user):
    other = await _other_user(db_session)
    theirs = ResumeTrack(
        id=uuid.uuid4(), user_id=other.id, name="Theirs", key_skills=["Secret"]
    )
    db_session.add(theirs)
    await db_session.commit()
    me = await about_me.about_me(db_session, test_user.id, theirs)
    assert me.key_skills == ()


def test_country_codes_from_names():
    assert place_mod.country_code("United States") == "US"
    assert place_mod.country_code("us") == "US"
    assert place_mod.country_code("Deutschland") == "DE"
    assert place_mod.country_code("Atlantis") is None
    assert place_mod.country_code(None) is None


# --------------------------------------------------------------------------- #
# Field-aware scoring
# --------------------------------------------------------------------------- #
def criteria(titles: list[str]) -> Criteria:
    return Criteria.from_scout(
        {
            "location": "Maplecrest, OR",
            "country": "US",
            "remote": "any",
            "track": {
                "name": titles[0],
                "titles": titles,
                "related": [],
                "skills": [],
                "levels": ["entry", "mid"],
            },
        },
        country="US",
    )


def posting(title: str, text: str) -> dict:
    return {
        "title": title,
        "company": "Example Health",
        "place": "Maplecrest, OR",
        "text": text,
    }


def test_a_nurses_posting_gets_real_skill_evidence():
    asked = asked_skills("Registered Nurse", fp.NURSE_POSTING)
    assert {"medication administration", "iv therapy", "wound care", "epic"} <= set(
        asked
    )
    assert "communication" not in asked and "teamwork" not in asked

    nurse = fp.about("nurse")
    s = score(
        posting("Registered Nurse", fp.NURSE_POSTING),
        criteria(["Registered Nurse"]),
        nurse.resume_text,
        have=nurse.skills,
    )
    assert "Your résumé covers" in "; ".join(s.reasons)
    assert s.parts["skills"].earned >= 0.8 * s.parts["skills"].weight
    assert s.total >= 7


def test_a_welders_posting_gets_real_skill_evidence():
    asked = asked_skills("Welder", fp.WELDER_POSTING)
    # "mig" inside "mig welding" is that one, not two skills.
    assert "mig welding" in asked and "mig" not in asked
    assert {"blueprint reading", "plasma cutting", "forklift"} <= set(asked)

    welder = fp.about("welder")
    good = score(
        posting("Welder", fp.WELDER_POSTING),
        criteria(["MIG Welder", "Welder"]),
        welder.resume_text,
        have=welder.skills,
    )
    assert good.total >= 7
    # A nurse's résumé on the welding job: the field's words alone are no
    # evidence against (only tech, key or own skills are): neutral, no cap.
    nurse = fp.about("nurse")
    neutral = score(
        posting("Welder", fp.WELDER_POSTING),
        criteria(["Welder"]),
        nurse.resume_text,
        have=nurse.skills,
    )
    assert neutral.parts["skills"].earned == 0.5 * neutral.parts["skills"].weight
    # With key skills it can compare, low skills keep it under the bar.
    keyed = Criteria.from_scout(
        {
            "country": "US",
            "track": {"titles": ["Welder"], "skills": ["Epic", "Telemetry"]},
        },
        country="US",
    )
    poor = score(
        posting("Welder", fp.WELDER_POSTING),
        keyed,
        nurse.resume_text,
        have=nurse.skills,
    )
    assert poor.parts["skills"].earned < 0.2 * poor.parts["skills"].weight
    assert poor.total < 6


NURSE_SHORT = "Registered Nurse, Example Hospital, 2019 - present."
NURSE_ES = (
    "Enfermera registrada en Hospital Ejemplo desde 2019: administración de "
    "medicamentos, cuidado de heridas, educación del paciente."
)
WELDER_SHORT = "Welder at Example Fabrication since 2018."


@pytest.mark.parametrize(
    ("title", "text", "resume", "have", "names"),
    [
        ("Registered Nurse", fp.NURSE_POSTING, NURSE_ES, (), ["Registered Nurse"]),
        ("Registered Nurse", fp.NURSE_POSTING, NURSE_SHORT, (), ["Registered Nurse"]),
        ("Registered Nurse", fp.NURSE_POSTING, None, ("BLS", "Epic"), ["RN"]),
        ("Welder", fp.WELDER_POSTING, WELDER_SHORT, (), ["Welder"]),
    ],
)
def test_field_words_never_sink_a_good_title(title, text, resume, have, names):
    """049 B review: a Spanish or short résumé, or no résumé with "Have it"
    skills, that doesn't repeat the field's words still reaches the bar."""
    s = score(posting(title, text), criteria(names), resume, have=have)
    assert s.total >= 6, s
    assert s.parts["skills"].earned >= 0.5 * s.parts["skills"].weight


def test_field_words_raise_the_share_when_covered():
    # Only tech/own words compared (1 of 2), field words all covered: raised.
    text = fp.NURSE_POSTING + " Experience with Salesforce."
    s = score(
        posting("Registered Nurse", text),
        criteria(["Registered Nurse"]),
        fp.NURSE_TEXT,
    )
    assert s.parts["skills"].earned > 0.5 * s.parts["skills"].weight


def test_unknown_fields_fall_back_to_the_users_own_words():
    asked = asked_skills(
        "Beekeeper", "Hive inspections and queen rearing.", ["queen rearing"]
    )
    assert asked == ["queen rearing"]
    assert asked_skills("Beekeeper", "Hive inspections.") == []


def test_tech_postings_still_use_the_tech_words():
    asked = asked_skills(
        "IT Support Specialist", "Support Active Directory and ServiceNow tickets."
    )
    assert {"active directory", "servicenow"} <= set(asked)


# --------------------------------------------------------------------------- #
# Titles you'd be good at
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("who", "first", "expect"),
    [
        ("nurse", "Registered Nurse", {"Charge Nurse", "ICU Nurse"}),
        ("welder", "MIG Welder", {"Welder", "Fabricator"}),
        ("helpdesk", "Help Desk Technician", {"Computer Support Specialist"}),
        ("teacher", "Elementary School Teacher", {"Paraprofessional"}),
    ],
)
def test_suggestions_for_four_resumes(who, first, expect):
    about = fp.about(who)
    got = bot_titles.suggest(about)
    names = [s.title for s in got]
    assert names[0] == first
    assert got[0].why == f"You were {'an' if first[0] in 'AEIOU' else 'a'} {first}"
    assert expect <= set(names), names
    assert 5 <= len(got) <= bot_titles.LIMIT
    keys = [lookup.normalize(n) for n in names]
    assert len(keys) == len(set(keys))  # no repeats
    zone = bot_titles.user_zone(about)
    for s in got:
        occ = lookup.occupation(s.occupation) if s.occupation else None
        if occ and occ.zone and s.why.startswith("Close to"):
            assert abs(occ.zone - zone) <= 1, s
        assert s.why


def test_suggestions_never_offer_another_job_listed_under_related_work():
    # "Critical Care Nurse Practitioner" is listed under critical care nurses
    # but is another job (more schooling): never offered as theirs.
    names = {s.title for s in bot_titles.suggest(fp.about("nurse"), limit=40)}
    assert "Critical Care Nurse Practitioner" not in names
    assert "Cardiovascular Surgery Acute Care Nurse Practitioner" not in names
    # A step up is offered only after the rest.
    top = {s.title for s in bot_titles.suggest(fp.about("nurse"))}
    assert not any("Practitioner" in n for n in top)


def test_no_resume_no_suggestions():
    assert bot_titles.suggest(about_me.AboutMe()) == []


LICENSED_CASES = [
    # (past title, résumé, occupation prefixes never offered)
    ("Registered Nurse", fp.NURSE_TEXT, ("29-1171", "29-1141.02", "29-1141.04")),
    (
        "Medical Assistant",
        "Medical assistant: vital signs, injections, EKG, scheduling.",
        ("29-2061", "29-1141"),
    ),
    (
        "Certified Nursing Assistant",
        "CNA: vital signs, activities of daily living, Hoyer lift.",
        ("29-1141", "29-2043", "29-2061"),
    ),
    (
        "Licensed Practical Nurse",
        "LPN license. Medication administration, wound care, charting.",
        ("29-1141", "29-2043"),
    ),
    ("EMT", "EMT-Basic: CPR, BLS, patient care, transport.", ("29-2043",)),
    (
        "Dental Assistant",
        "Dental assistant: x-rays, sterilization, chairside assisting.",
        ("29-1292",),
    ),
    (
        "Pharmacy Technician",
        "Pharmacy technician: prescription processing, compounding.",
        ("29-2056",),
    ),
    (
        "Teacher Aide",
        "Teacher aide: small group instruction, behavior management.",
        ("25-2", "25-3021"),
    ),
    (
        "Forklift Operator",
        "Forklift operator: pallet jack, reach truck, shipping and receiving.",
        ("53-7021", "53-7041", "53-3032"),
    ),
]


def _one_job(title: str, text: str) -> about_me.AboutMe:
    return about_me.build(
        resume=fp.FakeResume(text),
        history={"work": [fp.job(title, "Example Co", (2020, 1), current=True)]},
        profile=None,
        today=fp.TODAY,
    )


@pytest.mark.parametrize(("title", "text", "never"), LICENSED_CASES)
def test_no_licensed_work_the_resume_doesnt_show(title, text, never):
    got = bot_titles.suggest(_one_job(title, text), limit=40)
    assert got and got[0].title == title
    for s in got[1:]:
        named = lookup.occupations(s.title)[:1]
        for code in (s.occupation or "", *named):
            assert not code.startswith(never), (s, code)


def test_licensed_work_is_offered_when_the_resume_shows_the_licence():
    cna = _one_job("Certified Nursing Assistant", "CNA. Vital signs.")
    with_lpn = _one_job("Certified Nursing Assistant", "CNA, now holds an LPN license.")
    own: set[str] = set()
    assert bot_titles.needs_licence("29-2061.00", cna, own)
    assert not bot_titles.needs_licence("29-2061.00", with_lpn, own)
    forklift = _one_job("Forklift Operator", "Forklift. NCCCO crane certification.")
    assert not bot_titles.needs_licence("53-7021.00", forklift, own)
    # Own past work counts, and so does its group (an RN's critical care
    # nurses), but not advanced practice listed on its own.
    assert not bot_titles.needs_licence("29-1141.03", cna, {"29-1141.00"})
    assert bot_titles.needs_licence("29-1141.02", cna, {"29-1141.00"})
    assert not bot_titles.needs_licence("43-4051.00", cna, own)  # no licence


# --------------------------------------------------------------------------- #
# The bot-setup API and credits
# --------------------------------------------------------------------------- #
async def _nurse(db_session, user_id):
    resume = Resume(
        id=uuid.uuid4(),
        user_id=user_id,
        filename="dana.pdf",
        mime_type="application/pdf",
        file_size_bytes=10,
        extracted_text=fp.NURSE_TEXT,
        is_active=True,
        is_master=True,
        parsed_history={"work": fp.NURSE_WORK},
    )
    db_session.add_all(
        [
            resume,
            ApplicationProfile(
                user_id=user_id, city="Maplecrest", state="OR", country="Canada"
            ),
        ]
    )
    await db_session.commit()
    return resume


@pytest.mark.asyncio
async def test_title_suggestions_api(client, db_session, test_user):
    resume = await _nurse(db_session, test_user.id)
    r = await client.get("/v1/bots/title-suggestions")
    assert r.status_code == 200
    body = r.json()
    assert body["titles"][0] == {
        "title": "Registered Nurse",
        "why": "You were a Registered Nurse",
        "occupation": "29-1141.00",
    }
    assert body["place"] == {
        "text": "Maplecrest, OR",
        "city": "Maplecrest",
        "region": "OR",
        "country": "CA",
    }
    assert body["currency"] == "CAD"
    assert body["resume"] == {
        "id": str(resume.id),
        "filename": "dana.pdf",
        "master": True,
    }
    assert body["years"] == pytest.approx(10.8, abs=0.2)


@pytest.mark.asyncio
async def test_title_suggestions_are_owner_only(client, db_session, test_user):
    other = await _other_user(db_session)
    theirs = ResumeTrack(id=uuid.uuid4(), user_id=other.id, name="Theirs")
    db_session.add(theirs)
    await db_session.commit()
    r = await client.get(
        "/v1/bots/title-suggestions", params={"resume_type_id": str(theirs.id)}
    )
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_title_suggestions_need_sign_in(anon_client):
    r = await anon_client.get("/v1/bots/title-suggestions")
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_title_suggestions_with_no_resume(client):
    body = (await client.get("/v1/bots/title-suggestions")).json()
    assert body["titles"] == [] and body["resume"] is None
    assert body["place"]["country"] is None


@pytest.mark.asyncio
async def test_credits_are_public(anon_client):
    r = await anon_client.get("/v1/about/credits")
    assert r.status_code == 200
    [onet] = r.json()
    assert onet["license"] == "CC BY 4.0"
    assert "O*NET® 31.0 Database" in onet["text"]
    assert "has not approved, endorsed, or tested these modifications" in onet["text"]
