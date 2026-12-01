"""0.55.1 fixes: skills rows the builder can add to, soft skills that never
raise the match, letter placeholders in any brackets, the name a letter is
signed with, and "What you did" from the résumé's own bullets.

Invented people, companies and places throughout.
"""

from types import SimpleNamespace

import pytest

from app.services import letter_builder as lb
from app.services import match
from app.services import resume_blocks as rb
from app.services import resume_builder as b
from app.services.cover_letters import _signer

# A résumé read from a file (plain text): a "Skills" heading over one plain
# list, no "Label:" in front.
PLAIN = """Jamie Okafor
Help Desk Analyst · Lakeview, OR · jamie@example.com · 555-0142

SUMMARY
Help desk analyst who keeps a small office running.

EXPERIENCE
IT Support Technician
Brightwater Dental | Lakeview, OR | Jan 2022 – Present
• Reset passwords and unlocked accounts in Active Directory.
• Wrote SQL reports for the office manager.
Desk Assistant
Pinecrest Library | Lakeview, OR | 2019 – 2021
• Fixed printers and set up laptops.

SKILLS
Active Directory, SQL, Windows 10, Microsoft 365

EDUCATION
A.S. Computer Support · Lakeview Community College | 2017 – 2019
"""
HISTORY = {
    "work": [
        {"title": "IT Support Technician", "company": "Brightwater Dental"},
        {"title": "Desk Assistant", "company": "Pinecrest Library"},
    ]
}
# Names Active Directory, SQL, Kubernetes (hard) and documentation,
# communication (soft).
POSTING = (
    "IT Support Specialist. Manage Active Directory, write SQL, learn "
    "Kubernetes. Strong documentation and communication."
)
HAVE = ["documentation", "communication", "kubernetes"]


def _rows(built: b.Built) -> list[str]:
    return [ln for ln in built.markdown.splitlines() if "Kubernetes" in ln]


class TestSkillsRowsAreFound:
    def test_a_plain_list_under_skills_is_a_row(self):
        pieces = rb.read_pieces(PLAIN, HISTORY)
        rows = [p for p in pieces if p.kind == "skills_row"]
        assert [r.text for r in rows] == [
            "Active Directory, SQL, Windows 10, Microsoft 365"
        ]

    def test_have_it_skills_are_added_to_that_row(self):
        pieces = rb.read_pieces(PLAIN, HISTORY)
        built = b.build(pieces, POSTING, title="IT Support Specialist", have=HAVE)
        assert {k for k, _ in built.added} == set(HAVE)
        assert not any("skills row" in n for n in built.notes)
        (row,) = _rows(built)
        assert row.startswith("Active Directory, SQL, Windows 10, Microsoft 365, ")
        assert "documentation" in row and "communication" in row
        # Kubernetes counts; the soft ones never raise the match.
        assert built.before.score == 67 and built.after.score == 100
        b.check_no_invention(built.markdown, pieces, have=HAVE)

    def test_soft_skills_alone_never_raise_the_match(self):
        pieces = rb.read_pieces(PLAIN, HISTORY)
        built = b.build(pieces, POSTING, have=["documentation", "communication"])
        assert {k for k, _ in built.added} == {"documentation", "communication"}
        assert built.after.score == built.before.score == 67

    def test_skills_colon_line_between_other_lines(self):
        text = PLAIN.replace(
            "SKILLS\nActive Directory, SQL, Windows 10, Microsoft 365\n\n", ""
        ).replace(
            "• Fixed printers and set up laptops.\n",
            "• Fixed printers and set up laptops.\n"
            "Technical Skills: Active Directory, SQL, Windows 10\n",
        )
        pieces = rb.read_pieces(text, HISTORY)
        rows = [p for p in pieces if p.kind == "skills_row"]
        assert [r.text for r in rows] == [
            "**Technical Skills:** Active Directory, SQL, Windows 10"
        ]
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert built.added == [("kubernetes", "Kubernetes")]
        (row,) = _rows(built)
        assert row.startswith("**Technical Skills:**")
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])
        # The education after it is still education.
        assert any(p.kind == "education" for p in pieces)

    def test_one_skill_per_bullet(self):
        text = PLAIN.replace(
            "SKILLS\nActive Directory, SQL, Windows 10, Microsoft 365\n",
            "TECHNICAL SKILLS\n• Active Directory\n• SQL\n• Windows 10\n",
        )
        pieces = rb.read_pieces(text, HISTORY)
        assert [p.text for p in pieces if p.kind == "skills_row"] == [
            "Active Directory",
            "SQL",
            "Windows 10",
        ]
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert built.added == [("kubernetes", "Kubernetes")]
        assert _rows(built) == ["- Windows 10, Kubernetes"]  # the last one grows
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])

    def test_markdown_skills_line_without_bold(self):
        md = (
            "# Jamie Okafor\n> Help Desk Analyst\n\n## SUMMARY\nKeeps offices running.\n"
            "Skills: Active Directory, SQL\n\n## EXPERIENCE\n"
            "**IT Support Technician** · Brightwater Dental | 2022 – Present\n"
            "- Wrote SQL reports.\n"
        )
        pieces = rb.read_pieces(md)
        assert [p.text for p in pieces if p.kind == "skills_row"] == [
            "Skills: Active Directory, SQL"
        ]
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert "Skills: Active Directory, SQL, Kubernetes" in built.markdown
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])

    def test_pieces_read_before_as_lines_still_grow(self):
        # Stored before this fix: the list was a "line" of the SKILLS section.
        pieces = rb.read_pieces(PLAIN, HISTORY)
        for p in pieces:
            if p.kind == "skills_row":
                p.kind = "line"
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert built.added == [("kubernetes", "Kubernetes")]
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])

    @pytest.mark.parametrize(
        "extra",
        [
            ", Kubernetes, Docker",  # a skill you don't have
            ", Kubernetes expert",  # more words
            ", Kubernetes, Kubernetes",  # twice
        ],
    )
    def test_unlabeled_rows_are_still_checked(self, extra):
        pieces = rb.read_pieces(PLAIN, HISTORY)
        row = "Active Directory, SQL, Windows 10, Microsoft 365"
        md = rb.assemble(pieces).replace(row, row + extra, 1)
        with pytest.raises(b.Invented):
            b.check_no_invention(md, pieces, have=["kubernetes"])

    def test_a_skill_as_its_own_line_still_fails(self):
        pieces = rb.read_pieces(PLAIN, HISTORY)
        row = "Active Directory, SQL, Windows 10, Microsoft 365"
        md = rb.assemble(pieces).replace(row, f"{row}\nKubernetes", 1)
        with pytest.raises(b.Invented):
            b.check_no_invention(md, pieces, have=["kubernetes"])


class TestLetterPlaceholders:
    @pytest.mark.parametrize(
        "text",
        [
            "I'd like to join {company} as {title}.",
            "I'd like to join (company) as (title).",
            "I'd like to join [company] as [title].",
            "I'd like to join (Company Name) as (job title).",
        ],
    )
    def test_every_bracket_is_filled(self, text):
        assert (
            lb.fill(text, "Fernhill Labs", "Support Analyst")
            == "I'd like to join Fernhill Labs as Support Analyst."
        )

    def test_unknown_company_is_left_and_flagged(self):
        blocks = [
            SimpleNamespace(
                id="h1",
                kind="hook",
                title="",
                text="I want to help (company) grow.",
                tags=[],
                position=0,
            )
        ]
        letter = lb.build(blocks, "A role.", signer="Alex Rivera")
        assert "(company)" in letter.text
        assert "placeholder" in [code for code, _ in letter.warnings]
        filled = lb.build(blocks, "A role.", company="Fernhill Labs", signer="Al")
        assert "(company)" not in filled.text and "Fernhill Labs grow" in filled.text

    def test_brackets_that_are_not_tokens_stay(self):
        assert lb.fill("Ran (and fixed) the desk.", "X", "Y") == (
            "Ran (and fixed) the desk."
        )


class TestSigner:
    def _p(self, **kw):
        base = dict(
            first_name="Alejandro",
            last_name="Rivera",
            preferred_name=None,
            preferred_last_name=None,
        )
        return SimpleNamespace(**{**base, **kw})

    def test_preferred_name_first(self):
        assert _signer(self._p(preferred_name="Alex")) == "Alex Rivera"
        assert (
            _signer(self._p(preferred_name="Alex", preferred_last_name="Rio"))
            == "Alex Rio"
        )

    def test_legal_name_otherwise(self):
        assert _signer(self._p()) == "Alejandro Rivera"
        assert _signer(self._p(preferred_name="  ")) == "Alejandro Rivera"
        assert _signer(None) == ""


class TestWhatYouDid:
    def test_bullets_from_the_resume(self):
        work = [
            {"title": "IT Support Technician", "company": "Brightwater Dental"},
            {"title": "Desk Assistant", "company": "Pinecrest Library"},
            {"title": "Barista", "company": "Somewhere Else"},
        ]
        out = rb.descriptions_for(work, PLAIN, HISTORY)
        assert out[0] == (
            "• Reset passwords and unlocked accounts in Active Directory.\n"
            "• Wrote SQL reports for the office manager."
        )
        assert out[1] == "• Fixed printers and set up laptops."
        assert out[2] == ""


def test_is_soft():
    assert match.is_soft("Communication") and not match.is_soft("sql")
