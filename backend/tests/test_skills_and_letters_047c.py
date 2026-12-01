"""Skills I have + cover letters from the user's stories (spec 047 C).

- The skill inventory: asked once, kept, and only "Have it" skills reach a
  built résumé, only as items in one of the user's own skills rows.
- ``check_no_invention`` with those skills: exactly them, nothing else (a
  hard set of hand-made breaks plus a seeded property test).
- The letter builder: the best hook and story for the posting, swaps, the
  company/title tokens, friendly warnings, and Approve setting the job's
  letter (``model_used="builder"``), in place on a second approve.

Invented people, companies and schools throughout.
"""

import random
import re
import sqlite3
import uuid
from pathlib import Path

import pytest
from sqlalchemy import select

from app.models.application_profile import ApplicationProfile
from app.models.generated_document import GeneratedDocument
from app.models.job_listing import JobListing
from app.models.letter_block import LetterBlock
from app.models.saved_job import SavedJob
from app.models.skill_inventory import SkillInventory
from app.services import cover_letters, match
from app.services import letter_builder as lb
from app.services import resume_blocks as rb
from app.services import resume_builder as b
from app.services import skill_inventory as si
from app.services.users import create_user
from tests.test_migration_email_sync import _alembic, _ok
from tests.test_resume_builder_047b import (
    _SKILLS,
    POSTING,
    RANKED,
    _generated,
    _setup,
)

# POSTING names Active Directory, SQL, Kubernetes and Terraform; RANKED shows
# all but Kubernetes.
CLOUD = "**Cloud:** AWS, Terraform"
TOOLS = "**Tools:** Excel, Jira, SQL, Active Directory"


def _pieces():
    return rb.read_pieces(RANKED)


def _master() -> str:
    return rb.assemble(_pieces())


def _swap(md: str, old: str, new: str) -> str:
    assert old in md
    return md.replace(old, new, 1)


# --------------------------------------------------------------------------- #
# The no-invention check, with skills you have
# --------------------------------------------------------------------------- #
class TestNoInventionWithSkills:
    def test_a_have_skill_as_a_row_item_passes(self):
        md = _swap(_master(), CLOUD, f"{CLOUD}, Kubernetes")
        b.check_no_invention(md, _pieces(), have=["kubernetes"])

    def test_any_case_and_other_names_of_the_skill(self):
        b.check_no_invention(
            _swap(_master(), CLOUD, f"{CLOUD}, KUBERNETES"),
            _pieces(),
            have=["kubernetes"],
        )
        b.check_no_invention(
            _swap(_master(), CLOUD, f"{CLOUD}, Postgres"),
            _pieces(),
            have=["postgresql"],
        )

    def test_items_may_move_inside_the_row(self):
        md = _swap(_master(), CLOUD, "**Cloud:** Kubernetes, Terraform, AWS")
        b.check_no_invention(md, _pieces(), have=["kubernetes"])

    def test_without_have_it_fails(self):
        md = _swap(_master(), CLOUD, f"{CLOUD}, Kubernetes")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces())
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces(), have=["docker"])

    @pytest.mark.parametrize(
        "old,new",
        [
            # Another skill than the one you have.
            (CLOUD, f"{CLOUD}, Kubernetes, Docker"),
            (CLOUD, f"{CLOUD}, Docker"),
            # The same skill twice in a row.
            (CLOUD, f"{CLOUD}, Kubernetes, Kubernetes"),
            # More words around it: not the skill itself.
            (CLOUD, f"{CLOUD}, Kubernetes expert"),
            (CLOUD, f"{CLOUD}, Kubernetes (5 years)"),
            # A row item dropped or changed while adding.
            (CLOUD, "**Cloud:** AWS, Kubernetes"),
            (CLOUD, "**Cloud:** AWS Cloud, Terraform, Kubernetes"),
            # A new label, or the row's label changed.
            (CLOUD, f"{CLOUD}\n**Extra:** Kubernetes"),
            (CLOUD, "**Cloud skills:** AWS, Terraform, Kubernetes"),
            # As a bullet, a sentence, or a line of its own.
            ("- Wrote SQL reports", "- Ran Kubernetes clusters.\n- Wrote SQL reports"),
            ("- Wrote SQL reports", "- Kubernetes\n- Wrote SQL reports"),
            (CLOUD, f"{CLOUD}\nKubernetes"),
            # Into a job line or a fact.
            (
                "**Systems Administrator** · Northwind Labs",
                "**Systems Administrator, Kubernetes** · Northwind Labs",
            ),
            # A list mark the row didn't have.
            (CLOUD, f"- {CLOUD}, Kubernetes"),
        ],
    )
    def test_nothing_else_may_appear(self, old, new):
        md = _swap(_master(), old, new)
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces(), have=["kubernetes"])

    def test_once_in_the_whole_resume(self):
        md = _swap(_master(), CLOUD, f"{CLOUD}, Kubernetes")
        md = _swap(md, TOOLS, f"{TOOLS}, Kubernetes")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces(), have=["kubernetes"])
        # Two names of one skill are still the one skill.
        md = _swap(_master(), CLOUD, f"{CLOUD}, Postgres, PostgreSQL")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces(), have=["postgresql"])

    def test_two_have_skills_pass(self):
        md = _swap(_master(), CLOUD, f"{CLOUD}, Kubernetes, Docker")
        b.check_no_invention(md, _pieces(), have=["kubernetes", "docker"])

    def test_facts_still_checked(self):
        md = _swap(_master(), CLOUD, f"{CLOUD}, Kubernetes")
        md = md.replace("Mar 2022 – Present", "Mar 2020 – Present")
        with pytest.raises(b.Invented):
            b.check_no_invention(md, _pieces(), have=["kubernetes"])

    @staticmethod
    def _case(seed: int):
        rng = random.Random(seed)
        pieces = rb.read_pieces(_generated(rng))
        asked = rng.sample(_SKILLS, rng.randint(1, 6))
        posting = " ".join(asked) + " role"
        # Some the posting asks for, some it doesn't.
        have = [
            s.lower()
            for s in rng.sample(asked, rng.randint(0, len(asked)))
            + rng.sample(_SKILLS, rng.randint(0, 3))
        ]
        return rng, pieces, have, b.build(pieces, posting, title="Analyst", have=have)

    def test_property_cases_really_add(self):
        added = sum(bool(self._case(seed)[3].added) for seed in range(40))
        assert added >= 10

    @pytest.mark.parametrize("seed", range(40))
    def test_property_only_have_skills_in_rows(self, seed):
        rng, pieces, have, built = self._case(seed)
        b.check_no_invention(built.markdown, pieces, have=have)

        # Every added item is a skill you have, the posting asks for, and the
        # master doesn't show; added only to a skills row.
        names = {n.casefold() for h in have for n in match.names_of(h)}
        for skill, written in built.added:
            assert written.casefold() in names
            assert skill in built.before.missing
            assert any(
                ln.startswith("**") and written in ln
                for ln in built.markdown.splitlines()
            )
            assert not any(
                ln.startswith("- ") and written in ln and ":**" not in ln
                for ln in built.markdown.splitlines()
            )

        # Slip in one skill you don't have: always caught.
        rows = [ln for ln in built.markdown.splitlines() if ln.startswith("**")]
        if rows:
            stranger = next(
                s
                for s in ("Fortran", "Cobol", "Haskell", "Erlang")
                if s.casefold() not in names
            )
            row = rng.choice(rows)
            bad = built.markdown.replace(row, f"{row}, {stranger}", 1)
            with pytest.raises(b.Invented):
                b.check_no_invention(bad, pieces, have=have)


# --------------------------------------------------------------------------- #
# The builder adds skills you have
# --------------------------------------------------------------------------- #
class TestBuilderAddsHaveSkills:
    def test_added_to_a_row_as_an_item(self):
        built = b.build(_pieces(), POSTING, have=["kubernetes"])
        assert built.added == [("kubernetes", "Kubernetes")]
        changed = [ln for ln in built.markdown.splitlines() if "Kubernetes" in ln]
        assert len(changed) == 1 and changed[0].startswith("**")
        assert "kubernetes" in built.after.matched
        assert built.after.score == 100 > built.before.score
        b.check_no_invention(built.markdown, _pieces(), have=["kubernetes"])
        row = next(
            p for p in built.picks if p.kind == "skills_row" and p.text in changed
        )
        assert "Kubernetes" in row.text

    def test_only_skills_the_posting_asks_for(self):
        built = b.build(_pieces(), POSTING, have=["docker", "rust"])
        assert built.added == []
        assert "Docker" not in built.markdown and "Rust" not in built.markdown

    def test_a_skill_already_shown_is_never_added_again(self):
        built = b.build(_pieces(), POSTING, have=["sql", "terraform"])
        assert built.added == []
        assert built.markdown.count("Terraform") == 1

    def test_left_out_by_the_user(self):
        built = b.build(
            _pieces(),
            POSTING,
            have=["kubernetes"],
            choices=b.Choices(skills_off=["kubernetes"]),
        )
        assert built.added == []
        assert built.left_out == [("kubernetes", "Kubernetes")]
        assert "Kubernetes" not in built.markdown

    def test_no_skills_row_says_so(self):
        text = RANKED.replace(f"{TOOLS}\n{CLOUD}\n", "")
        pieces = rb.read_pieces(text)
        assert not any(p.kind == "skills_row" for p in pieces)
        built = b.build(pieces, POSTING, have=["kubernetes"])
        assert built.added == []
        assert built.no_skills_row and b.NO_SKILLS_ROW in built.notes
        assert "Kubernetes" not in built.markdown


# --------------------------------------------------------------------------- #
# The inventory
# --------------------------------------------------------------------------- #
class TestInventory:
    def test_clean_skill(self):
        assert si.clean_skill("  Active   Directory ") == "active directory"
        assert si.clean_skill("CI/CD") == "ci/cd"
        assert si.clean_skill("C#") == "c#"
        for bad in ("", "   ", "x" * 41, "<script>", "café ☕"):
            with pytest.raises(ValueError):
                si.clean_skill(bad)

    def test_to_ask_skips_answered(self):
        assert si.to_ask(["kubernetes", "go", "sql"], ["GO"]) == ["kubernetes", "sql"]
        assert len(si.to_ask([f"s{i}" for i in range(20)], [])) == si.MAX_ASK

    def test_label(self):
        assert si.label("active directory", "We use Active Directory.") == (
            "Active Directory"
        )
        assert si.label("kubernetes") == "Kubernetes"


def _skills_url(sj: SavedJob) -> str:
    return f"/v1/saved-jobs/{sj.id}/skills"


def _build_url(sj: SavedJob, approve: bool = False) -> str:
    return f"/v1/saved-jobs/{sj.id}/resume/build" + ("/approve" if approve else "")


class TestInventoryApi:
    async def test_set_list_change_remove(self, client):
        res = await client.put(
            "/v1/skill-inventory", json={"skill": "Kubernetes", "level": "have"}
        )
        assert res.status_code == 200, res.text
        assert res.json()["skill"] == "kubernetes"
        assert res.json()["label"] == "Kubernetes"
        await client.put("/v1/skill-inventory", json={"skill": "go", "level": "no"})
        await client.put(
            "/v1/skill-inventory", json={"skill": "kubernetes", "level": "some"}
        )
        listed = (await client.get("/v1/skill-inventory")).json()
        assert [(s["skill"], s["level"]) for s in listed] == [
            ("go", "no"),
            ("kubernetes", "some"),
        ]
        res = await client.delete("/v1/skill-inventory", params={"skill": "Go"})
        assert res.status_code == 204
        res = await client.delete("/v1/skill-inventory", params={"skill": "go"})
        assert res.status_code == 404
        assert len((await client.get("/v1/skill-inventory")).json()) == 1

    async def test_bad_input(self, client):
        res = await client.put(
            "/v1/skill-inventory", json={"skill": "Kubernetes", "level": "maybe"}
        )
        assert res.status_code == 422
        res = await client.put(
            "/v1/skill-inventory", json={"skill": "<b>", "level": "have"}
        )
        assert res.status_code == 400

    async def test_limit(self, client, db_session, test_user, monkeypatch):
        monkeypatch.setattr(si, "MAX_SKILLS", 2)
        for s in ("a1", "a2"):
            await client.put("/v1/skill-inventory", json={"skill": s, "level": "no"})
        res = await client.put(
            "/v1/skill-inventory", json={"skill": "a3", "level": "no"}
        )
        assert res.status_code == 400
        # Changing one you have is still fine.
        res = await client.put(
            "/v1/skill-inventory", json={"skill": "a1", "level": "have"}
        )
        assert res.status_code == 200

    async def test_only_your_own(self, client, db_session):
        other = await create_user(db_session, email="o@example.com", name="Other")
        db_session.add(SkillInventory(user_id=other.id, skill="go", level="have"))
        await db_session.commit()
        assert (await client.get("/v1/skill-inventory")).json() == []
        res = await client.delete("/v1/skill-inventory", params={"skill": "go"})
        assert res.status_code == 404
        sj = await _setup(db_session, other)
        assert (await client.get(_skills_url(sj))).status_code == 404

    async def test_job_cards_ask_once(self, client, db_session, test_user):
        sj = await _setup(db_session, test_user)
        body = (await client.get(_skills_url(sj))).json()
        assert body == {
            "ask": [{"skill": "kubernetes", "label": "Kubernetes"}],
            "no_master": False,
        }
        await client.put(
            "/v1/skill-inventory", json={"skill": "kubernetes", "level": "no"}
        )
        assert (await client.get(_skills_url(sj))).json()["ask"] == []

    async def test_no_master(self, client, db_session, test_user):
        listing = JobListing(
            id=uuid.uuid4(),
            external_id="x_c_nomaster",
            source="manual",
            title="Clerk",
            company="Wingtip Toys",
            location="Remote",
            description="SQL",
            apply_url="https://jobs.example.com/9",
            content_hash=uuid.uuid4().hex,
            title_normalized="clerk",
            company_normalized="wingtip toys",
        )
        db_session.add(listing)
        await db_session.flush()
        sj = SavedJob(user_id=test_user.id, job_listing_id=listing.id)
        db_session.add(sj)
        await db_session.commit()
        assert (await client.get(_skills_url(sj))).json() == {
            "ask": [],
            "no_master": True,
        }

    @pytest.mark.parametrize("level", ["some", "no"])
    async def test_only_have_it_reaches_the_resume(
        self, client, db_session, test_user, level
    ):
        sj = await _setup(db_session, test_user)
        first = (await client.post(_build_url(sj), json={})).json()
        assert first["ask"] == [{"skill": "kubernetes", "label": "Kubernetes"}]
        assert first["added"] == []
        await client.put(
            "/v1/skill-inventory", json={"skill": "kubernetes", "level": level}
        )
        body = (await client.post(_build_url(sj), json={})).json()
        assert body["ask"] == [] and body["added"] == []
        assert "Kubernetes" not in body["markdown"]

    async def test_have_it_reaches_the_approved_resume(
        self, client, db_session, test_user
    ):
        sj = await _setup(db_session, test_user)
        await client.put(
            "/v1/skill-inventory", json={"skill": "kubernetes", "level": "have"}
        )
        body = (await client.post(_build_url(sj), json={})).json()
        assert body["added"] == [{"skill": "kubernetes", "label": "Kubernetes"}]
        assert body["after"]["score"] == 100
        res = await client.post(_build_url(sj, approve=True), json={})
        assert res.status_code == 200, res.text
        doc = await db_session.get(
            GeneratedDocument, uuid.UUID(res.json()["document_id"])
        )
        assert "Kubernetes" in doc.content

        # Left out for this job only.
        off = await client.post(_build_url(sj), json={"skills_off": ["kubernetes"]})
        assert off.json()["added"] == []
        assert off.json()["left_out"] == [
            {"skill": "kubernetes", "label": "Kubernetes"}
        ]


# --------------------------------------------------------------------------- #
# Letters: pure
# --------------------------------------------------------------------------- #
class _B:
    def __init__(self, kind, text, title="", tags=None, position=0):
        self.id = uuid.uuid4()
        self.kind, self.text, self.title = kind, text, title
        self.tags = lb.tags_for(text) if tags is None else tags
        self.position = position


HOOK_SQL = _B(
    "hook",
    "I build reporting that people trust, and {company} is the kind of team "
    "where SQL work like that matters.",
)
HOOK_PLAIN = _B("hook", "I like small teams that ship every week.", position=1)
STORY_K8S = _B(
    "story",
    "At Northwind Labs I moved forty services onto Kubernetes over one quarter "
    "with no outage, and wrote the runbooks the team still uses.",
    title="The move",
)
STORY_AD = _B(
    "story",
    "At Contoso Retail I cleaned up 300 Active Directory accounts and set up "
    "groups so new hires had access on day one.",
    title="Accounts",
    position=1,
)
CLOSE = _B("close", "I'd be glad to talk about the {title} role.")
BLOCKS = [HOOK_PLAIN, HOOK_SQL, STORY_AD, STORY_K8S, CLOSE]


def _letter(**kw):
    kw.setdefault("company", "Tailspin Clinics")
    kw.setdefault("title", "IT Support Specialist")
    kw.setdefault("signer", "Quinn Harlow")
    return lb.build(BLOCKS, POSTING, **kw)


class TestLetterBuilder:
    def test_tags_found_automatically(self):
        assert "kubernetes" in STORY_K8S.tags
        assert "active directory" in STORY_AD.tags

    def test_picks_the_best_and_puts_it_together(self):
        letter = _letter()
        assert letter.parts["hook"] == str(HOOK_SQL.id)
        # Both stories show one skill; your order breaks the tie.
        assert letter.parts["story"] == str(STORY_K8S.id)
        assert letter.parts["close"] == str(CLOSE.id)
        paras = letter.text.split("\n\n")
        assert paras[0] == "Hello Tailspin Clinics team,"
        assert "Tailspin Clinics is the kind of team" in paras[1]
        assert paras[2] == STORY_K8S.text
        assert paras[3] == "I'd be glad to talk about the IT Support Specialist role."
        assert paras[4] == "Best,\nQuinn Harlow"
        assert letter.words == len(letter.text.split())
        assert letter.warnings == []
        cover_letters.check_letter(letter.text)  # Claude's rules pass too

    def test_only_your_words_plus_the_frame(self):
        letter = _letter()
        own = [
            lb.fill(x.text, "Tailspin Clinics", "IT Support Specialist") for x in BLOCKS
        ]
        frame = {"Hello Tailspin Clinics team,", "Best,\nQuinn Harlow"}
        for para in letter.text.split("\n\n"):
            assert para in own or para in frame, para

    def test_swap_and_leave_out(self):
        letter = _letter(chosen={"hook": str(HOOK_PLAIN.id), "story": str(STORY_AD.id)})
        assert letter.parts["hook"] == str(HOOK_PLAIN.id)
        assert STORY_AD.text in letter.text and STORY_K8S.text not in letter.text
        letter = _letter(chosen={"close": lb.NONE})
        assert letter.parts["close"] is None
        assert "glad to talk" not in letter.text
        # Someone else's (unknown) id: the best one instead.
        letter = _letter(chosen={"hook": str(uuid.uuid4())})
        assert letter.parts["hook"] == str(HOOK_SQL.id)

    def test_fill_keeps_one_line(self):
        assert lb.fill(
            "At {company}, as {title}.", "Tailspin\n  Clinics ", "IT\tLead"
        ) == ("At Tailspin Clinics, as IT Lead.")
        assert lb.fill("At {company}.", " \n ", "") == "At {company}."

    def test_options_best_first(self):
        hooks = _letter().options["hook"]
        assert [o.id for o in hooks] == [str(HOOK_SQL.id), str(HOOK_PLAIN.id)]
        assert hooks[0].shows == ["SQL"]

    def test_greeting(self):
        assert lb.greeting("Tailspin Clinics", "Dana Reyes") == "Hi Dana Reyes,"
        assert lb.greeting("", "") == ""
        assert _letter(hello_name="Dana").text.startswith("Hi Dana,\n\n")
        no_company = _letter(company="")
        assert no_company.greeting == ""
        assert no_company.text.startswith("I build reporting")
        with pytest.raises(ValueError):
            lb.check_hello("Dana <script>")

    def test_warnings(self):
        codes = lambda letter: [c for c, _ in letter.warnings]  # noqa: E731
        stiff = _B("hook", "I am writing to express my interest in this role.")
        auth = _B(
            "story",
            "I am a US citizen and need no visa sponsorship to start at "
            "{company} right away with my SQL skills.",
        )
        letter = lb.build(
            [stiff, auth], POSTING, company="Tailspin Clinics", signer="Quinn Harlow"
        )
        assert "stiff_phrase" in codes(letter)
        assert "work_auth" in codes(letter)
        assert all(text for _, text in letter.warnings)

        leftover = _B("story", "I'd love to help [Company Name] grow its SQL work.")
        assert "placeholder" in codes(lb.build([leftover], POSTING))
        # A token the job can't fill stays and is flagged.
        token = _B("story", "I'd love to help {company} grow its SQL work.")
        assert "placeholder" in codes(lb.build([token], POSTING, company=""))
        # No name in the profile, and a stiff greeting typed in.
        tiny = _B("story", "I fixed printers.")
        letter = lb.build([tiny], POSTING, hello_name="team", signer="")
        assert {"no_name", "stiff_start", "short"} <= set(codes(letter))

    def test_nothing_to_build(self):
        letter = lb.build([CLOSE], POSTING, company="Tailspin Clinics")
        assert letter.empty and letter.text == ""

    def test_check_text_and_tags(self):
        assert lb.check_text("  one   two \n\n\n\nthree ") == "one two\n\nthree"
        with pytest.raises(ValueError):
            lb.check_text("   ")
        with pytest.raises(ValueError):
            lb.check_text("x" * (lb.MAX_TEXT + 1))
        with pytest.raises(ValueError):
            lb.check_kind("signature")


class TestCheckLetterUnchanged:
    def test_first_problem_is_the_reason(self):
        with pytest.raises(ValueError, match="too short"):
            cover_letters.check_letter("Dear team,")
        assert cover_letters.letter_problems("Dear team,") == ["short", "stiff_start"]


# --------------------------------------------------------------------------- #
# Letters: the API
# --------------------------------------------------------------------------- #
def _letter_url(sj: SavedJob, approve: bool = False) -> str:
    return f"/v1/saved-jobs/{sj.id}/letter/build" + ("/approve" if approve else "")


async def _add(client, kind, text, **kw):
    res = await client.post(
        "/v1/letter-blocks", json={"kind": kind, "text": text, **kw}
    )
    assert res.status_code == 201, res.text
    return res.json()


class TestLetterApi:
    async def test_pieces_crud(self, client):
        out = await _add(client, "story", STORY_K8S.text, title="The move")
        assert out[0]["tags"] == ["kubernetes"]
        out = await _add(client, "story", STORY_AD.text, tags=["Active Directory"])
        assert [p["title"] for p in out] == ["The move", ""]
        second = out[1]["id"]
        out = (
            await client.patch(f"/v1/letter-blocks/{second}", json={"move": "up"})
        ).json()
        assert out[0]["id"] == second
        # New text: skills found again (unless given).
        out = (
            await client.patch(
                f"/v1/letter-blocks/{second}", json={"text": "I wrote SQL reports."}
            )
        ).json()
        assert next(p for p in out if p["id"] == second)["tags"] == ["sql"]
        out = (
            await client.patch(
                f"/v1/letter-blocks/{second}", json={"tags": ["Reporting", "SQL"]}
            )
        ).json()
        assert next(p for p in out if p["id"] == second)["tags"] == [
            "Reporting",
            "SQL",
        ]
        assert (await client.delete(f"/v1/letter-blocks/{second}")).status_code == 204
        assert len((await client.get("/v1/letter-blocks")).json()) == 1

    async def test_bad_input_and_limit(self, client, monkeypatch):
        res = await client.post(
            "/v1/letter-blocks", json={"kind": "signature", "text": "x"}
        )
        assert res.status_code == 422
        res = await client.post(
            "/v1/letter-blocks", json={"kind": "hook", "text": "x" * 2000}
        )
        assert res.status_code == 400
        monkeypatch.setattr(lb, "MAX_BLOCKS", 1)
        await _add(client, "hook", "One.")
        res = await client.post("/v1/letter-blocks", json={"kind": "hook", "text": "2"})
        assert res.status_code == 400

    async def test_only_your_own(self, client, db_session, test_user):
        other = await create_user(db_session, email="o2@example.com", name="Other")
        theirs = LetterBlock(
            user_id=other.id, kind="hook", text="Their words.", tags=[], position=0
        )
        db_session.add(theirs)
        await db_session.commit()
        assert (await client.get("/v1/letter-blocks")).json() == []
        url = f"/v1/letter-blocks/{theirs.id}"
        assert (await client.patch(url, json={"text": "Mine"})).status_code == 404
        assert (await client.delete(url)).status_code == 404
        sj = await _setup(db_session, other)
        assert (await client.post(_letter_url(sj), json={})).status_code == 404
        res = await client.post(_letter_url(sj, approve=True), json={})
        assert res.status_code == 404
        # Their piece is never used in your letter.
        mine = await _setup(db_session, test_user)
        body = (await client.post(_letter_url(mine), json={})).json()
        assert "Their words" not in body["text"]
        assert body["options"]["hook"] == []

    async def test_build_and_approve(self, client, db_session, test_user):
        db_session.add(
            ApplicationProfile(
                user_id=test_user.id, first_name="Quinn", last_name="Harlow"
            )
        )
        sj = await _setup(db_session, test_user)
        await _add(client, "hook", HOOK_SQL.text)
        await _add(client, "story", STORY_K8S.text)
        await _add(client, "close", CLOSE.text)
        body = (await client.post(_letter_url(sj), json={})).json()
        assert body["text"].startswith("Hello Tailspin Clinics team,\n\n")
        assert body["text"].endswith("Best,\nQuinn Harlow")
        assert body["company"] == "Tailspin Clinics"
        assert body["warnings"] == []
        assert body["words"] == len(body["text"].split())

        res = await client.post(
            _letter_url(sj, approve=True), json={"hello_name": "Dana"}
        )
        assert res.status_code == 200, res.text
        await db_session.refresh(sj)
        assert str(sj.cover_letter_id) == res.json()["id"]
        doc = await db_session.get(GeneratedDocument, sj.cover_letter_id)
        assert doc.model_used == "builder" and doc.document_type == "cover_letter"
        assert doc.content.startswith("Hi Dana,")

        # Again, with a change: the same letter, new words.
        again = await client.post(_letter_url(sj, approve=True), json={"close": "none"})
        assert again.json()["id"] == res.json()["id"]
        await db_session.refresh(doc)
        assert "glad to talk" not in doc.content
        docs = await db_session.scalars(
            select(GeneratedDocument).where(GeneratedDocument.model_used == "builder")
        )
        assert len(list(docs)) == 1

    async def test_nothing_to_approve(self, client, db_session, test_user):
        sj = await _setup(db_session, test_user)
        res = await client.post(_letter_url(sj, approve=True), json={})
        assert res.status_code == 422
        await db_session.refresh(sj)
        assert sj.cover_letter_id is None

    async def test_bad_hello_name(self, client, db_session, test_user):
        sj = await _setup(db_session, test_user)
        res = await client.post(_letter_url(sj), json={"hello_name": "<b>x</b>"})
        assert res.status_code == 400

    async def test_export_has_them(self, client):
        await _add(client, "hook", HOOK_PLAIN.text)
        await client.put("/v1/skill-inventory", json={"skill": "go", "level": "have"})
        res = await client.get("/v1/users/me/export")
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["letter_pieces"][0]["text"] == HOOK_PLAIN.text
        assert data["skills_i_have"][0]["skill"] == "go"


# --------------------------------------------------------------------------- #
# The migration (SQLite file + offline Postgres SQL; never a real database)
# --------------------------------------------------------------------------- #
_MIGRATION = Path(__file__).parents[1] / (
    "alembic/versions/b3d5e7f9a1c4_skills_and_letter_blocks.py"
)
HEAD = "b3d5e7f9a1c4"
PREV = re.search(r'^down_revision = "(\w+)"', _MIGRATION.read_text(), re.M).group(1)


def test_migration_round_trip(tmp_path):
    db = tmp_path / "skills.db"
    con = sqlite3.connect(db)
    con.executescript(
        "CREATE TABLE users (id CHAR(32) PRIMARY KEY);"
        "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY);"
        f"INSERT INTO alembic_version VALUES ('{PREV}');"
        "INSERT INTO users VALUES ('" + "a" * 32 + "');"
    )
    con.commit()
    con.close()

    _ok(_alembic(db, "upgrade", HEAD))
    con = sqlite3.connect(db)
    cols = {r[1] for r in con.execute("PRAGMA table_info(skill_inventory)")}
    assert cols == {"id", "user_id", "skill", "level", "updated_at"}
    cols = {r[1] for r in con.execute("PRAGMA table_info(letter_blocks)")}
    assert cols == {
        "id",
        "user_id",
        "kind",
        "title",
        "text",
        "tags",
        "position",
        "created_at",
        "updated_at",
    }
    insert = (
        "INSERT INTO skill_inventory (id, user_id, skill, level)"
        " VALUES (?, ?, 'go', 'have')"
    )
    con.execute(insert, ("b" * 32, "a" * 32))
    with pytest.raises(sqlite3.IntegrityError):  # one answer per skill
        con.execute(insert, ("c" * 32, "a" * 32))
    con.execute(
        "INSERT INTO letter_blocks (id, user_id, kind, text, tags)"
        " VALUES (?, ?, 'hook', 'Hi.', '[]')",
        ("d" * 32, "a" * 32),
    )
    row = con.execute("SELECT title, position FROM letter_blocks").fetchone()
    assert row == ("", 0)
    con.commit()
    con.close()

    _ok(_alembic(db, "downgrade", PREV))
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
    assert con.execute("SELECT count(*) FROM users").fetchone() == (1,)
    con.close()
    assert not {"skill_inventory", "letter_blocks"} & tables


def test_migration_postgres_offline_sql():
    url = "postgresql+asyncpg://offline:offline@offline.invalid:5432/none"
    up = _ok(_alembic(None, "upgrade", f"{PREV}:{HEAD}", "--sql", url=url)).stdout
    for table in ("skill_inventory", "letter_blocks"):
        assert f"CREATE TABLE {table}" in up
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in up
    assert "ON DELETE CASCADE" in up
    assert "uq_skill_inventory_user_skill" in up
    down = _ok(_alembic(None, "downgrade", f"{HEAD}:{PREV}", "--sql", url=url)).stdout
    assert "DROP TABLE letter_blocks" in down
    assert "DROP TABLE skill_inventory" in down
