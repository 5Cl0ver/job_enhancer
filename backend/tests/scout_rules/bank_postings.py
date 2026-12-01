"""Opened-posting test bank: invented postings (any company or person named
is made up) with the decision and flags they must get.

Each entry: (search profile, posting facts, "keep" or drop reason, flag
kinds expected on a keep, the years asked).
"""

KEEP = "keep"

IT_GOOD = """IT Support Specialist
Example Freight Co. is hiring in Austin, TX.

What you'll do
- Support Windows 11 laptops and Office 365 for 300 staff
- Manage accounts in Active Directory and work the ticketing queue

Requirements
- 2+ years of experience in IT support
- Comfortable with VPN and printers
- 5+ years of experience preferred

Benefits
- $1,500 sign-on bonus
- Tuition reimbursement up to $5,250 per year
- Pay: $27 - $32 per hour
"""

IT_TOO_MANY_YEARS = """Help Desk Technician
Location: Austin, TX (On-site)

Qualifications
- Minimum of 6 years of professional experience supporting end users
- Active Directory, Windows

We have been in business for over 40 years.
"""

IT_LOW_PAY = """Help Desk Technician
Location: Austin, TX
Compensation: $36,000 - $41,000 per year
- At least one year of help desk experience
"""

IT_REMOTE_TEXT = """IT Support Specialist
Workplace type: Remote
Requirements: 3 years of experience; Active Directory; Windows.
"""

IT_NOT_REMOTE_PROSE = """IT Support Specialist
Location: Austin, TX
This is not a remote role. You will work on site with our team.
"""

IT_TOOL_YEARS = """Desktop Support Technician
Requirements
- 5 years of PowerShell
- Must be 18 years or older
- A 2-year contract with option to extend
"""

NURSE_UK = """Staff Nurse - Surgical Ward
Salary: £28,407 - £34,581 per annum (Band 5)
About you
- NMC registration
- Experience of patient care and medication rounds
- Minimum 1 year post-qualification experience
"""

NURSE_UK_SENIOR_YEARS = """Staff Nurse
Salary £29,000 a year plus £3,000 relocation package
Requirements: at least 4 years of nursing experience.
"""

TRADES_DE = """Elektriker (m/w/d)
Ihr Profil
- Abgeschlossene Ausbildung als Elektriker
- Mindestens 3 Jahre Berufserfahrung
Wir bieten
- 3.400 € brutto im Monat
- 500 € Umzugsprämie
"""

TRADES_DE_LOW = """Elektriker (m/w/d)
Vergütung: 13 € pro Stunde
Dein Profil: erste Berufserfahrung
"""

RETAIL_FR = """Vendeur H/F
Votre profil
- Une première expérience de 1 an dans la vente
Rémunération : 1 900 € brut par mois
"""

RETAIL_FR_YEARS = """Vendeur H/F
Profil recherché
- 3 ans d'expérience en vente exigés
Salaire : 23 000 € par an
"""

FINANCE_ES = """Contable
Requisitos
- Experiencia mínima de 5 años en contabilidad
- SAP y Excel avanzado
Salario: 32.000 € - 38.000 € brutos anuales
"""

FINANCE_ES_LOW = """Contable
Requisitos: 2 años de experiencia.
Salario: 1.600 € al mes
"""

TEACH_CA = """Elementary Teacher
Location: Toronto, ON
Salary range: $58,000 - $98,000 per year
Requirements
- Ontario teaching certificate
- 4+ years of classroom experience
- Lesson planning and classroom management
"""

TEACH_CA_REMOTE = """Online Teacher
Location: Remote
- Lesson planning
"""

IT_IN = """Technical Support Engineer
Bengaluru, Karnataka
Requirements
- 1-3 years of experience in Linux and networking support
- ITIL basics
CTC: 6 - 9 LPA
"""

IT_IN_LOW = """Support Engineer
Salary: ₹22,000 per month
- 0-1 years of experience
"""

NURSE_AU = """Registered Nurse - Emergency
Location: Sydney NSW
$42.50 - $49.80 per hour + super
AHPRA registration required
Minimum 2 years post-graduate experience
"""

DEV = """Software Engineer
Remote (US)
We're looking for 3-5 years of experience with Python, React and SQL.
Base salary: $115,000 - $140,000
Our company has raised $40M in funding.
"""

DEV_ONSITE = """Software Engineer
Location: New York, NY
Workplace type: On-site
Python, React, SQL
"""

DEV_NO_PAY = """Software Engineer
Remote
Python and SQL. Annual revenue over $200,000,000.
"""

POSTINGS = [
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Austin, TX", "text": IT_GOOD},
        KEEP,
        [],
        2,
    ),
    (
        "it_us",
        {
            "title": "Help Desk Technician",
            "place": "Austin, TX",
            "text": IT_TOO_MANY_YEARS,
        },
        KEEP,
        ["years"],
        6,
    ),
    (
        "it_us",
        {"title": "Help Desk Technician", "place": "Austin, TX", "text": IT_LOW_PAY},
        "pay_too_low",
        [],
        1,
    ),
    (
        "it_us",
        {
            "title": "Help Desk Technician",
            "place": "Austin, TX",
            "pay": "$55,000 a year",
            "text": IT_LOW_PAY,
        },
        KEEP,
        [],
        1,
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "", "text": IT_REMOTE_TEXT},
        KEEP,
        [],
        3,
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "text": IT_NOT_REMOTE_PROSE,
        },
        KEEP,
        [],
        None,
    ),
    (
        "it_us",
        {
            "title": "Desktop Support Technician",
            "place": "Austin, TX",
            "text": IT_TOOL_YEARS,
        },
        KEEP,
        [],
        None,
    ),
    (
        "it_us",
        {
            "title": "Senior Help Desk Technician",
            "place": "Austin, TX",
            "text": IT_GOOD,
        },
        "too_senior",
        [],
        2,
    ),
    (
        "nurse_uk",
        {
            "title": "Staff Nurse - Surgical Ward",
            "place": "Manchester",
            "text": NURSE_UK,
        },
        KEEP,
        [],
        1,
    ),
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester", "text": NURSE_UK_SENIOR_YEARS},
        KEEP,
        ["years"],
        4,
    ),
    (
        "trades_de",
        {"title": "Elektriker (m/w/d)", "place": "Berlin", "text": TRADES_DE},
        KEEP,
        [],
        3,
    ),
    (
        "trades_de",
        {"title": "Elektriker (m/w/d)", "place": "Berlin", "text": TRADES_DE_LOW},
        "pay_too_low",
        [],
        None,
    ),
    (
        "retail_fr",
        {"title": "Vendeur H/F", "place": "Lyon", "text": RETAIL_FR},
        KEEP,
        [],
        1,
    ),
    (
        "retail_fr",
        {"title": "Vendeur H/F", "place": "Lyon", "text": RETAIL_FR_YEARS},
        KEEP,
        ["years"],
        3,
    ),
    (
        "finance_es",
        {"title": "Contable", "place": "Madrid", "text": FINANCE_ES},
        KEEP,
        [],
        5,
    ),
    (
        "finance_es",
        {"title": "Contable", "place": "Madrid", "text": FINANCE_ES_LOW},
        "pay_too_low",
        [],
        2,
    ),
    (
        "teach_ca",
        {"title": "Elementary Teacher", "place": "Toronto, ON", "text": TEACH_CA},
        KEEP,
        [],
        4,
    ),
    (
        "teach_ca",
        {"title": "Online Teacher", "place": "", "text": TEACH_CA_REMOTE},
        "remote",
        [],
        None,
    ),
    (
        "it_in",
        {"title": "Technical Support Engineer", "place": "Bengaluru", "text": IT_IN},
        KEEP,
        [],
        1,
    ),
    (
        "it_in",
        {"title": "Support Engineer", "place": "Bengaluru", "text": IT_IN_LOW},
        "pay_too_low",
        [],
        None,
    ),
    (
        "nurse_au",
        {
            "title": "Registered Nurse - Emergency",
            "place": "Sydney NSW",
            "text": NURSE_AU,
        },
        KEEP,
        [],
        2,
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote (US)", "text": DEV},
        KEEP,
        ["years"],
        3,
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "", "text": DEV_ONSITE},
        "not_remote",
        [],
        None,
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote", "text": DEV_NO_PAY},
        KEEP,
        [],
        None,
    ),
]
