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
        assert not built.no_skills_row and b.NO_SKILLS_ROW not in built.notes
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
            "Help desk analyst who keeps a small office running.\n",
            "Help desk analyst who keeps a small office running.\n"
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


class TestAJobsOwnSkillsLine:
    """ "Technologies: React, SQL" under a job is that job's line: never moved
    out of the job, never grown with skills the user has."""

    PLAIN_JOB = PLAIN.replace(
        "• Reset passwords and unlocked accounts in Active Directory.\n",
        "• Technologies: Active Directory, SQL\n"
        "• Reset passwords and unlocked accounts in Active Directory.\n",
    )
    MD_JOB = (
        "# Jamie Okafor\n> Help Desk Analyst\n\n## EXPERIENCE\n"
        "**IT Support Technician** · Brightwater Dental | 2022 – Present\n"
        "Technologies: Active Directory, SQL\n"
        "- Technologies used: Windows 10\n"
        "- Wrote SQL reports.\n\n"
        "## SKILLS\n**Tools:** Excel, Jira\n"
    )

    def test_plain_line_stays_with_its_job(self):
        pieces = rb.read_pieces(self.PLAIN_JOB, HISTORY)
        role = next(p for p in pieces if p.kind == "role")
        mine = [p.text for p in pieces if p.role_ref == role.text_hash]
        assert mine[:2] == [
            "Technologies: Active Directory, SQL",
            "Reset passwords and unlocked accounts in Active Directory.",
        ]
        assert not any(
            p.section == "SKILLS" and "Technologies" in p.text for p in pieces
        )
        (first, _) = rb.descriptions_for(HISTORY["work"], self.PLAIN_JOB, HISTORY)
        assert first.splitlines()[:2] == [
            "• Technologies: Active Directory, SQL",
            "• Reset passwords and unlocked accounts in Active Directory.",
        ]

    def test_plain_job_line_never_gets_have_it_skills(self):
        pieces = rb.read_pieces(self.PLAIN_JOB, HISTORY)
        assert not any(b.is_row(p) for p in pieces if p.role_ref)
        built = b.build(pieces, POSTING, have=["kubernetes"])
        (row,) = _rows(built)  # the SKILLS list, not the job's line
        assert row.startswith("Active Directory, SQL, Windows 10")
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])
        line = "- Technologies: Active Directory, SQL"
        bad = rb.assemble(pieces).replace(line, f"{line}, Kubernetes", 1)
        with pytest.raises(b.Invented):
            b.check_no_invention(bad, pieces, have=["kubernetes"])

    def test_markdown_job_lines_are_the_jobs(self):
        pieces = rb.read_pieces(self.MD_JOB)
        role = next(p for p in pieces if p.kind == "role")
        for start in ("Technologies: Active", "Technologies used", "Wrote SQL"):
            p = next(p for p in pieces if p.text.startswith(start))
            assert p.kind != "skills_row" and p.role_ref == role.text_hash
            assert not b.is_row(p)
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert "**Tools:** Kubernetes, Excel, Jira" in built.markdown
        assert "Technologies: Active Directory, SQL\n" in built.markdown + "\n"
        b.check_no_invention(built.markdown, pieces, have=["kubernetes"])
        bad = rb.assemble(pieces).replace(
            "Technologies: Active Directory, SQL",
            "Technologies: Active Directory, SQL, Kubernetes",
            1,
        )
        with pytest.raises(b.Invented):
            b.check_no_invention(bad, pieces, have=["kubernetes"])

    def test_only_a_jobs_line_means_no_row(self):
        text = self.PLAIN_JOB.replace(
            "SKILLS\nActive Directory, SQL, Windows 10, Microsoft 365\n\n", ""
        )
        pieces = rb.read_pieces(text, HISTORY)
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert built.added == [] and "Kubernetes" not in built.markdown
        assert built.no_skills_row and b.NO_SKILLS_ROW in built.notes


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

    @staticmethod
    def _resume(*jobs: tuple[str, str, str, str]) -> str:
        lines = ["Jamie Okafor", "jamie@example.com", "", "EXPERIENCE"]
        for title, company, dates, bullet in jobs:
            lines += [title, f"{company} | Lakeview, OR | {dates}", f"• {bullet}"]
        return "\n".join(lines) + "\n"

    @staticmethod
    def _history(*jobs: tuple[str, str]) -> dict:
        return {"work": [{"title": t, "company": c} for t, c in jobs]}

    def test_senior_and_plain_title_at_one_company(self):
        text = self._resume(
            ("Senior Engineer", "Acme Tools", "2022 – Present", "Led the team."),
            ("Engineer", "Acme Tools", "2019 – 2022", "Built the tools."),
        )
        work = [
            {"title": "Engineer", "company": "Acme Tools"},
            {"title": "Senior Engineer", "company": "Acme Tools"},
        ]
        out = rb.descriptions_for(
            work, text, self._history(*[(w["title"], w["company"]) for w in work])
        )
        assert out == ["• Built the tools.", "• Led the team."]

    def test_two_cashier_jobs(self):
        text = self._resume(
            ("Cashier", "Kwik Example", "2021 – 2022", "Ran the till."),
            ("Cashier", "Pinecrest Grocer", "2019 – 2021", "Stocked shelves."),
        )
        work = [
            {"title": "Cashier", "company": "Pinecrest Grocer"},
            {"title": "Cashier", "company": "Kwik Example"},
        ]
        out = rb.descriptions_for(
            work,
            text,
            self._history(("Cashier", "Kwik Example"), ("Cashier", "Pinecrest Grocer")),
        )
        assert out == ["• Stocked shelves.", "• Ran the till."]

    def test_a_promotion_with_the_same_title_twice(self):
        text = self._resume(
            ("Analyst", "Fernhill Labs", "2022 – Present", "Second stint."),
            ("Analyst", "Fernhill Labs", "2018 – 2020", "First stint."),
        )
        work = [{"title": "Analyst", "company": "Fernhill Labs"}] * 2
        out = rb.descriptions_for(
            work, text, self._history(("Analyst", "Fernhill Labs"))
        )
        assert out == ["• Second stint.", "• First stint."]  # each used once

    def test_short_title_is_a_whole_word(self):
        text = self._resume(
            ("Unit Lead", "Brightwater Dental", "2021 – 2022", "Ran the unit."),
            ("IT", "Brightwater Dental", "2019 – 2021", "Fixed the network."),
        )
        work = [{"title": "IT", "company": "Brightwater Dental"}]
        out = rb.descriptions_for(
            work,
            text,
            self._history(
                ("IT", "Brightwater Dental"), ("Unit Lead", "Brightwater Dental")
            ),
        )
        assert out == ["• Fixed the network."]

    def test_title_and_company_both_needed(self):
        work = [{"title": "Desk Assistant", "company": "Brightwater Dental"}]
        assert rb.descriptions_for(work, PLAIN, HISTORY) == [""]


def test_is_soft():
    assert match.is_soft("Communication") and not match.is_soft("sql")
