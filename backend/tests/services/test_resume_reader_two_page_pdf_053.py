"""A real two-page PDF résumé (spec 053, owner reports): a role that goes on
past the page break is one job, never a second "<Company> (continued)" job;
the page footer ("Name · page 1 of 2") is never part of a description.

The PDFs are made here with fpdf2 and read back with the app's own PDF reader
(pdfplumber), so the text is exactly what a real PDF gives: a bold company
followed by an italic "(continued)" comes out run together ("Brightfield
Media(continued)"). Invented person and companies.
"""

from fpdf import FPDF

from app.services.resume_parser import parse_resume_pdf_sync
from app.services.resume_reader import read

NAME = "Jordan Vale"


def _pdf(
    *, continued_dates: bool = False, footer: str = "{name} \xb7 page {n} of {{nb}}"
) -> bytes:
    class Resume(FPDF):
        def footer(self):
            self.set_y(-12)
            self.set_font("Helvetica", "", 8)
            self.cell(0, 6, footer.format(name=NAME, n=self.page_no()), align="C")

    pdf = Resume(format="Letter")
    pdf.set_auto_page_break(True, margin=18)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 8, NAME, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 8, "EXPERIENCE", new_x="LMARGIN", new_y="NEXT")

    def role(title: str, company: str, dates: str) -> None:
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(120, 6, f"{title} | {company}")
        pdf.cell(0, 6, dates, align="R", new_x="LMARGIN", new_y="NEXT")

    def bullet(text: str) -> None:
        pdf.set_font("Helvetica", "", 10)
        # Roomy lines: page 1 fills with a few bullets (a description is capped).
        pdf.multi_cell(0, 11, f"- {text}", new_x="LMARGIN", new_y="NEXT")

    role("Marketing Analyst", "Brightfield Media", "Mar 2022 - Present")
    # Enough bullets to fill page 1; the role goes on at the top of page 2.
    n = 0
    while pdf.page_no() == 1 and pdf.get_y() < 240:
        n += 1
        bullet(f"Built weekly report {n} for the paid search team.")
    pdf.add_page()
    # Page 2's header: the company in bold, "(continued)" in italics right
    # after it (and, in some templates, the role's dates again on the right).
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(pdf.get_string_width("Brightfield Media") + 0.3, 6, "Brightfield Media")
    pdf.set_font("Helvetica", "I", 10)
    if continued_dates:
        pdf.cell(100, 6, "(continued)")
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(0, 6, "Mar 2022 - Present", align="R", new_x="LMARGIN", new_y="NEXT")
    else:
        pdf.cell(0, 6, "(continued)", new_x="LMARGIN", new_y="NEXT")
    bullet("Ran the quarterly budget review with four account leads.")
    role("Junior Analyst", "Copperleaf Group", "Jun 2019 - Feb 2022")
    bullet("Cleaned customer lists every week.")
    return bytes(pdf.output())


def _jobs(data: bytes) -> list[dict]:
    return read(parse_resume_pdf_sync(data))["work"]


def _check(work: list[dict]) -> None:
    assert [(j["title"], j["company"]) for j in work] == [
        ("Marketing Analyst", "Brightfield Media"),
        ("Junior Analyst", "Copperleaf Group"),
    ]
    for job in work:
        text = job["description"].lower()
        assert "continued" not in text
        assert "page" not in text
        assert NAME.lower() not in text
    # The role's page-2 line stays with it.
    assert "quarterly budget review" in work[0]["description"]


def test_the_pdf_really_runs_the_company_into_continued():
    """What the reader is given (so the tests below test the real thing)."""
    text = parse_resume_pdf_sync(_pdf())
    assert "Brightfield Media(continued)" in text
    assert f"{NAME} \xb7 page 1 of 2" in text


def test_a_role_going_on_past_the_page_break_is_one_job():
    _check(_jobs(_pdf()))


def test_a_continued_header_repeating_the_dates_is_the_same_job():
    text = parse_resume_pdf_sync(_pdf(continued_dates=True))
    assert "Mar 2022 - Present" in text.split("\n\n", 1)[1]  # page 2 says it again
    _check(_jobs(_pdf(continued_dates=True)))


def test_a_footer_written_without_spaces_is_still_a_footer():
    _check(_jobs(_pdf(footer="{name} - Page{n}of{{nb}}")))


def test_a_sentence_that_mentions_a_page_is_kept():
    text = (
        "EXPERIENCE\n"
        "Web Producer | Copperleaf Group | Jun 2019 - Feb 2022\n"
        "- Rebuilt the landing page for the spring sale\n"
        "- Rebuilt the pricing page 2/3 faster\n"
        "Made checkout page 1 of 2 in the redesign\n"
    )
    description = read(text)["work"][0]["description"]
    assert "landing page" in description
    assert "pricing page 2/3 faster" in description
    assert "checkout page 1 of 2" in description


def test_only_footer_shaped_lines_are_page_breaks():
    from app.services.resume_reader import has_page_break_words, is_page_break

    for line in [
        "Jordan Vale \xb7 page 1 of 2",
        "Page 2 of 2",
        "page1of2",
        "Jordan Vale | Page 1/2",
        "Page 1 of 2 - Jordan Vale",
        "Brightfield Media (continued)",
    ]:
        assert is_page_break(line), line
        assert has_page_break_words(line), line
    for line in [
        "Rebuilt the pricing page 2/3 faster",
        "Yes, continued",
        "Seasonal role, continued through 2024",
    ]:
        assert not is_page_break(line), line
        assert not has_page_break_words(line), line
