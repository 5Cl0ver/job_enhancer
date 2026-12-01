"""Invented searches for the rule test banks: one per field and country.
Shaped like a Scout run's criteria snapshot (``scout_runs._criteria``)."""

from app.services.scout_rules import Criteria


def _scout(location, track, **extra):
    return {
        "location": location,
        "radius_miles": extra.pop("radius_miles", 25),
        "remote": extra.pop("remote", "any"),
        "min_pay": extra.pop("min_pay", None),
        "posted_within_days": 7,
        "track": track,
        **extra,
    }


SCOUT = {
    "it_us": _scout(
        "Austin, TX",
        {
            "name": "IT Support",
            "titles": ["IT Support Specialist", "Help Desk Technician"],
            "related": ["Desktop Support Technician"],
            "skills": ["Active Directory", "Windows", "Office 365", "ticketing", "VPN"],
            "levels": ["entry", "mid"],
            "years": 3,
            "skip": {"exclude": ["Clearance", "Unpaid"]},
        },
        min_pay=50000,
    ),
    "nurse_uk": _scout(
        "Manchester, England",
        {
            "name": "Nursing",
            "titles": ["Staff Nurse", "Registered Nurse"],
            "skills": ["patient care", "medication", "NMC"],
            "levels": ["entry", "mid"],
            "years": 2,
        },
        min_pay=28000,
        radius_miles=20,
    ),
    "trades_de": _scout(
        "Berlin",
        {
            "name": "Elektro",
            "titles": ["Elektriker", "Elektroniker"],
            "skills": ["Installation", "Wartung"],
            "levels": ["entry", "mid"],
            "years": 4,
            "level_words": {"too_senior": ["Meister"], "fine": []},
        },
        min_pay=36000,
        radius_miles=30,
    ),
    "retail_fr": _scout(
        "Lyon, France",
        {
            "name": "Vente",
            "titles": ["Vendeur", "Conseiller de vente"],
            "skills": ["vente", "caisse"],
            "levels": ["entry"],
            "years": 1,
        },
        min_pay=21000,
        radius_miles=15,
    ),
    "finance_es": _scout(
        "Madrid, España",
        {
            "name": "Contabilidad",
            "titles": ["Contable", "Accountant"],
            "skills": ["SAP", "Excel", "conciliaciones"],
            "levels": ["entry", "mid", "senior"],
            "years": 8,
        },
        min_pay=30000,
    ),
    "teach_ca": _scout(
        "Toronto, ON",
        {
            "name": "Teaching",
            "titles": ["Teacher", "Elementary Teacher"],
            "skills": ["lesson planning", "classroom management"],
            "levels": ["mid", "senior"],
            "years": 6,
            "level_words": {"too_senior": [], "fine": ["Lead"]},
        },
        min_pay=55000,
        remote="no_remote",
    ),
    "it_in": _scout(
        "Bengaluru, India",
        {
            "name": "Support",
            "titles": ["Technical Support Engineer", "Support Engineer"],
            "skills": ["Linux", "networking", "ITIL"],
            "levels": ["entry", "mid"],
            "years": 2,
        },
        min_pay=500000,
    ),
    "nurse_au": _scout(
        "Sydney, NSW",
        {
            "name": "Nursing",
            "titles": ["Registered Nurse"],
            "skills": ["AHPRA", "patient care"],
            "levels": ["entry", "mid", "senior"],
            "years": 10,
        },
        min_pay=75000,
        radius_miles=50,
    ),
    "dev_remote_us": _scout(
        "United States",
        {
            "name": "Developer",
            "titles": ["Software Engineer", "Web Developer"],
            "skills": ["Python", "React", "SQL"],
            "levels": ["entry", "mid"],
            "years": 2,
        },
        min_pay=90000,
        remote="remote_only",
        radius_miles=None,
    ),
    "open": _scout(
        None,
        {"name": "Anything", "titles": [], "levels": ["entry", "mid"]},
        radius_miles=None,
    ),
}

SKIPPED = ("spamjobs.example.com",)


def criteria(key: str) -> Criteria:
    return Criteria.from_scout(SCOUT[key], skipped_sites=SKIPPED)
