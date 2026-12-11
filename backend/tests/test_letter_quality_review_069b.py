"""PR #197 review (spec 069 B): the letter post-check must never cut normal
sentences, résumé bullets or summaries. Built from the reviewer's examples.
Nothing here reaches NVIDIA.
"""

from app.services import letter_quality as lq

RESUME = """Jordan Vale
SKILLS: Windows 10/11, Active Directory, ServiceNow, Python, SQL
- Built a Python + SQL dashboard that cut repeat failures 18% in six months
"""
POSTING = (
    "Fernway needs a developer with Go, React, Swift, Spring and REST APIs, "
    "plus VMware and Azure."
)
MISSING = ["go", "react", "swift", "spring", "rest", "vmware", "azure"]

BODY = (
    "At Northbeam I built a Python and SQL dashboard that tracks hardware "
    "failure rates, and it cut repeat failures 18% in six months."
)


def _letter(middle: str) -> str:
    return f"Hello Fernway team,\n\n{BODY}\n\n{middle}\n\nSincerely,\n[Name]"


# 1. Skills that are also everyday words ----------------------------------


def test_everyday_words_never_delete_a_sentence():
    for sentence in (
        "I'd love to go further with your team.",
        "I go to work every day ready to help.",
        "I react fast when a server goes down.",
        "I joined Northbeam in the spring of 2023.",
        "I never rest until a ticket is closed.",
        "I'm the go-to person for printers.",
    ):
        out = lq.clean(_letter(sentence), RESUME, POSTING, "Fernway", MISSING)
        assert sentence in out, sentence


def test_everyday_words_never_ask_again():
    text = _letter("I'd love to go further with your team. I react fast.")
    assert not any(
        "doesn't show" in p for p in lq.problems(text, RESUME, POSTING, MISSING)
    )


def test_the_skill_in_its_own_casing_is_still_a_hint_with_a_real_problem():
    text = _letter("I have built services in Go and React. I also run VMware hosts.")
    hint = next(
        p for p in lq.problems(text, RESUME, POSTING, MISSING) if "doesn't show" in p
    )
    assert "vmware" in hint and "go" in hint and "react" in hint
    # Only the real claim (VMware) drops a sentence; "Go"/"React" never do.
    out = lq.clean(text, RESUME, POSTING, "Fernway", MISSING)
    assert "VMware" not in out
    assert "I have built services in Go and React." in out


def test_a_real_missing_skill_still_drops_its_sentence():
    out = lq.clean(
        _letter("I manage Azure tenants daily."), RESUME, POSTING, "Fernway", MISSING
    )
    assert "Azure" not in out and BODY in out


# 2. Abbreviations and initials -------------------------------------------


def test_sentences_never_split_after_an_abbreviation_or_initial():
    for text, n in (
        ("I reported to Mr. Smith at Northbeam. Then I moved.", 2),
        ("Dr. Lee and I met in St. Paul. It went well.", 2),
        ("I worked across the U.S. Northwest. It was busy.", 2),
        ("I used tools, e.g. ServiceNow, every day. It helped.", 2),
        ("I trained under J. Smith. He was great.", 2),
    ):
        assert len(lq._sentences(text)) == n, text


def test_clean_never_leaves_a_dangling_abbreviation():
    text = _letter("I reported to Mr. Smith at Northbeam. I am a fast learner.")
    out = lq.clean(text, RESUME, POSTING, "Fernway", MISSING)
    assert "I reported to Mr. Smith at Northbeam." in out
    assert "fast learner" not in out
    assert not out.rstrip().endswith("Mr.")


# 3. Hard-wrapped paragraphs ----------------------------------------------


def test_a_hard_wrapped_sentence_is_dropped_whole():
    text = (
        "Hello Fernway team,\n\n"
        "At Northbeam I built a Python and SQL dashboard that cut repeat\n"
        "failures 18% in six months. I am a fast\n"
        "learner and I pick things up well.\n\n"
        "Sincerely,\n[Name]"
    )
    out = lq.clean(text, RESUME, POSTING, "Fernway", MISSING)
    assert "dashboard that cut repeat failures 18% in six months." in out
    assert "fast" not in out and "pick things up" not in out
    assert out.endswith("Sincerely,\n[Name]")


def test_a_short_wrapped_line_is_still_checked():
    text = (
        "Hello Fernway team,\n\n"
        f"{BODY}\n"
        "I am a fast learner.\n"
        "I run Active Directory accounts every day.\n\n"
        "Sincerely,\n[Name]"
    )
    out = lq.clean(text, RESUME, POSTING, "Fernway", MISSING)
    assert "fast learner" not in out
    assert "I run Active Directory accounts every day." in out


def test_greeting_and_sign_off_stay_on_their_own_lines():
    text = f"Hello Fernway team,\n{BODY}\nSincerely,\n[Name]"
    out = lq.clean(text, RESUME, POSTING, "Fernway", MISSING)
    assert out == f"Hello Fernway team,\n\n{BODY}\n\nSincerely,\n[Name]"


# 4. Only skills lists are trimmed ----------------------------------------


def test_bullets_and_summaries_are_never_cut():
    resume = (
        "Summary: Support tech who can react fast, go the extra mile, and keep "
        "Azure tenants tidy.\n"
        "- Migrated Azure tenants for 3 clinics, cut costs 20%, and trained 5 staff\n"
        "- Go-to person for printers, scanners, and phones\n"
        "• Ran VMware hosts, patched them, and wrote the runbook\n"
        "1. Moved 40 services, kept uptime, and saved money"
    )
    assert lq.drop_from_skill_lists(resume, MISSING) == resume


def test_labelled_skills_lines_lose_the_added_skills():
    tailored = (
        "Skills: Windows 10/11, VMware vSphere, Active Directory, Go, React\n"
        "Tools & technologies: ServiceNow, Azure, SQL\n"
        "SKILLS\n"
        "Windows Server, VMware, ServiceNow, Python\n"
        "**Cloud:** AWS, Azure, Python\n"
        "\n"
        "EXPERIENCE\n"
        "Data Center Technician | Northbeam | 2023, 2024, 2025\n"
        "- Supported VMware and Azure, cut tickets 20%, and trained staff"
    )
    out = lq.drop_from_skill_lists(tailored, MISSING).split("\n")
    assert out[0] == "Skills: Windows 10/11, Active Directory"
    assert out[1] == "Tools & technologies: ServiceNow, SQL"
    assert out[3] == "Windows Server, ServiceNow, Python"
    assert out[4] == "**Cloud:** AWS, Python"
    # Past the skills section nothing changes.
    assert out[7] == "Data Center Technician | Northbeam | 2023, 2024, 2025"
    assert out[8] == "- Supported VMware and Azure, cut tickets 20%, and trained staff"
