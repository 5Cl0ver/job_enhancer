"""Résumé pieces (spec 047 A): the master résumé read into pieces and back.

Reading then assembling gives the master's lines in the same order (several
résumé shapes, Markdown and plain text); reading again never adds copies and
keeps the user's edits; facts are locked through the API. Invented people,
companies and schools throughout.
"""

import re
import sqlite3
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.resume import Resume
from app.models.resume_block import ResumeBlock
from app.models.user import User
from app.services import resume_blocks as rb
from app.services.users import create_user
from tests.test_migration_email_sync import _alembic, _ok

# --------------------------------------------------------------------------- #
# Résumé shapes (invented)
# --------------------------------------------------------------------------- #
NEW_LAYOUT = """# Jordan Vale
> Platform Engineer
Springfield, IL · 555-010-2000 · jordan@example.com

## SUMMARY
Platform engineer who ships Python services and keeps Kubernetes clusters calm.

## SKILLS
**Languages:** Python, SQL, Go
**Cloud:** AWS, Kubernetes, Terraform

## EXPERIENCE
**Senior Platform Engineer** · Northwind Labs | Sep 2022 – Present
### Cloud
- Moved 40 services to Kubernetes on AWS with Terraform.
- Cut deploy time 60% with GitHub Actions.
### Support
- Ran the on-call rotation for six teams.
**Support Engineer** · Contoso Retail | 2019 – 2022
- Wrote SQL reports for the support team.

## EDUCATION
**B.S. Computer Science** · Lakeside University | 2015 – 2019

## CERTIFICATIONS
- AWS Certified Solutions Architect
Authorized to work in the US; no sponsorship needed.
"""

# The older layout: "**Company** | *Title* | dates", "* " bullets, projects.
OLD_LAYOUT = """# Casey Morrow
casey@example.com | 555-010-3000 | Riverton, OR

## PROFESSIONAL SUMMARY
Data analyst turning messy spreadsheets into clear dashboards.

## WORK EXPERIENCE

**Fabrikam Foods** | *Data Analyst* | Jan 2021 – Present
* Built Tableau dashboards used by 30 store managers.
* Automated weekly reports with Python and pandas.

**Fabrikam Foods** | *Analyst Intern* | 2020 – 2020
* Cleaned sales data in Excel.

## PROJECTS
**Bus Times** | 2023 – 2023
- A small React app showing live bus arrivals.

## EDUCATION
**B.A. Economics** | Riverton College | 2016 – 2020
- Dean's list, four terms

---
"""

# Openers as a list, core-area boxes, a repeated bullet under two jobs.
OPENERS_LAYOUT = """# Riley Stone
> IT Support Specialist
Lakeview, MN · riley@example.com

## SUMMARY
- Help-desk specialist with five years of Active Directory and Windows support.
- Friendly troubleshooter who documents every fix.

## CORE AREAS
### Support
Tickets, Windows, printers

## EXPERIENCE
**IT Support Specialist** · Tailspin Clinics | Mar 2021 – Present
- Reset accounts in Active Directory.
- Kept the ticket queue under 20.
**Help Desk Technician** · Wingtip Toys | 2018 – 2021
- Kept the ticket queue under 20.
"""

PLAIN = """Jordan Vale
Springfield, IL | 555-010-2000 | jordan@example.com
SUMMARY
Platform engineer who ships Python services and
keeps Kubernetes clusters calm.
EXPERIENCE
Senior Platform Engineer
Northwind Labs | Sep 2022 - Present
• Moved 40 services to Kubernetes on AWS with Terraform and
cut costs by a third.
• Cut deploy time 60% with GitHub Actions.
Contoso Retail | Support Engineer | 2019 - 2022
• Wrote SQL reports for the support team.
EDUCATION
B.S. Computer Science, Lakeside University, 2019
SKILLS
Languages: Python, SQL, Go
CERTIFICATIONS
AWS Certified Solutions Architect
"""
PLAIN_HISTORY = {
    "work": [
        {"title": "Senior Platform Engineer", "company": "Northwind Labs"},
        {"title": "Support Engineer", "company": "Contoso Retail"},
    ]
}

# "Title  dates" with the company on the line under it; no history read yet.
PLAIN_TITLE_FIRST = """Avery Quill
avery@example.com
Experience
Warehouse Lead    Jun 2020 - Present
Adventure Works
- Trained 12 new hires on the scanners.
- Kept inventory counts 99% right.
Education
High School Diploma, Pinecrest High School, 2015
"""


def _lines(text: str) -> list[str]:
    """Non-empty lines, list marks made the same, rules dropped."""
    out = []
    for ln in text.splitlines():
        s = ln.strip()
        if not s or re.fullmatch(r"[-*_ ]{3,}", s):
            continue
        out.append(re.sub(r"^[*•]\s+", "- ", s))
    return out


# --------------------------------------------------------------------------- #
# Reading and assembling (pure)
# --------------------------------------------------------------------------- #
class TestRoundTrip:
    @pytest.mark.parametrize("text", [NEW_LAYOUT, OLD_LAYOUT, OPENERS_LAYOUT])
    def test_markdown_comes_back_line_for_line(self, text):
        assert rb.is_markdown(text)
        assert _lines(rb.assemble(rb.read_pieces(text))) == _lines(text)

    @pytest.mark.parametrize("text", [NEW_LAYOUT, OLD_LAYOUT, OPENERS_LAYOUT])
    def test_reading_the_assembled_résumé_gives_the_same_pieces(self, text):
        first = rb.read_pieces(text)
        again = rb.read_pieces(rb.assemble(first))
        assert [p.text_hash for p in again] == [p.text_hash for p in first]

    def test_plain_text_keeps_the_order_and_joins_wrapped_lines(self):
        pieces = rb.read_pieces(PLAIN, PLAIN_HISTORY)
        assert not rb.is_markdown(PLAIN)
        assert [(p.kind, p.section) for p in pieces] == [
            ("header", ""),
            ("opener", "SUMMARY"),
            ("role", "EXPERIENCE"),
            ("bullet", "EXPERIENCE"),
            ("bullet", "EXPERIENCE"),
            ("role", "EXPERIENCE"),
            ("bullet", "EXPERIENCE"),
            ("education", "EDUCATION"),
            ("skills_row", "SKILLS"),
            ("cert", "CERTIFICATIONS"),
        ]
        assert pieces[0].text.startswith("# Jordan Vale\n")
        assert pieces[1].text == (
            "Platform engineer who ships Python services and keeps Kubernetes "
            "clusters calm."
        )
        # "Title" over "Company | dates" is one job header.
        assert pieces[2].text == (
            "Senior Platform Engineer | Northwind Labs | Sep 2022 - Present"
        )
        assert pieces[3].text.endswith("with Terraform and cut costs by a third.")
        assert pieces[8].text == "**Languages:** Python, SQL, Go"
        # Bullets belong to their own job.
        assert pieces[3].role_ref == pieces[4].role_ref == pieces[2].text_hash
        assert pieces[6].role_ref == pieces[5].text_hash

    def test_plain_text_assembles_into_the_résumé_layout(self):
        md = rb.assemble(rb.read_pieces(PLAIN, PLAIN_HISTORY))
        assert md.startswith("# Jordan Vale\n")
        assert "## EXPERIENCE" in md
        lines = _lines(md)
        order = [
            "Senior Platform Engineer | Northwind Labs | Sep 2022 - Present",
            "- Cut deploy time 60% with GitHub Actions.",
            "Contoso Retail | Support Engineer | 2019 - 2022",
            "- Wrote SQL reports for the support team.",
        ]
        assert [lines.index(x) for x in order] == sorted(lines.index(x) for x in order)
        # The assembled Markdown reads back as the same pieces.
        again = rb.read_pieces(md)
        assert [p.kind for p in again] == [
            p.kind for p in rb.read_pieces(PLAIN, PLAIN_HISTORY)
        ]

    def test_company_under_the_title_line_joins_the_job_header(self):
        pieces = rb.read_pieces(PLAIN_TITLE_FIRST)
        roles = [p for p in pieces if p.kind == "role"]
        assert [r.text for r in roles] == [
            "Warehouse Lead    Jun 2020 - Present | Adventure Works"
        ]
        bullets = [p for p in pieces if p.kind == "bullet"]
        assert len(bullets) == 2
        assert all(b.role_ref == roles[0].text_hash for b in bullets)

    def test_empty_text_has_no_pieces(self):
        assert rb.read_pieces("") == []
        assert rb.assemble([]) == ""


class TestLockedAndTags:
    def test_facts_are_locked_the_rest_is_not(self):
        pieces = rb.read_pieces(NEW_LAYOUT)
        locked = {p.kind for p in pieces if p.locked}
        assert locked == {"header", "role", "education", "cert"}
        auth = [p for p in pieces if "Authorized to work" in p.text]
        assert auth and auth[0].locked
        aws = [p for p in pieces if p.text.startswith("AWS Certified")]
        assert not aws[0].locked  # a certification can be left out
        assert not any(p.locked for p in pieces if p.kind in ("bullet", "opener"))

    def test_education_bullets_are_facts_too(self):
        pieces = rb.read_pieces(OLD_LAYOUT)
        deans = next(p for p in pieces if "Dean's list" in p.text)
        assert deans.kind == "bullet" and deans.locked

    def test_bullets_are_tagged_with_their_skills(self):
        pieces = rb.read_pieces(NEW_LAYOUT)
        moved = next(p for p in pieces if p.text.startswith("Moved 40"))
        assert {"kubernetes", "aws", "terraform"} <= set(moved.tags)
        role = next(p for p in pieces if p.kind == "role")
        assert role.tags == []  # only bullets, openers and projects carry skills

    def test_the_same_line_twice_is_two_pieces(self):
        pieces = rb.read_pieces(OPENERS_LAYOUT)
        twice = [p for p in pieces if p.text == "Kept the ticket queue under 20."]
        assert len(twice) == 2
        assert twice[0].text_hash != twice[1].text_hash
        assert twice[0].role_ref != twice[1].role_ref

    def test_summary_list_lines_are_openers(self):
        pieces = rb.read_pieces(OPENERS_LAYOUT)
        openers = [p for p in pieces if p.kind == "opener"]
        assert len(openers) == 2 and all(p.prefix == "- " for p in openers)
        assert "active directory" in openers[0].tags


class TestTagsAndText:
    def test_clean_tags(self):
        assert rb.clean_tags([" Python ", "python", "SQL", ""]) == ["Python", "SQL"]
        with pytest.raises(ValueError):
            rb.clean_tags(["x" * 41])
        with pytest.raises(ValueError):
            rb.clean_tags([f"skill {i}" for i in range(21)])


# --------------------------------------------------------------------------- #
# The database
# --------------------------------------------------------------------------- #
async def _master(
    db: AsyncSession, user: User, text: str, *, history=None, name="master.pdf"
) -> Resume:
    r = Resume(
        user_id=user.id,
        filename=name,
        mime_type="application/pdf",
        file_size_bytes=len(text),
        extracted_text=text,
        parsed_history=history,
        is_active=True,
        is_master=True,
    )
    db.add(r)
    await db.commit()
    return r


async def _blocks(db: AsyncSession, user: User) -> list[ResumeBlock]:
    return await rb.list_blocks(db, user.id)


class TestImport:
    async def test_reading_twice_adds_nothing(self, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        first = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        again = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        assert first.added == len(rb.read_pieces(NEW_LAYOUT))
        assert (again.added, again.removed) == (0, 0)
        assert again.kept == first.added
        assert len(await _blocks(db_session, test_user)) == first.added

    async def test_edits_tags_and_off_are_kept(self, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        bullet = next(
            b
            for b in await _blocks(db_session, test_user)
            if b.text.startswith("Cut deploy")
        )
        bullet.text = "Cut deploy time by 60% using GitHub Actions."
        bullet.tags = ["GitHub Actions", "ci/cd"]
        bullet.default_on = False
        await db_session.commit()

        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        rows = await _blocks(db_session, test_user)
        same = [b for b in rows if b.id == bullet.id]
        assert same and same[0].text == "Cut deploy time by 60% using GitHub Actions."
        assert same[0].tags == ["GitHub Actions", "ci/cd"]
        assert same[0].default_on is False
        assert not any(b.text.startswith("Cut deploy time 60%") for b in rows)

    async def test_a_changed_master_adds_and_removes_lines(self, db_session, test_user):
        master = await _master(db_session, test_user, NEW_LAYOUT)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        master.extracted_text = NEW_LAYOUT.replace(
            "- Ran the on-call rotation for six teams.\n",
            "- Wrote the incident playbook.\n",
        )
        await db_session.commit()
        result = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        assert (result.added, result.removed) == (1, 1)
        texts = [b.text for b in rb.ordered(await _blocks(db_session, test_user))]
        assert "Wrote the incident playbook." in texts
        assert "Ran the on-call rotation for six teams." not in texts
        # In the old one's place, under its own job.
        assert texts.index("Wrote the incident playbook.") < texts.index(
            "**Support Engineer** · Contoso Retail | 2019 – 2022"
        )

    async def test_two_reads_at_once_never_store_a_copy(
        self, db_session, test_user, monkeypatch
    ):
        await _master(db_session, test_user, NEW_LAYOUT)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        bullet = next(
            b
            for b in await _blocks(db_session, test_user)
            if b.text.startswith("Cut deploy")
        )
        bullet.text, bullet.edited = "Cut deploy time by 60%.", True
        await db_session.commit()

        # A second read that started before the first one stored anything.
        real = rb.list_blocks
        calls = {"n": 0}

        async def nothing_yet(db, user_id):
            calls["n"] += 1
            return [] if calls["n"] == 1 else await real(db, user_id)

        monkeypatch.setattr(rb, "list_blocks", nothing_yet)
        result = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        monkeypatch.setattr(rb, "list_blocks", real)
        assert result.added == 0  # every insert was skipped
        rows = await _blocks(db_session, test_user)
        assert len(rows) == len(rb.read_pieces(NEW_LAYOUT))
        assert [b.text for b in rows if b.id == bullet.id] == [
            "Cut deploy time by 60%."
        ]

    async def test_your_order_survives_a_new_read(self, db_session, test_user):
        master = await _master(db_session, test_user, NEW_LAYOUT)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        rows = await _blocks(db_session, test_user)
        moved = next(b for b in rows if b.text.startswith("Moved 40"))
        assert rb.move(rows, moved, "down")
        await db_session.commit()
        master.extracted_text = NEW_LAYOUT.replace(
            "- Cut deploy time 60% with GitHub Actions.\n",
            "- Cut deploy time 60% with GitHub Actions.\n- Added canary releases.\n",
        )
        await db_session.commit()
        result = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        assert (result.added, result.removed) == (1, 0)
        texts = [b.text for b in rb.ordered(await _blocks(db_session, test_user))]
        i = texts.index("Cut deploy time 60% with GitHub Actions.")
        # Still moved; the new line sits right after its master neighbour.
        assert texts[i : i + 3] == [
            "Cut deploy time 60% with GitHub Actions.",
            "Added canary releases.",
            "Moved 40 services to Kubernetes on AWS with Terraform.",
        ]

    async def test_an_edited_piece_whose_line_left_is_kept_aside(
        self, db_session, test_user
    ):
        master = await _master(db_session, test_user, NEW_LAYOUT)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        rows = await _blocks(db_session, test_user)
        oncall = next(b for b in rows if b.text.startswith("Ran the on-call"))
        oncall.tags, oncall.edited = ["incident response"], True
        master.extracted_text = NEW_LAYOUT.replace(
            "- Ran the on-call rotation for six teams.\n", ""
        ).replace("- Wrote SQL reports for the support team.\n", "")
        await db_session.commit()
        result = await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        assert (result.removed, result.set_aside) == (1, 1)
        rows = await _blocks(db_session, test_user)
        aside = [b for b in rows if not b.in_master]
        assert [b.id for b in aside] == [oncall.id]
        assert not any(b.text.startswith("Wrote SQL") for b in rows)

    async def test_no_master_says_so(self, db_session, test_user):
        with pytest.raises(rb.NoMaster):
            await rb.import_master(db_session, test_user.id)

    async def test_plain_master_uses_its_history(self, db_session, test_user):
        await _master(db_session, test_user, PLAIN, history=PLAIN_HISTORY)
        await rb.import_master(db_session, test_user.id)
        await db_session.commit()
        kinds = [b.kind for b in await _blocks(db_session, test_user)]
        assert kinds.count("role") == 2 and kinds.count("bullet") == 3


# --------------------------------------------------------------------------- #
# The API
# --------------------------------------------------------------------------- #
async def _get(client: AsyncClient) -> dict:
    res = await client.get("/v1/resume-pieces")
    assert res.status_code == 200, res.text
    return res.json()


def _piece(body: dict, start: str) -> dict:
    return next(p for p in body["pieces"] if p["text"].startswith(start))


class TestApi:
    async def test_no_master_yet(self, client):
        body = await _get(client)
        assert body == {"master": None, "stale": False, "pieces": [], "result": None}
        res = await client.post("/v1/resume-pieces/import")
        assert res.status_code == 400
        assert "master résumé" in res.json()["detail"]

    async def test_first_look_reads_the_master(self, client, db_session, test_user):
        master = await _master(db_session, test_user, NEW_LAYOUT)
        body = await _get(client)
        assert body["master"] == {"id": str(master.id), "filename": "master.pdf"}
        assert body["stale"] is False
        assert [p["kind"] for p in body["pieces"]][:3] == [
            "header",
            "opener",
            "skills_row",
        ]
        assert len(body["pieces"]) == len(rb.read_pieces(NEW_LAYOUT))

    async def test_locked_pieces_never_change(self, client, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        body = await _get(client)
        for start in ("**Senior Platform", "# Jordan", "**B.S.", "Authorized"):
            piece = _piece(body, start)
            assert piece["locked"] is True
            res = await client.patch(
                f"/v1/resume-pieces/{piece['id']}", json={"text": "Chief Engineer"}
            )
            assert res.status_code == 400
            assert "fact" in res.json()["detail"]
            res = await client.patch(
                f"/v1/resume-pieces/{piece['id']}", json={"default_on": False}
            )
            assert res.status_code == 400
        after = await _get(client)
        assert [p["text"] for p in after["pieces"]] == [
            p["text"] for p in body["pieces"]
        ]

    async def test_edit_tags_and_turn_off_a_bullet(self, client, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        bullet = _piece(await _get(client), "Cut deploy")
        res = await client.patch(
            f"/v1/resume-pieces/{bullet['id']}",
            json={
                "text": "  Cut deploy time 60%   with GitHub Actions and Docker. ",
                "tags": ["github actions", "Docker", "docker"],
                "default_on": False,
            },
        )
        assert res.status_code == 200, res.text
        changed = _piece(res.json(), "Cut deploy")
        assert changed["text"] == "Cut deploy time 60% with GitHub Actions and Docker."
        assert changed["tags"] == ["github actions", "Docker"]
        assert changed["default_on"] is False

    async def test_bad_edits_are_refused(self, client, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        body = await _get(client)
        bullet = _piece(body, "Cut deploy")
        role = _piece(body, "**Senior Platform")
        url = f"/v1/resume-pieces/{bullet['id']}"
        assert (await client.patch(url, json={"text": "   "})).status_code == 400
        assert (await client.patch(url, json={"tags": ["x" * 41]})).status_code == 400
        assert (await client.patch(url, json={"move": "sideways"})).status_code == 422
        res = await client.patch(
            f"/v1/resume-pieces/{role['id']}", json={"tags": ["python"]}
        )
        assert res.status_code == 400
        assert _piece(await _get(client), "Cut deploy") == bullet

    async def test_move_stays_inside_its_job(self, client, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        body = await _get(client)
        moved = _piece(body, "Moved 40")
        res = await client.patch(
            f"/v1/resume-pieces/{moved['id']}", json={"move": "down"}
        )
        texts = [p["text"] for p in res.json()["pieces"]]
        assert texts.index("Cut deploy time 60% with GitHub Actions.") < texts.index(
            "Moved 40 services to Kubernetes on AWS with Terraform."
        )
        # The last line of a job doesn't move into the next job.
        last = _piece(body, "Wrote SQL")
        res = await client.patch(
            f"/v1/resume-pieces/{last['id']}", json={"move": "down"}
        )
        assert [p["text"] for p in res.json()["pieces"]][-4:] == [
            p["text"] for p in body["pieces"]
        ][-4:]

    async def test_someone_elses_piece_is_not_found(self, client, db_session):
        other = await create_user(db_session, email="other@example.com", name="Other")
        await _master(db_session, other, NEW_LAYOUT)
        await rb.import_master(db_session, other.id)
        await db_session.commit()
        theirs = (
            await db_session.scalars(
                select(ResumeBlock).where(ResumeBlock.user_id == other.id)
            )
        ).first()
        res = await client.patch(
            f"/v1/resume-pieces/{theirs.id}", json={"text": "Mine now"}
        )
        assert res.status_code == 404
        res = await client.patch(
            f"/v1/resume-pieces/{uuid.uuid4()}", json={"text": "Mine now"}
        )
        assert res.status_code == 404
        await db_session.refresh(theirs)
        assert theirs.text != "Mine now"

    async def test_a_new_master_is_read_on_the_next_look(
        self, client, db_session, test_user
    ):
        """Spec 050 B: no stale pieces waiting for a button press."""
        old = await _master(db_session, test_user, NEW_LAYOUT)
        await _get(client)
        old.is_master = False
        await db_session.commit()
        # Already read after its upload (else follow_master reads it in).
        await _master(
            db_session,
            test_user,
            OLD_LAYOUT,
            name="new.pdf",
            history={"work": [], "education": []},
        )
        body = await _get(client)
        assert body["stale"] is False
        assert body["pieces"][0]["text"].startswith("# Casey Morrow")

    async def test_set_aside_pieces_wait_for_remove(
        self, client, db_session, test_user
    ):
        master = await _master(db_session, test_user, NEW_LAYOUT)
        oncall = _piece(await _get(client), "Ran the on-call")
        res = await client.patch(
            f"/v1/resume-pieces/{oncall['id']}", json={"tags": ["on-call"]}
        )
        assert _piece(res.json(), "Ran the on-call")["edited"] is True
        # A piece in the master can't be removed, only turned off.
        res = await client.delete(f"/v1/resume-pieces/{oncall['id']}")
        assert res.status_code == 400

        master.extracted_text = NEW_LAYOUT.replace(
            "- Ran the on-call rotation for six teams.\n", ""
        )
        await db_session.commit()
        res = await client.post("/v1/resume-pieces/import")
        body = res.json()
        assert body["result"] == {"added": 0, "kept": 14, "removed": 0, "set_aside": 1}
        aside = _piece(body, "Ran the on-call")
        assert aside["in_master"] is False and aside["tags"] == ["on-call"]
        assert body["stale"] is False

        res = await client.delete(f"/v1/resume-pieces/{aside['id']}")
        assert res.status_code == 200
        assert not any(p["text"].startswith("Ran") for p in res.json()["pieces"])

    async def test_export_has_the_pieces(self, client, db_session, test_user):
        await _master(db_session, test_user, NEW_LAYOUT)
        await _get(client)
        res = await client.get("/v1/users/me/export")
        assert res.status_code == 200
        pieces = res.json()["resume_pieces"]
        assert pieces[0]["kind"] == "header"


# --------------------------------------------------------------------------- #
# The migration (SQLite file + offline Postgres SQL; never a real database)
# --------------------------------------------------------------------------- #
PREV, HEAD = "e9f0a1b2c3d5", "f0a1b2c3d4e6"


def test_migration_round_trip(tmp_path):
    db = tmp_path / "pieces.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE resumes (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO users VALUES ('" + "a" * 32 + "');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(resume_blocks)")}
    assert cols == {
        "id",
        "user_id",
        "source_resume_id",
        "kind",
        "section",
        "prefix",
        "role_ref",
        "text",
        "tags",
        "locked",
        "default_on",
        "edited",
        "in_master",
        "position",
        "text_hash",
        "created_at",
        "updated_at",
    }
    insert = (
        "INSERT INTO resume_blocks (id, user_id, kind, text, tags, text_hash)"
        " VALUES (?, ?, 'bullet', 'Wrote things.', '[]', 'h')"
    )
    con.execute(insert, ("b" * 32, "a" * 32))
    row = con.execute(
        "SELECT section, prefix, locked, default_on, edited, in_master, position"
        " FROM resume_blocks"
    ).fetchone()
    assert row == ("", "", 0, 1, 0, 1, 0)
    # One row per user and piece.
    with pytest.raises(sqlite3.IntegrityError):
        con.execute(insert, ("c" * 32, "a" * 32))
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert con.execute("SELECT count(*) FROM users").fetchone() == (1,)
    con.close()
    assert "resume_blocks" not in tables


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    assert "CREATE TABLE resume_blocks" in up
    assert "ALTER TABLE resume_blocks ENABLE ROW LEVEL SECURITY" in up
    assert "ON DELETE CASCADE" in up
    assert "ON DELETE SET NULL" in up
    assert "uq_resume_blocks_user_hash" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE resume_blocks" in down
