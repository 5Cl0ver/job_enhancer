"""Results-row test bank (spec 046 SC-002): invented rows from several
boards, fields and countries, each with the decision it must get.

Each entry: (search profile, row facts, "keep" or the drop reason).
"""

KEEP = "keep"

ROWS = [
    # --- IT support, Austin TX, Entry–Mid, $50k minimum -------------------
    ("it_us", {"title": "IT Support Specialist", "place": "Austin, TX"}, KEEP),
    ("it_us", {"title": "Help Desk Technician II", "place": "Round Rock, TX"}, KEEP),
    ("it_us", {"title": "Help Desk Technician I", "place": "Austin, TX 78701"}, KEEP),
    (
        "it_us",
        {"title": "Desktop Support Tech III", "place": "Austin, TX"},
        "too_senior",
    ),
    (
        "it_us",
        {"title": "Senior IT Support Engineer", "place": "Austin, TX"},
        "too_senior",
    ),
    (
        "it_us",
        {"title": "Sr. Systems Administrator", "place": "Austin, TX"},
        "too_senior",
    ),
    ("it_us", {"title": "IT Manager", "place": "Austin, TX"}, "too_senior"),
    ("it_us", {"title": "Lead Help Desk Analyst", "place": "Austin, TX"}, KEEP),
    ("it_us", {"title": "Lead Systems Engineer", "place": "Austin, TX"}, "too_senior"),
    ("it_us", {"title": "Help Desk Team Lead", "place": "Austin, TX"}, "too_senior"),
    ("it_us", {"title": "Director of IT", "place": "Austin, TX"}, "too_senior"),
    ("it_us", {"title": "Junior IT Technician", "place": "Pflugerville, TX"}, KEEP),
    (
        "it_us",
        {"title": "IT Support (Account Manager team)", "place": "Austin, TX"},
        KEEP,
    ),
    ("it_us", {"title": "IT Support Specialist", "place": "Remote (US)"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Remote"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Remote, EMEA"}, "too_far"),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Remote - Canada"},
        "too_far",
    ),
    ("it_us", {"title": "IT Support Specialist", "place": "Remote (Americas)"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Anywhere"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": ""}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Multiple locations"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Seattle, WA"}, "too_far"),
    ("it_us", {"title": "IT Support Specialist", "place": "Shreveport, LA"}, KEEP),
    ("it_us", {"title": "IT Support Specialist", "place": "Toronto, ON"}, "too_far"),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "London, England, United Kingdom"},
        "too_far",
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Texas, United States"},
        KEEP,
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Hybrid work in Austin, TX"},
        KEEP,
    ),
    ("it_us", {"title": "IT Support Specialist", "place": "Springfield"}, KEEP),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Austin, TX", "pay": "$22/hr"},
        "pay_too_low",
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Austin, TX", "pay": "$25–35/hr"},
        KEEP,
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "$18 - $23 an hour",
        },
        "pay_too_low",
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "$45,000 - $52,000 a year",
        },
        KEEP,
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Austin, TX", "pay": "$38K - $44K"},
        "pay_too_low",
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "From $20 an hour",
        },
        KEEP,
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "Up to $21 an hour",
        },
        "pay_too_low",
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "€30,000 a year",
        },
        KEEP,
    ),
    (
        "it_us",
        {"title": "IT Support Specialist", "place": "Austin, TX", "pay": "Competitive"},
        KEEP,
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "$2,000 sign-on bonus",
        },
        KEEP,
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "$3,900 a month",
        },
        "pay_too_low",
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "pay": "$1,100 a week",
        },
        KEEP,
    ),
    (
        "it_us",
        {"title": "IT Support Specialist - Clearance Required", "place": "Austin, TX"},
        "excluded",
    ),
    ("it_us", {"title": "Unpaid IT Intern", "place": "Austin, TX"}, "excluded"),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "url": "https://jobs.spamjobs.example.com/view/123",
        },
        "skipped_site",
    ),
    (
        "it_us",
        {
            "title": "IT Support Specialist",
            "place": "Austin, TX",
            "url": "https://careers.example.org/jobs/9",
        },
        KEEP,
    ),
    (
        "it_us",
        {"title": "Support Specialist", "place": "Austin, TX", "level": "Director"},
        "too_senior",
    ),
    (
        "it_us",
        {
            "title": "Support Specialist",
            "place": "Austin, TX",
            "level": "Mid-Senior level",
        },
        KEEP,
    ),
    (
        "it_us",
        {"title": "Support Specialist", "place": "Austin, TX", "level": "Entry level"},
        KEEP,
    ),
    ("it_us", {"title": "Level 2 Support Technician", "place": "Austin, TX"}, KEEP),
    (
        "it_us",
        {"title": "Tier 3 Support Engineer", "place": "Austin, TX"},
        "too_senior",
    ),
    ("it_us", {"title": "L1 Service Desk Analyst", "place": "Austin, TX"}, KEEP),
    (
        "it_us",
        {"title": "IT Specialist (CUSTSPT) GS-12", "place": "Austin, TX"},
        "too_senior",
    ),
    ("it_us", {"title": "IT Specialist GS-7", "place": "Austin, TX"}, KEEP),
    ("it_us", {"title": "Lead Generation Representative", "place": "Austin, TX"}, KEEP),
    # --- Nursing, Manchester UK, Entry–Mid, £28k ----------------------------
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester, England, United Kingdom"},
        KEEP,
    ),
    ("nurse_uk", {"title": "Staff Nurse - Band 5", "place": "Salford, England"}, KEEP),
    ("nurse_uk", {"title": "Registered Nurse Band 6", "place": "Manchester"}, KEEP),
    (
        "nurse_uk",
        {"title": "Senior Staff Nurse Band 7", "place": "Manchester"},
        "too_senior",
    ),
    ("nurse_uk", {"title": "Charge Nurse", "place": "Manchester"}, "too_senior"),
    ("nurse_uk", {"title": "Ward Manager", "place": "Manchester"}, "too_senior"),
    ("nurse_uk", {"title": "Nursing Assistant", "place": "Manchester"}, KEEP),
    ("nurse_uk", {"title": "Staff Nurse", "place": "Dublin, Ireland"}, "too_far"),
    ("nurse_uk", {"title": "Staff Nurse", "place": "Leeds, England"}, KEEP),
    (
        "nurse_uk",
        {
            "title": "Staff Nurse",
            "place": "Manchester",
            "pay": "£28,407 - £34,581 a year",
        },
        KEEP,
    ),
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester", "pay": "£24,000 per annum"},
        "pay_too_low",
    ),
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester", "pay": "£12.50 per hour"},
        "pay_too_low",
    ),
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester", "pay": "£16 - £19 per hour"},
        KEEP,
    ),
    (
        "nurse_uk",
        {"title": "Staff Nurse", "place": "Manchester", "pay": "$40,000 a year"},
        KEEP,
    ),
    ("nurse_uk", {"title": "Staff Nurse", "place": "Remote (UK)"}, KEEP),
    ("nurse_uk", {"title": "Staff Nurse", "place": "Remote, US"}, "too_far"),
    # --- Trades, Berlin DE, Entry–Mid, €36k, "Meister" too senior ----------
    ("trades_de", {"title": "Elektriker (m/w/d)", "place": "Berlin"}, KEEP),
    (
        "trades_de",
        {
            "title": "Elektroniker für Betriebstechnik (m/w/d)",
            "place": "Berlin, Deutschland",
        },
        KEEP,
    ),
    ("trades_de", {"title": "Elektromeister (m/w/d)", "place": "Berlin"}, KEEP),
    (
        "trades_de",
        {"title": "Meister Elektrotechnik (m/w/d)", "place": "Berlin"},
        "too_senior",
    ),
    (
        "trades_de",
        {"title": "Bauleiter Elektro (m/w/d)", "place": "Berlin"},
        "too_senior",
    ),
    (
        "trades_de",
        {"title": "Teamleiter Elektroinstallation", "place": "Potsdam"},
        "too_senior",
    ),
    ("trades_de", {"title": "Vorarbeiter Elektro", "place": "Berlin"}, "too_senior"),
    ("trades_de", {"title": "Auszubildender Elektroniker", "place": "Berlin"}, KEEP),
    ("trades_de", {"title": "Junior Elektriker", "place": "Berlin"}, KEEP),
    ("trades_de", {"title": "Elektriker", "place": "Wien, Österreich"}, "too_far"),
    ("trades_de", {"title": "Elektriker", "place": "München, Bayern"}, KEEP),
    (
        "trades_de",
        {
            "title": "Elektriker",
            "place": "Berlin",
            "pay": "45.000 – 52.000 € brutto/Jahr",
        },
        KEEP,
    ),
    (
        "trades_de",
        {"title": "Elektriker", "place": "Berlin", "pay": "2.400 € brutto/Monat"},
        "pay_too_low",
    ),
    (
        "trades_de",
        {"title": "Elektriker", "place": "Berlin", "pay": "17,50 €/Std."},
        KEEP,
    ),
    (
        "trades_de",
        {"title": "Elektriker", "place": "Berlin", "pay": "14 € pro Stunde"},
        "pay_too_low",
    ),
    (
        "trades_de",
        {"title": "Elektriker", "place": "Berlin", "pay": "ab 3.000 € monatlich"},
        KEEP,
    ),
    # --- Retail, Lyon FR, Entry only, €21k ----------------------------------
    ("retail_fr", {"title": "Vendeur / Vendeuse", "place": "Lyon"}, KEEP),
    (
        "retail_fr",
        {"title": "Conseiller de vente H/F", "place": "Lyon, Auvergne-Rhône-Alpes"},
        KEEP,
    ),
    (
        "retail_fr",
        {"title": "Responsable de magasin H/F", "place": "Lyon"},
        "too_senior",
    ),
    ("retail_fr", {"title": "Directeur de magasin", "place": "Lyon"}, "too_senior"),
    ("retail_fr", {"title": "Vendeur confirmé", "place": "Lyon"}, "too_senior"),
    ("retail_fr", {"title": "Vendeur en alternance", "place": "Lyon"}, KEEP),
    ("retail_fr", {"title": "Vendeur", "place": "Genève, Suisse"}, "too_far"),
    (
        "retail_fr",
        {"title": "Vendeur", "place": "Lyon", "pay": "22 000 € par an"},
        KEEP,
    ),
    (
        "retail_fr",
        {"title": "Vendeur", "place": "Lyon", "pay": "1 500 € brut par mois"},
        "pay_too_low",
    ),
    (
        "retail_fr",
        {"title": "Vendeur", "place": "Lyon", "pay": "11,88 € de l'heure"},
        KEEP,
    ),
    ("retail_fr", {"title": "Vendeur", "place": "Lyon", "pay": "Télétravail"}, KEEP),
    # --- Finance, Madrid ES, Entry–Senior, €30k -----------------------------
    ("finance_es", {"title": "Contable Senior", "place": "Madrid"}, KEEP),
    (
        "finance_es",
        {"title": "Staff Accountant", "place": "Madrid, Comunidad de Madrid, España"},
        KEEP,
    ),
    ("finance_es", {"title": "Jefe de Contabilidad", "place": "Madrid"}, KEEP),
    ("finance_es", {"title": "Director Financiero", "place": "Madrid"}, "too_senior"),
    ("finance_es", {"title": "Contable", "place": "Barcelona, España"}, KEEP),
    ("finance_es", {"title": "Contable", "place": "Lisboa, Portugal"}, "too_far"),
    ("finance_es", {"title": "Contable", "place": "Remoto, España"}, KEEP),
    ("finance_es", {"title": "Contable", "place": "Remote - LATAM"}, "too_far"),
    (
        "finance_es",
        {"title": "Contable", "place": "Madrid", "pay": "24.000 € - 28.000 € al año"},
        "pay_too_low",
    ),
    (
        "finance_es",
        {"title": "Contable", "place": "Madrid", "pay": "35.000 € brutos anuales"},
        KEEP,
    ),
    (
        "finance_es",
        {"title": "Contable", "place": "Madrid", "pay": "desde 2.000 € al mes"},
        KEEP,
    ),
    # --- Teaching, Toronto CA, Mid–Senior, no remote, "Lead" is fine ------
    ("teach_ca", {"title": "Elementary Teacher", "place": "Toronto, ON"}, KEEP),
    ("teach_ca", {"title": "Lead Teacher", "place": "Toronto, ON"}, KEEP),
    ("teach_ca", {"title": "Teacher (Online)", "place": "Remote"}, "remote"),
    ("teach_ca", {"title": "Teacher", "place": "Hybrid - Mississauga, ON"}, KEEP),
    (
        "teach_ca",
        {"title": "Assistant Principal", "place": "Toronto, ON"},
        "too_senior",
    ),
    ("teach_ca", {"title": "Head Teacher", "place": "Toronto, ON"}, "too_senior"),
    ("teach_ca", {"title": "Teaching Assistant", "place": "Toronto, ON"}, KEEP),
    ("teach_ca", {"title": "Teacher", "place": "Vancouver, BC"}, "too_far"),
    ("teach_ca", {"title": "Teacher", "place": "Ottawa, ON"}, KEEP),
    ("teach_ca", {"title": "Teacher", "place": "Buffalo, NY"}, "too_far"),
    (
        "teach_ca",
        {"title": "Teacher", "place": "Toronto, ON", "pay": "$60,000 - $95,000 a year"},
        KEEP,
    ),
    (
        "teach_ca",
        {"title": "Teacher", "place": "Toronto, ON", "pay": "$42,000 a year"},
        "pay_too_low",
    ),
    (
        "teach_ca",
        {"title": "Teacher", "place": "Toronto, ON", "pay": "US$42,000 a year"},
        KEEP,
    ),
    # --- IT support, Bengaluru IN, Entry–Mid, INR 5 lakh ------------------
    (
        "it_in",
        {"title": "Technical Support Engineer", "place": "Bengaluru, Karnataka, India"},
        KEEP,
    ),
    ("it_in", {"title": "L2 Support Engineer", "place": "Bangalore"}, KEEP),
    ("it_in", {"title": "L3 Support Engineer", "place": "Bangalore"}, "too_senior"),
    (
        "it_in",
        {"title": "Support Engineer", "place": "Hyderabad, Telangana, India"},
        KEEP,
    ),
    ("it_in", {"title": "Support Engineer", "place": "Singapore"}, "too_far"),
    (
        "it_in",
        {
            "title": "Support Engineer",
            "place": "Bangalore",
            "pay": "₹3,00,000 - ₹4,00,000 a year",
        },
        "pay_too_low",
    ),
    (
        "it_in",
        {"title": "Support Engineer", "place": "Bangalore", "pay": "6-8 LPA"},
        KEEP,
    ),
    (
        "it_in",
        {"title": "Support Engineer", "place": "Bangalore", "pay": "₹25,000 a month"},
        "pay_too_low",
    ),
    (
        "it_in",
        {"title": "Support Engineer", "place": "Bangalore", "pay": "₹45,000 per month"},
        KEEP,
    ),
    # --- Nursing, Sydney AU, any level, AUD 75k ----------------------------
    ("nurse_au", {"title": "Registered Nurse", "place": "Sydney NSW"}, KEEP),
    (
        "nurse_au",
        {"title": "Clinical Nurse Specialist", "place": "Parramatta, NSW"},
        KEEP,
    ),
    ("nurse_au", {"title": "Nurse Unit Manager", "place": "Sydney NSW"}, "too_senior"),
    ("nurse_au", {"title": "Registered Nurse", "place": "Perth WA"}, "too_far"),
    ("nurse_au", {"title": "Registered Nurse", "place": "Canberra, ACT"}, KEEP),
    (
        "nurse_au",
        {"title": "Registered Nurse", "place": "Auckland, New Zealand"},
        "too_far",
    ),
    (
        "nurse_au",
        {"title": "Registered Nurse", "place": "Sydney", "pay": "$38 - $45 per hour"},
        KEEP,
    ),
    (
        "nurse_au",
        {"title": "Registered Nurse", "place": "Sydney", "pay": "$30 per hour"},
        "pay_too_low",
    ),
    (
        "nurse_au",
        {"title": "Registered Nurse", "place": "Sydney", "pay": "AU$80k + super"},
        KEEP,
    ),
    # --- Remote-only developer, US, $90k ------------------------------------
    ("dev_remote_us", {"title": "Software Engineer", "place": "Remote"}, KEEP),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote (United States)"},
        KEEP,
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "New York, NY (On-site)"},
        "not_remote",
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Hybrid - Denver, CO"},
        "not_remote",
    ),
    ("dev_remote_us", {"title": "Software Engineer", "place": "Denver, CO"}, KEEP),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote, Europe"},
        "too_far",
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote - US or Canada"},
        KEEP,
    ),
    (
        "dev_remote_us",
        {"title": "Staff Software Engineer", "place": "Remote"},
        "too_senior",
    ),
    ("dev_remote_us", {"title": "Principal Engineer", "place": "Remote"}, "too_senior"),
    ("dev_remote_us", {"title": "Software Engineer II", "place": "Remote"}, KEEP),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote", "pay": "$120,000 - $150,000"},
        KEEP,
    ),
    (
        "dev_remote_us",
        {"title": "Software Engineer", "place": "Remote", "pay": "$60,000 - $75,000"},
        "pay_too_low",
    ),
    # --- No place, no minimum: only titles can drop -------------------------
    ("open", {"title": "Warehouse Associate", "place": "Remote, EMEA"}, KEEP),
    (
        "open",
        {"title": "Warehouse Associate", "place": "Anywhere", "pay": "$9/hr"},
        KEEP,
    ),
    ("open", {"title": "Warehouse Supervisor", "place": ""}, "too_senior"),
    ("open", {"title": "Shift Manager", "place": ""}, KEEP),
]
