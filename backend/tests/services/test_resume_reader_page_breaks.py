"""A résumé's page breaks (spec 044, an owner report): "(continued)" lines and
page footers are never a job, a description line or anything learned.
Invented résumé."""

from app.services.resume_reader import read

TEXT = """EXPERIENCE
IT Support Specialist | Cedarline Tech Solutions | Mar 2022 - Present
Resolved help desk tickets for 200 staff
Alex Rivera · page 1 of 2
Cedarline Tech Solutions (continued)
Rolled out Windows 11 to every laptop
2
Help Desk Technician | Willowmere Medical Group | Jun 2019 - Feb 2022
Reset passwords and imaged machines
Page 2 of 2
"""


def test_a_continued_line_is_never_a_job_of_its_own():
    work = read(TEXT)["work"]
    assert [(j["title"], j["company"]) for j in work] == [
        ("IT Support Specialist", "Cedarline Tech Solutions"),
        ("Help Desk Technician", "Willowmere Medical Group"),
    ]


def test_a_page_footer_never_ends_up_in_a_description():
    for job in read(TEXT)["work"]:
        text = job["description"].lower()
        assert "page 1 of 2" not in text
        assert "continued" not in text
        assert "page 2 of 2" not in text
    first = read(TEXT)["work"][0]["description"]
    assert "Rolled out Windows 11" in first


def test_a_year_on_its_own_line_is_kept():
    text = """EXPERIENCE
Support Analyst | Quillstone | 2021 –
2024
"""
    job = read(text)["work"][0]
    assert (job["start_year"], job["end_year"]) == (2021, 2024)
