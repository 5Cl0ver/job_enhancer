"""The parsers on their own: levels, pay, place, years, posted."""

from datetime import date, timedelta

import pytest

from app.services.scout_rules.levels import read_level, too_senior
from app.services.scout_rules.pay import parse_pay, under_minimum
from app.services.scout_rules.place import read_place, search_place
from app.services.scout_rules.posted import days_ago
from app.services.scout_rules.years import read_years


@pytest.mark.parametrize(
    "title,tier",
    [
        ("Senior Software Engineer", "senior"),
        ("Sr. Accountant", "senior"),
        ("Staff Software Engineer", "senior"),
        ("Staff Nurse", None),
        ("Staff Accountant", None),
        ("Help Desk Technician II", "mid"),
        ("Help Desk Technician I", "entry"),
        ("Technician III - Night Shift", "senior"),
        ("Teacher K-5", None),
        ("Class 2 Driver", None),
        ("Assistant Store Manager", "mid"),
        ("Account Manager", "mid"),
        ("Project Manager", "mid"),
        ("IT Manager", "manager"),
        ("Head of Sales", "manager"),
        ("Head Chef", "supervisor"),
        ("Team Lead, Support", "supervisor"),
        ("Charge Nurse (RN)", "supervisor"),
        ("Lead Carpenter", None),
        ("Lead Software Engineer", "senior"),
        ("Tech Lead", "senior"),
        ("Lead Generation Specialist", None),
        ("Funeral Director", None),
        ("Data Entry Clerk", "entry"),
        ("Registered Nurse Band 5", "entry"),
        ("Registered Nurse Band 7", "senior"),
        ("Level 3 Early Years Practitioner", None),
        ("L3 Support Engineer", "senior"),
        ("IT Specialist GS-12", "senior"),
        ("Bauleiter (m/w/d)", "manager"),
        ("Alltagsbegleiter (m/w/d)", None),
        ("Projektleiter IT", "mid"),
        ("Werkstudent IT", "entry"),
        ("Chef de projet junior", "mid"),
        ("Responsable de magasin", "supervisor"),
        ("Stagiaire marketing", "entry"),
        ("Jefe de equipo", "supervisor"),
        ("Becario de contabilidad", "entry"),
        ("Gerente de tienda", "manager"),
    ],
)
def test_title_tiers(title, tier):
    assert read_level(title).tier == tier


def test_lead_follows_the_resume_types_levels():
    assert too_senior("Lead Engineer", ["entry", "mid"]) is not None
    assert too_senior("Lead Engineer", ["entry", "mid", "senior"]) is None
    assert too_senior("Lead Engineer", ["entry", "mid"], fine=("lead",)) is None
    # A bare "Lead" is a front-line role: never too senior on its own.
    assert too_senior("Lead Cashier", ["entry"]) is None


def test_resume_type_words():
    read = too_senior(
        "Meister Elektrotechnik", ["entry", "mid"], too_senior_words=("Meister",)
    )
    assert read is not None and read.by_type
    assert too_senior("Junior Developer", ["entry"]) is None
    # A supervisor is fine for a Senior type, too senior for Entry–Mid.
    assert too_senior("Shift Supervisor", ["senior"]) is None
    assert too_senior("Shift Supervisor", ["entry", "mid"]) is not None


def test_source_level_only_when_the_title_says_nothing():
    assert read_level("Analyst", source_level="Director").tier == "manager"
    assert read_level("Junior Analyst", source_level="Director").tier == "entry"
    assert read_level("Analyst", source_level="Mid-Senior level").tier is None


@pytest.mark.parametrize(
    "text,default,low,high,currency,period",
    [
        ("$25–35/hr", "USD", 25, 35, "USD", "hour"),
        ("$45K - $55K", "USD", 45000, 55000, "USD", "year"),
        ("45-55k €", "EUR", 45000, 55000, "EUR", "year"),
        ("45.000 – 55.000 € brutto/Jahr", "EUR", 45000, 55000, "EUR", "year"),
        ("£30k-£35k pa", "GBP", 30000, 35000, "GBP", "year"),
        ("₹6,00,000 per annum", "INR", 600000, 600000, "INR", "year"),
        ("12 LPA", "INR", 1200000, 1200000, "INR", "year"),
        ("8-10 LPA", None, 800000, 1000000, "INR", "year"),
        ("28 000 € par an", "EUR", 28000, 28000, "EUR", "year"),
        ("desde 1.500 € al mes", "EUR", 1500, None, "EUR", "month"),
        ("From $40,000 a year", "USD", 40000, None, "USD", "year"),
        ("Up to $50,000 per year", "USD", None, 50000, "USD", "year"),
        ("€22,50 / Stunde", "EUR", 22.5, 22.5, "EUR", "hour"),
        ("CA$70,000 - 80,000", "USD", 70000, 80000, "CAD", "year"),
        ("$70,000", "CAD", 70000, 70000, "CAD", "year"),
        ("$70,000", "EUR", 70000, 70000, "USD", "year"),
        ("Pay: 52,000", "USD", 52000, 52000, "USD", "year"),
        ("CHF 95'000 p.a.", "CHF", 95000, 95000, "CHF", "year"),
        ("$650 per week", "USD", 650, 650, "USD", "week"),
        ("$180 a day", "USD", 180, 180, "USD", "day"),
        ("Salary $60,000 plus bonus", "USD", 60000, 60000, "USD", "year"),
        ("We offer tuition reimbursement and pay $22/hr", "USD", 22, 22, "USD", "hour"),
    ],
)
def test_pay_reads(text, default, low, high, currency, period):
    pay = parse_pay(text, default)
    assert pay is not None
    assert (pay.low, pay.high, pay.currency, pay.period) == (
        low,
        high,
        currency,
        period,
    )


@pytest.mark.parametrize(
    "text",
    [
        "$5,000 sign-on bonus",
        "40 hours per week",
        "3+ years of experience",
        "Competitive pay",
        "We serve 2,000 customers",
        "Our $2M budget",
        "Annual revenue over $200,000,000",
        "",
        None,
        "Founded in 1998",
    ],
)
def test_not_pay(text):
    assert parse_pay(text, "USD") is None


def test_pay_with_no_period_and_no_clear_size_is_unclear():
    pay = parse_pay("$3,500", "USD")
    assert pay is not None and pay.period is None
    assert under_minimum(pay, 60000, "USD") is None


def test_under_minimum_same_currency_only():
    pay = parse_pay("£20,000 a year", "GBP")
    assert under_minimum(pay, 30000, "GBP") is True
    assert under_minimum(pay, 30000, "USD") is None
    assert under_minimum(pay, 15000, "GBP") is False
    assert under_minimum(None, 30000, "GBP") is None
    assert under_minimum(pay, None, "GBP") is None


def test_minimum_can_be_hourly():
    pay = parse_pay("$40,000 a year", "USD")
    assert under_minimum(pay, 25, "USD", period="hour") is True


@pytest.mark.parametrize(
    "text,mode,country,state",
    [
        ("Remote (US)", "remote", "US", None),
        ("Remote in Austin, TX 78701", "remote", "US", "TX"),
        ("Hybrid work in Denver, CO 80202", "hybrid", "US", "CO"),
        ("Austin, TX (On-site)", "onsite", "US", "TX"),
        ("Berlin, Deutschland", "unknown", "DE", None),
        ("Berlin, DE", "unknown", "DE", None),
        ("London, ON", "unknown", "CA", "ON"),
        ("Perth, WA", "unknown", "AU", "WA"),
        ("Perth WA 6000", "unknown", "AU", "WA"),
        ("Vancouver, WA", "unknown", "US", "WA"),
        ("Paris, TX", "unknown", "US", "TX"),
        ("Bengaluru, Karnataka, India", "unknown", "IN", "KA"),
        ("Madrid, España", "unknown", "ES", "MD"),
        ("Télétravail, France", "remote", "FR", None),
        ("100% Homeoffice, Deutschland", "remote", "DE", None),
        ("Remoto - España", "remote", "ES", None),
    ],
)
def test_place_reads(text, mode, country, state):
    read = read_place(text, "US")
    assert read.mode == mode
    assert read.country == country
    assert read.state == state


def test_place_regions_and_several_places():
    assert read_place("Remote, EMEA").regions == ("emea",)
    assert read_place("Anywhere").worldwide
    both = read_place("Toronto, ON or New York, NY")
    assert {s.country for s in both.spots} == {"CA", "US"}
    assert not read_place("3 Locations").named
    assert not read_place("").named


def test_search_place_takes_the_given_country():
    assert search_place("Springfield", "US").country == "US"
    assert search_place("Austin, TX").state == "TX"
    assert search_place(None).country is None


@pytest.mark.parametrize(
    "text,years",
    [
        (
            "Requirements:\n- 5+ years of experience in IT support\n- 7+ years preferred",
            5,
        ),
        ("At least two years of relevant experience.", 2),
        ("3-5 years' experience in retail", 3),
        ("Minimum of 3 years in a similar role", 3),
        ("mindestens 3 Jahre Berufserfahrung", 3),
        ("5 ans d'expérience minimum", 5),
        ("Une expérience de 2 ans", 2),
        ("3 años de experiencia", 3),
        ("Experiencia mínima de 4 años", 4),
        ("5 years of Python", None),
        ("Must be 18 years or older", None),
        ("For over 50 years of experience serving customers, we grew.", None),
        ("2-year contract", None),
        ("", None),
    ],
)
def test_years_asked(text, years):
    assert read_years(text).years == years


def test_years_prefers_the_requirements_section():
    text = (
        "About us: our leads have 10+ years of experience.\n"
        "Requirements\n- 2+ years of experience\n"
        "Benefits\n- mentoring"
    )
    read = read_years(text)
    assert (read.years, read.confidence) == (2, "high")


def test_years_preferred_only_counts_when_nothing_else():
    assert read_years("7+ years of experience preferred").years == 7
    assert read_years("3+ years of experience. 7+ years preferred.").years == 3


@pytest.mark.parametrize(
    "posted,days",
    [
        (3, 3),
        ("Just posted", 0),
        ("Today", 0),
        ("Posted 5 hours ago", 0),
        ("2 days ago", 2),
        ("30+ days ago", 30),
        ("1 week ago", 7),
        ("vor 3 Tagen", 3),
        ("il y a 4 jours", 4),
        ("hace 6 días", 6),
        ("yesterday", 1),
        ("sometime", None),
        (None, None),
    ],
)
def test_days_ago(posted, days):
    assert days_ago(posted) == days


def test_days_ago_dates():
    today = date(2026, 11, 30)
    assert days_ago(today - timedelta(days=4), today) == 4
    assert days_ago("2026-11-28", today) == 2
