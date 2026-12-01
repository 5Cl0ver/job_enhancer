"""Résumé builder (spec 047 B): a résumé for one job from the user's own pieces.

Ranking (matched skills first, each job capped, the page budget, the newest
jobs keep a bullet), skills rows reordered but never added to, the summary
and certifications picked by the posting, the user's choices winning, and —
over many generated résumés, postings and choices — the built résumé holding
only the user's own lines with every fact unchanged. Invented people,
companies and schools throughout.
"""

import random
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.application_profile import ApplicationProfile
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.user import User
from app.services import match
from app.services import resume_blocks as rb
from app.services import resume_builder as b
from app.services.apply_resume import plain
from app.services.resume_pdf import page_count
from app.services.users import create_user
from tests.test_resume_pieces_047 import NEW_LAYOUT, OPENERS_LAYOUT, PLAIN

POSTING = (
    "IT Support Specialist. You will manage Active Directory accounts, write "
    "SQL reports and keep our Kubernetes and Terraform setup healthy."
)


def _by_text(built: b.Built, start: str) -> b.Pick:
    return next(p for p in built.picks if p.text.startswith(start))


# --------------------------------------------------------------------------- #
# Ranking
# --------------------------------------------------------------------------- #
RANKED = """# Quinn Harlow
> Systems Administrator
Fairview, OH · quinn@example.com

## SUMMARY
Calm administrator who keeps offices running.
Systems administrator with Active Directory and SQL experience.

## SKILLS
**Tools:** Excel, Jira, SQL, Active Directory
**Cloud:** AWS, Terraform

## EXPERIENCE
**Systems Administrator** · Northwind Labs | Mar 2022 – Present
- Ordered laptops and kept the stock list.
- Planned the office move.
- Moved 300 accounts into Active Directory groups.
- Wrote SQL reports for the finance team.
**Help Desk Technician** · Contoso Retail | 2019 – 2022
- Answered the phones.
- Fixed printers for four stores.

## EDUCATION
**A.S. Information Technology** · Lakeside College | 2017 – 2019

## CERTIFICATIONS
- AWS Certified Cloud Practitioner
- Certified Forklift Operator
- Microsoft 365 Certified: Teams Administrator
"""


class TestRanking:
    def test_matched_bullets_come_first_in_their_job(self):
        built = b.build(rb.read_pieces(RANKED), POSTING, title="IT Support Specialist")
        lines = [ln for ln in built.markdown.splitlines() if ln.startswith("- ")]
        first_job = lines[:4]
        assert first_job[0].startswith("- Moved 300 accounts")
        assert first_job[1].startswith("- Wrote SQL reports")
        assert _by_text(built, "Moved 300").reason == "Picked: shows Active Directory."
        assert _by_text(built, "Wrote SQL").skills == ["SQL"]

    def test_ties_keep_the_users_order(self):
        built = b.build(rb.read_pieces(RANKED), POSTING)
        md = built.markdown
        assert md.index("Ordered laptops") < md.index("Planned the office move")
        assert md.index("Answered the phones") < md.index("Fixed printers")

    def test_skills_rows_put_matched_items_first_and_add_none(self):
        built = b.build(rb.read_pieces(RANKED), POSTING)
        assert "**Tools:** SQL, Active Directory, Excel, Jira" in built.markdown
        assert "**Cloud:** Terraform, AWS" in built.markdown

    def test_the_summary_opener_that_fits(self):
        built = b.build(rb.read_pieces(RANKED), POSTING)
        assert "Systems administrator with Active Directory" in built.markdown
        assert "Calm administrator" not in built.markdown
        assert _by_text(built, "Calm").reason == "Another opener fits this job better."

    def test_a_summary_written_as_a_list_keeps_its_lines(self):
        built = b.build(rb.read_pieces(OPENERS_LAYOUT), POSTING)
        assert "Friendly troubleshooter" in built.markdown

    def test_certifications_about_other_skills_drop(self):
        built = b.build(rb.read_pieces(RANKED), POSTING)
        # Names AWS (not in this posting): out. Names no skill: kept.
        assert "AWS Certified" not in built.markdown
        assert "Certified Forklift Operator" in built.markdown
        assert _by_text(built, "AWS Certified").reason == "Not about this job."

    def test_a_cert_naming_a_posting_skill_stays(self):
        posting = POSTING + " AWS a plus."
        built = b.build(rb.read_pieces(RANKED), posting)
        assert "AWS Certified Cloud Practitioner" in built.markdown

    def test_each_job_is_capped_newest_most(self):
        bullets = "\n".join(f"- Shipped release number {i}." for i in range(12))
        older = "\n".join(f"- Fixed bug number {i}." for i in range(12))
        md = (
            "# Sam Reed\nsam@example.com\n\n## SUMMARY\nBuilder of things.\n\n"
            "## EXPERIENCE\n**Developer** · Wingtip Toys | 2022 – Present\n"
            f"{bullets}\n**Intern** · Adventure Works | 2020 – 2021\n{older}\n"
            "## EDUCATION\n**B.S. Physics** · Lakeside University | 2016 – 2020\n"
        )
        built = b.build(rb.read_pieces(md), "Python developer")
        assert built.markdown.count("Shipped release") == b.ROLE_CAPS[0]
        assert built.markdown.count("Fixed bug") == b.ROLE_CAPS[1]

    def test_untagged_bullets_rank_by_the_job_titles_words(self):
        md = RANKED.replace(
            "- Planned the office move.", "- Planned the office move for payroll."
        )
        built = b.build(
            rb.read_pieces(md), "Payroll clerk who knows SQL.", title="Payroll Clerk"
        )
        lines = [ln for ln in built.markdown.splitlines() if ln.startswith("- ")]
        assert lines[:2] == [
            "- Wrote SQL reports for the finance team.",
            "- Planned the office move for payroll.",
        ]

    def test_no_skills_in_the_posting_keeps_your_order(self):
        built = b.build(rb.read_pieces(RANKED), "We sell shoes.")
        assert built.notes and "your order is kept" in built.notes[0]
        md = built.markdown
        assert md.index("Ordered laptops") < md.index("Moved 300 accounts")
        assert "AWS Certified" in md  # nothing to judge it by


PROJECTS_FIRST_TOP = """# Sam Reed
sam@example.com

## SUMMARY
Builder of things.

## PROJECTS
**Bus Times** | 2024 – 2024
"""
PROJECTS_FIRST_MID = """

## EXPERIENCE
**Developer** · Wingtip Toys | 2022 – Present
"""
PROJECTS_FIRST_END = """

## EDUCATION
**B.S. Physics** · Lakeside University | 2016 – 2020
"""


class TestProjects:
    """Projects are ranked on their own, never counted as the newest jobs."""

    MD = (
        PROJECTS_FIRST_TOP
        + "\n".join(f"- Added bus feature number {i}." for i in range(6))
        + PROJECTS_FIRST_MID
        + "\n".join(f"- Shipped release number {i}." for i in range(9))
        + PROJECTS_FIRST_END
    )

    def test_a_project_first_doesnt_make_the_newest_job_older(self):
        built = b.build(rb.read_pieces(self.MD), "Python developer")
        assert built.markdown.count("Shipped release") == b.ROLE_CAPS[0]
        assert built.markdown.count("Added bus feature") == b.PROJECT_CAPS[0]

    def test_a_project_bullet_is_never_kept_as_a_newest_job(self):
        built = b.build(rb.read_pieces(self.MD), "Python developer")
        assert not any(
            p.reason == "Kept: one of your newest jobs." and "bus feature" in p.text
            for p in built.picks
        )


class TestChoices:
    def test_off_in_your_pieces_stays_off(self):
        pieces = rb.read_pieces(RANKED)
        moved = next(p for p in pieces if p.text.startswith("Moved 300"))
        moved.default_on = False
        built = b.build(pieces, POSTING)
        assert "Moved 300" not in built.markdown
        assert _by_text(built, "Moved 300").reason == "Off in your résumé pieces."

    def test_the_sheet_turns_pieces_on_and_off(self):
        pieces = rb.read_pieces(RANKED)
        h = {p.text[:12]: p.text_hash for p in pieces}
        built = b.build(
            pieces,
            POSTING,
            choices=b.Choices(on={h["Moved 300 ac"]: False, h["AWS Certifie"]: True}),
        )
        assert "Moved 300" not in built.markdown
        assert "AWS Certified" in built.markdown
        assert _by_text(built, "Moved 300").user_set

    def test_the_sheet_order_wins(self):
        pieces = rb.read_pieces(RANKED)
        order = [
            p.text_hash
            for p in reversed(pieces)
            if p.kind == "bullet" and "Northwind" not in p.text
        ]
        built = b.build(pieces, POSTING, choices=b.Choices(order=order))
        md = built.markdown
        assert md.index("Wrote SQL") < md.index("Moved 300") < md.index("Ordered")
        assert md.index("Fixed printers") < md.index("Answered the phones")

    def test_facts_cant_be_turned_off(self):
        pieces = rb.read_pieces(RANKED)
        role = next(p for p in pieces if p.kind == "role")
        built = b.build(pieces, POSTING, choices=b.Choices(on={role.text_hash: False}))
        assert role.text in built.markdown


# --------------------------------------------------------------------------- #
# The page budget
# --------------------------------------------------------------------------- #
def _long_resume(jobs: int = 8, per_job: int = 9) -> str:
    out = [
        "# Robin Hale",
        "> Data Engineer",
        "Brookfield, WI · 555-010-4000 · robin@example.com",
        "",
        "## SUMMARY",
        "Data engineer who builds Python and SQL pipelines that teams trust.",
        "",
        "## SKILLS",
        "**Languages:** Python, SQL, Java, Go",
        "**Data:** Airflow, Spark, Kafka, Snowflake",
        "",
        "## EXPERIENCE",
    ]
    for j in range(jobs):
        out.append(f"**Data Engineer {j + 1}** · Company Number {j + 1} | 20{20 - j}")
        for i in range(per_job):
            skill = ["Python", "SQL", "Excel", "Spark", "Kafka"][(i + j) % 5]
            out.append(
                f"- Worked on pipeline {i} for team {j}, using {skill} to move "
                "and check the daily data so the reports came out right, and "
                "wrote down every step so the next person on call could follow."
            )
    out += [
        "",
        "## EDUCATION",
        "**B.S. Statistics** · Lakeside University | 2010 – 2014",
    ]
    return "\n".join(out) + "\n"


class TestBudget:
    @pytest.fixture(autouse=True)
    def no_caps(self, monkeypatch):
        # The page budget on its own (the caps alone would already fit).
        monkeypatch.setattr(b, "ROLE_CAPS", (99,))

    def test_a_long_master_is_cut_to_two_pages(self):
        pieces = rb.read_pieces(_long_resume())
        assert page_count(rb.assemble(pieces)) > 2
        built = b.build(pieces, "We need Python and SQL.", title="Data Engineer")
        assert built.pages <= 2
        assert page_count(built.markdown) == built.pages
        cut = [p for p in built.picks if p.reason.startswith("Left out to keep")]
        assert cut
        # The newest jobs keep at least one bullet each; every job header stays.
        for j in range(b.KEEP_ONE_FOR):
            assert f"pipeline 0 for team {j}," in built.markdown or any(
                f"for team {j}," in ln
                for ln in built.markdown.splitlines()
                if ln.startswith("- ")
            )
        for j in range(8):
            assert f"**Data Engineer {j + 1}** · Company Number {j + 1}" in (
                built.markdown
            )

    def test_matched_bullets_outlast_unmatched_ones(self):
        built = b.build(rb.read_pieces(_long_resume()), "We need Python and SQL.")
        cut = [p for p in built.picks if p.reason.startswith("Left out to keep")]
        kept = [p for p in built.picks if p.kind == "bullet" and p.on]
        assert max(p.score for p in cut) <= min(p.score for p in kept)

    def test_render_smoke(self):
        built = b.build(rb.read_pieces(NEW_LAYOUT), POSTING)
        pdf = built.pdf
        assert pdf.startswith(b"%PDF-") and len(pdf) > 1000


# --------------------------------------------------------------------------- #
# Nothing invented
# --------------------------------------------------------------------------- #
class TestNoInvention:
    def test_a_line_not_in_the_pieces_fails(self):
        pieces = rb.read_pieces(RANKED)
        built = b.build(pieces, POSTING)
        with pytest.raises(b.Invented):
            b.check_no_invention(
                built.markdown + "- Led a team of 50 engineers.\n", pieces
            )

    def test_a_changed_fact_fails(self):
        pieces = rb.read_pieces(RANKED)
        md = b.build(pieces, POSTING).markdown.replace("Mar 2022", "Mar 2020")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, pieces)

    def test_a_dropped_fact_fails(self):
        pieces = rb.read_pieces(RANKED)
        md = b.build(pieces, POSTING).markdown
        md = md.replace("**A.S. Information Technology** · Lakeside College", "")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, pieces)

    def test_a_skills_row_with_a_new_item_fails(self):
        pieces = rb.read_pieces(RANKED)
        md = b.build(pieces, POSTING).markdown.replace("AWS, Terraform", "AWS, Go")
        md = md.replace("Terraform, AWS", "Terraform, AWS, Kubernetes")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, pieces)

    def test_a_reordered_skills_row_passes(self):
        pieces = rb.read_pieces(RANKED)
        md = rb.assemble(pieces).replace(
            "**Tools:** Excel, Jira, SQL, Active Directory",
            "**Tools:** Jira, Active Directory, Excel, SQL",
        )
        b.check_no_invention(md, pieces)

    @pytest.mark.parametrize("text", [NEW_LAYOUT, OPENERS_LAYOUT, RANKED])
    def test_the_master_itself_passes(self, text):
        pieces = rb.read_pieces(text)
        b.check_no_invention(rb.assemble(pieces), pieces)

    def test_a_plain_text_master(self):
        pieces = rb.read_pieces(PLAIN)
        built = b.build(pieces, POSTING)
        b.check_no_invention(built.markdown, pieces)


# Pools for generated résumés (invented).
_SKILLS = [
    "Python",
    "SQL",
    "Excel",
    "Active Directory",
    "Kubernetes",
    "Terraform",
    "AWS",
    "React",
    "Jira",
    "PowerShell",
    "Tableau",
    "Docker",
]
_VERBS = ["Built", "Ran", "Fixed", "Moved", "Cut", "Wrote", "Trained", "Kept"]
_THINGS = ["reports", "the help desk", "pipelines", "dashboards", "accounts", "tests"]
_COMPANIES = ["Northwind Labs", "Contoso Retail", "Fabrikam Foods", "Wingtip Toys"]


def _generated(rng: random.Random) -> str:
    out = ["# Taylor Brook", "> Analyst", "Hillview, KS · taylor@example.com", ""]
    out.append("## SUMMARY")
    listed = rng.random() < 0.4
    for _ in range(rng.randint(1, 3)):
        line = f"Analyst who uses {rng.choice(_SKILLS)} and {rng.choice(_SKILLS)}."
        out.append(f"- {line}" if listed else line)
    out += ["", "## SKILLS"]
    for label in rng.sample(["Tools", "Cloud", "Data", "Languages"], rng.randint(1, 3)):
        items = rng.sample(_SKILLS, rng.randint(2, 5))
        out.append(f"**{label}:** {', '.join(items)}")
    out += ["", "## EXPERIENCE"]
    for j in range(rng.randint(1, 5)):
        company = _COMPANIES[j % len(_COMPANIES)]
        out.append(f"**Analyst {j + 1}** · {company} | {2024 - 2 * j} – {2025 - 2 * j}")
        for g in range(rng.choice([0, 0, 2])):
            out.append(f"### Area {g + 1}")
            for i in range(rng.randint(1, 3)):
                out.append(f"- {rng.choice(_VERBS)} {rng.choice(_THINGS)} {j}.{g}.{i}.")
        for i in range(rng.randint(0, 8)):
            skill = rng.choice(_SKILLS + ["", ""])
            tail = f" with {skill}" if skill else ""
            out.append(f"- {rng.choice(_VERBS)} {rng.choice(_THINGS)}{tail} ({j}.{i}).")
    out += ["", "## EDUCATION", "**B.A. History** · Lakeside College | 2010 – 2014"]
    if rng.random() < 0.7:
        out += ["", "## CERTIFICATIONS"]
        for c in rng.sample(_SKILLS, rng.randint(1, 3)):
            out.append(f"- {c} Certified Associate")
        out.append("- First Aid Certificate")
        if rng.random() < 0.5:
            out.append("Authorized to work in the US.")
    return "\n".join(out) + "\n"


def _allowed_lines(pieces) -> tuple[set[str], set[tuple[str, frozenset]]]:
    """What the test itself accepts: piece lines, headings, header lines, and
    skills rows by label and item set."""
    lines, rows = {""}, set()
    for p in pieces:
        if p.kind == "header":
            lines.update(p.text.splitlines())
            continue
        lines.add(f"{p.prefix}{p.text}")
        lines.add(f"## {p.section}")
        if p.kind == "skills_row":
            label, items = p.text.split(":**", 1)
            rows.add((label, frozenset(i.strip() for i in items.split(","))))
    return lines, rows


class TestProperty:
    @pytest.mark.parametrize("seed", range(60))
    def test_every_line_is_yours_and_facts_hold(self, seed):
        rng = random.Random(seed)
        pieces = rb.read_pieces(_generated(rng))
        posting = " ".join(rng.sample(_SKILLS, rng.randint(0, 6))) + " role"
        choosable = [p for p in pieces if p.kind in b.CHOOSABLE and not p.locked]
        auto = rng.random() < 0.5
        choices = b.Choices()
        if not auto and choosable:
            for p in rng.sample(choosable, rng.randint(1, len(choosable))):
                choices.on[p.text_hash] = rng.random() < 0.5
            order = [p.text_hash for p in choosable]
            rng.shuffle(order)
            choices.order = order
        built = b.build(pieces, posting, title="Analyst", choices=choices)

        b.check_no_invention(built.markdown, pieces)  # what save relies on
        lines, rows = _allowed_lines(pieces)
        for ln in built.markdown.splitlines():
            if ln in lines:
                continue
            label, items = ln.split(":**", 1)
            assert (label, frozenset(i.strip() for i in items.split(","))) in rows, ln
        for p in pieces:
            if p.locked or p.kind in ("header", "role", "education"):
                assert p.text in built.markdown
        for pick in built.picks:
            if pick.kind in b.CHOOSABLE and pick.hash in choices.on:
                assert pick.on is choices.on[pick.hash]
        if auto:
            assert built.after.score >= built.before.score
            assert built.pages <= b.PAGE_BUDGET

    def test_built_beats_or_matches_the_master_on_many_postings(self):
        rng = random.Random(4711)
        better_or_same = 0
        for _ in range(40):
            pieces = rb.read_pieces(_generated(rng))
            posting = " ".join(rng.sample(_SKILLS, 4))
            built = b.build(pieces, posting)
            master = match.match_resume(plain(rb.assemble(pieces)), posting)
            better_or_same += built.after.score >= master.score
        assert better_or_same == 40


def test_file_name_is_the_job():
    assert b.file_name("Jordan Vale", "Platform Engineer") == (
        "Jordan Vale - Platform Engineer Résumé.pdf"
    )
    assert b.file_name("", "Help/Desk <Tech>") == "HelpDesk Tech Résumé.pdf"
    assert b.file_name("", "") == "Résumé.pdf"


# --------------------------------------------------------------------------- #
# The API
# --------------------------------------------------------------------------- #
async def _setup(
    db: AsyncSession, user: User, master: str = RANKED, description: str = POSTING
) -> SavedJob:
    db.add(
        Resume(
            user_id=user.id,
            filename="master.pdf",
            mime_type="application/pdf",
            file_size_bytes=len(master),
            extracted_text=master,
            is_active=True,
            is_master=True,
        )
    )
    listing = JobListing(
        id=uuid.uuid4(),
        external_id=f"x_{uuid.uuid4().hex[:8]}",
        source="manual",
        title="IT Support Specialist",
        company="Tailspin Clinics",
        location="Remote",
        description=description,
        apply_url="https://jobs.example.com/1",
        content_hash=uuid.uuid4().hex,
        title_normalized="it support specialist",
        company_normalized="tailspin clinics",
    )
    db.add(listing)
    await db.flush()
    sj = SavedJob(user_id=user.id, job_listing_id=listing.id)
    db.add(sj)
    await db.commit()
    return sj


def _url(sj: SavedJob, approve: bool = False) -> str:
    return f"/v1/saved-jobs/{sj.id}/resume/build" + ("/approve" if approve else "")


class TestApi:
    async def test_preview(self, client: AsyncClient, db_session, test_user):
        sj = await _setup(db_session, test_user)
        res = await client.post(_url(sj), json={})
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["markdown"].startswith("# Quinn Harlow")
        assert body["pdf_base64"].startswith("JVBERi")  # "%PDF"
        assert body["after"]["score"] >= body["before"]["score"]
        assert body["file_name"] == "IT Support Specialist Résumé.pdf"
        assert body["layout_problem"] == ""
        assert {g["title"] for g in body["groups"]} >= {
            "Summary",
            "Systems Administrator · Northwind Labs",
        }
        moved = next(p for p in body["picks"] if p["text"].startswith("Moved 300"))
        assert moved["on"] and moved["choosable"]
        assert moved["reason"] == "Picked: shows Active Directory."

    async def test_choices_in_the_body(self, client, db_session, test_user):
        sj = await _setup(db_session, test_user)
        first = (await client.post(_url(sj))).json()
        moved = next(p for p in first["picks"] if p["text"].startswith("Moved 300"))
        res = await client.post(_url(sj), json={"on": {moved["hash"]: False}})
        assert "Moved 300" not in res.json()["markdown"]

    async def test_approve_sets_the_jobs_resume(self, client, db_session, test_user):
        db_session.add(
            ApplicationProfile(
                user_id=test_user.id, first_name="Quinn", last_name="Harlow"
            )
        )
        sj = await _setup(db_session, test_user)
        res = await client.post(_url(sj, approve=True), json={})
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["filename"] == "Quinn Harlow - IT Support Specialist Résumé.pdf"
        await db_session.refresh(sj)
        assert str(sj.resume_id) == body["resume_id"]
        doc = await db_session.get(GeneratedDocument, uuid.UUID(body["document_id"]))
        assert doc.model_used == "builder" and doc.document_type == "resume"
        assert doc.job_listing_id == sj.job_listing_id
        resume = await db_session.get(Resume, sj.resume_id)
        assert resume.file_data.startswith(b"%PDF-")
        assert "Moved 300 accounts" in resume.extracted_text

        # Approving again (with a change) updates the same résumé.
        moved = next(
            p
            for p in (await client.post(_url(sj))).json()["picks"]
            if p["text"].startswith("Moved 300")
        )
        again = await client.post(
            _url(sj, approve=True), json={"on": {moved["hash"]: False}}
        )
        assert again.json()["resume_id"] == body["resume_id"]
        assert again.json()["document_id"] == body["document_id"]
        await db_session.refresh(doc)
        assert "Moved 300" not in doc.content
        docs = await db_session.scalars(
            select(GeneratedDocument).where(GeneratedDocument.model_used == "builder")
        )
        assert len(list(docs)) == 1

    async def test_a_changed_master_is_read_again_first(
        self, client, db_session, test_user
    ):
        sj = await _setup(db_session, test_user)
        assert "Cloud Engineer" not in (await client.post(_url(sj))).json()["markdown"]
        old = await db_session.scalar(
            select(Resume).where(Resume.user_id == test_user.id)
        )
        old.is_master = old.is_active = False
        newer = RANKED.replace(
            "## EXPERIENCE\n",
            "## EXPERIENCE\n**Cloud Engineer** · Fabrikam Foods | Jan 2025 – Present\n"
            "- Moved the SQL servers to the cloud.\n",
        )
        new = Resume(
            user_id=test_user.id,
            filename="master2.pdf",
            mime_type="application/pdf",
            file_size_bytes=len(newer),
            extracted_text=newer,
            is_active=True,
            is_master=True,
        )
        db_session.add(new)
        await db_session.commit()
        body = (await client.post(_url(sj))).json()
        assert "**Cloud Engineer** · Fabrikam Foods" in body["markdown"]
        res = await client.post(_url(sj, approve=True))
        doc = await db_session.get(
            GeneratedDocument, uuid.UUID(res.json()["document_id"])
        )
        assert doc.resume_id == new.id
        assert "Cloud Engineer" in doc.content

    async def test_someone_elses_job(self, client, db_session):
        other = await create_user(db_session, email="other@example.com", name="Other")
        sj = await _setup(db_session, other)
        assert (await client.post(_url(sj))).status_code == 404
        assert (await client.post(_url(sj, approve=True))).status_code == 404

    async def test_no_master(self, client, db_session, test_user):
        listing = JobListing(
            id=uuid.uuid4(),
            external_id="x_nomaster",
            source="manual",
            title="Clerk",
            company="Wingtip Toys",
            location="Remote",
            apply_url="https://jobs.example.com/2",
            content_hash=uuid.uuid4().hex,
            title_normalized="clerk",
            company_normalized="wingtip toys",
        )
        db_session.add(listing)
        await db_session.flush()
        sj = SavedJob(user_id=test_user.id, job_listing_id=listing.id)
        db_session.add(sj)
        await db_session.commit()
        res = await client.post(_url(sj))
        assert res.status_code == 400
        assert "master résumé" in res.json()["detail"]

    async def test_too_short_to_approve(self, client, db_session, test_user):
        tiny = "# Lee Fox\nlee@example.com\n\n## SKILLS\n- SQL\n\n## EDUCATION\nGED\n"
        sj = await _setup(db_session, test_user, master=tiny)
        preview = (await client.post(_url(sj))).json()
        assert preview["layout_problem"]
        res = await client.post(_url(sj, approve=True))
        assert res.status_code == 422
        await db_session.refresh(sj)
        assert sj.resume_id is None

    async def test_invented_line_is_never_saved(
        self, client, db_session, test_user, monkeypatch
    ):
        sj = await _setup(db_session, test_user)

        def broken(*a, **kw):
            raise b.Invented("x")

        monkeypatch.setattr(b, "build", broken)
        res = await client.post(_url(sj, approve=True))
        assert res.status_code == 422
        await db_session.refresh(sj)
        assert sj.resume_id is None
