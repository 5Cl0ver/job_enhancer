"""Title ideas from a résumé (spec 070 C): an IT / data-center résumé gets IT
titles, never GIS or mapping ones; a GIS résumé still gets GIS ones.

The tester's IT résumé got "GIS Analyst", "Cartographer" and "Photogrammetric
Technician": O*NET files "Data Center Technician" under "Computer
Occupations, All Other", whose group also holds GIS, web and blockchain work,
and the group member picked was the one sharing a generic word (ServiceNow,
SQL) with the résumé. Invented people only."""

from datetime import date

import pytest

from app.services import about_me
from app.services.bots import titles as bot_titles
from app.services.field_data import lookup
from tests.field_people import FakeResume, job

TODAY = date(2026, 12, 1)

IT_TEXT = (
    "Riley Example. Data Center Technician at Example Cloud Co, Mar 2023 – "
    "Present: rack and stack servers, structured cabling, hardware swaps for "
    "colocation clients, ServiceNow tickets, TCP/IP troubleshooting, AWS "
    "Certified Cloud Practitioner, Python and SQL reporting dashboards. "
    "IT Support Specialist at Sample Health Partners, 2021 – 2023: Windows 11, "
    "Active Directory, Microsoft 365, printers and VPN. Help Desk Technician "
    "at Placeholder Books, 2019 – 2021: password resets, imaging laptops."
)
IT_WORK = [
    job("Data Center Technician", "Example Cloud Co", (2023, 3), current=True),
    job("IT Support Specialist", "Sample Health Partners", (2021, 1), (2023, 2)),
    job("Help Desk Technician", "Placeholder Books", (2019, 6), (2020, 12)),
]

# The tester's shape: data-center work, ServiceNow, AWS, Python and SQL, and
# no Active Directory (which once happened to tip it to security work).
DC_TEXT = (
    "Casey Example. Data Center Technician at Example Cloud Co, 2022 – "
    "Present: rack and stack servers, structured cabling, hardware swaps for "
    "colocation clients, ServiceNow tickets, TCP/IP troubleshooting, AWS "
    "Certified Cloud Practitioner (EC2, S3), Python and SQL reporting. "
    "Data Center Operations Technician at Sample Hosting, 2020 – 2022: "
    "remote hands, inventory, badge access logs."
)
DC_WORK = [
    job("Data Center Technician", "Example Cloud Co", (2022, 4), current=True),
    job("Data Center Operations Technician", "Sample Hosting", (2020, 1), (2022, 3)),
]

GIS_TEXT = (
    "Morgan Example. GIS Analyst at Example County Planning, 2021 – Present: "
    "ArcGIS Pro, QGIS, spatial analysis, geodatabases, parcel mapping and "
    "Python scripts with ArcPy. GIS Technician at Sample Survey Group, 2018 – "
    "2021: digitizing, GPS field data collection, cartography."
)
GIS_WORK = [
    job("GIS Analyst", "Example County Planning", (2021, 2), current=True),
    job("GIS Technician", "Sample Survey Group", (2018, 5), (2021, 1)),
]

MAPPING = (
    "gis",
    "geograph",
    "geospatial",
    "cartograph",
    "photogramm",
    "survey",
    "mapping",
)


def _about(text, work, skills=()):
    return about_me.build(
        resume=FakeResume(text),
        history={"work": work, "skills": list(skills), "certifications": []},
        profile=None,
        today=TODAY,
    )


def _mapping(title: str) -> bool:
    low = title.lower()
    return any(w in low for w in MAPPING)


def test_data_center_titles_are_it_work_not_the_catch_all_group():
    # O*NET's only answer is the catch-all; the job family decides.
    assert lookup.match("Data Center Technician").codes[0].startswith("15-123")
    assert (
        lookup.match("Data Center Operations Technician").codes[0].startswith("15-123")
    )
    # A title only the catch-all names keeps to it: its group (GIS, web,
    # blockchain…) is other work, not another name for it.
    assert lookup.candidates("Information Systems Technician") == ("15-1299.00",)
    # A real group still brings its members (the school teaching assistant).
    assert len(lookup.candidates("Teaching Assistant")) > 1


@pytest.mark.parametrize(
    ("text", "work", "skills"),
    [
        (IT_TEXT, IT_WORK, ()),
        (DC_TEXT, DC_WORK, ()),
        # Words that are no sign of mapping work, listed as skills.
        (DC_TEXT, DC_WORK, ("ServiceNow", "SQL", "Python", "Kubernetes", "React")),
    ],
)
def test_an_it_resume_gets_it_titles_and_no_mapping(text, work, skills):
    about = _about(text, work, skills)
    ideas = bot_titles.suggest(about)
    titles = [s.title for s in ideas]
    top = titles[:5]
    assert not [t for t in top if _mapping(t)], top
    assert not [t for t in titles if _mapping(t)], titles
    # IT work at the top: the user's own titles, then other names for them.
    it_words = (
        "support",
        "help desk",
        "network",
        "it ",
        "computer",
        "system",
        "data center",
        "tech",
    )
    assert all(any(w in f"{t.lower()} " for w in it_words) for t in top), top
    # Every idea is computer work.
    assert all((s.occupation or "15-").startswith("15-") for s in ideas), ideas


def test_a_gis_resume_still_gets_gis_titles():
    about = _about(GIS_TEXT, GIS_WORK)
    titles = [s.title for s in bot_titles.suggest(about)]
    assert titles[0] == "GIS Analyst"
    assert sum(_mapping(t) for t in titles[:5]) >= 4, titles


def test_generic_words_say_little_and_rare_ones_a_lot():
    assert lookup.generic("customer service")
    assert not lookup.generic("qgis")
    assert lookup.skill_weight("customer service") < lookup.skill_weight("qgis")
    # "n of your skills fit" never counts a word every field names.
    assert bot_titles.skill_overlap("43-4051.00", {"customer service"}) == 0
