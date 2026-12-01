"""Invented people for the field-data tests (spec 049 PR B): four résumés in
different fields, their read work history, and postings. No real people,
places or companies."""

from datetime import date

from app.services import about_me


def job(title, company, start, end=None, current=False):
    sy, sm = start
    ey, em = end if end else (None, None)
    return {
        "title": title,
        "company": company,
        "location": "",
        "start_month": sm,
        "start_year": sy,
        "end_month": em,
        "end_year": ey,
        "current": current,
        "description": "",
    }


NURSE_TEXT = (
    "Dana Example, RN. Registered Nurse at Maplecrest General Hospital, "
    "June 2019 – Present: medication administration, IV therapy, wound care "
    "and patient education on a telemetry unit; charting in Epic. "
    "Certified Nursing Assistant at Pinehaven Care Center, March 2016 – May "
    "2019: vital signs, activities of daily living, Hoyer lift transfers. "
    "Licenses: RN license, BLS, ACLS."
)
NURSE_WORK = [
    job("Registered Nurse", "Maplecrest General Hospital", (2019, 6), current=True),
    job("Certified Nursing Assistant", "Pinehaven Care Center", (2016, 3), (2019, 5)),
]

WELDER_TEXT = (
    "Sam Example. MIG Welder at Northfield Fabrication, 2018 – Present: MIG and "
    "TIG welding (GMAW, FCAW) of structural steel, blueprint reading, plasma "
    "cutting, grinding. Production Worker at Riverbend Parts, 2015 – 2018: "
    "assembly, quality inspection, forklift. AWS D1.1 certified."
)
WELDER_WORK = [
    job("MIG Welder", "Northfield Fabrication", (2018, None), current=True),
    job("Production Worker", "Riverbend Parts", (2015, None), (2018, None)),
]

HELPDESK_TEXT = (
    "Alex Example. Help Desk Technician at Brightline Services, Jan 2021 – "
    "Present: Windows 11, Active Directory, Microsoft 365, ServiceNow tickets, "
    "printers and VPN. Cashier at Corner Market, 2018 – 2020: cash handling, "
    "POS, customer service."
)
HELPDESK_WORK = [
    job("Help Desk Technician", "Brightline Services", (2021, 1), current=True),
    job("Cashier", "Corner Market", (2018, None), (2020, None)),
]

TEACHER_TEXT = (
    "Jordan Example. Elementary School Teacher at Oakridge Elementary, Aug "
    "2017 – Present: lesson planning, classroom management, differentiated "
    "instruction, IEP meetings, Google Classroom. Teaching Assistant at "
    "Oakridge Elementary, Aug 2014 – Jun 2017: small group instruction, "
    "behavior management."
)
TEACHER_WORK = [
    job("Elementary School Teacher", "Oakridge Elementary", (2017, 8), current=True),
    job("Teaching Assistant", "Oakridge Elementary", (2014, 8), (2017, 6)),
]

PEOPLE = {
    "nurse": (NURSE_TEXT, NURSE_WORK),
    "welder": (WELDER_TEXT, WELDER_WORK),
    "helpdesk": (HELPDESK_TEXT, HELPDESK_WORK),
    "teacher": (TEACHER_TEXT, TEACHER_WORK),
}
TODAY = date(2026, 12, 1)


class FakeResume:
    """A résumé row's fields ``about_me.build`` reads."""

    def __init__(self, text, master=True):
        self.id = None
        self.filename = "resume.pdf"
        self.is_master = master
        self.extracted_text = text


def about(who: str) -> about_me.AboutMe:
    text, work = PEOPLE[who]
    return about_me.build(
        resume=FakeResume(text),
        history={"work": work, "skills": [], "certifications": []},
        profile=None,
        today=TODAY,
    )


NURSE_POSTING = (
    "Join our med-surg team as a Registered Nurse. You will handle medication "
    "administration, IV therapy, wound care and patient education, chart in "
    "Epic and keep current BLS and ACLS. Great communication and teamwork."
)
WELDER_POSTING = (
    "We're hiring a Welder for our fabrication shop: MIG welding and TIG "
    "welding of structural steel, blueprint reading, plasma cutting and "
    "grinding. AWS D1.1 a plus. Must operate a forklift safely."
)
