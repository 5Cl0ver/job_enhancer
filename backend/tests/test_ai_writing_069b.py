"""AI writing (spec 069 B): no hangs, better letters, limits shown first.

Nothing here reaches NVIDIA: the model is a fake client.
"""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services import ai_boost, ai_service, letter_quality

RESUME = """Jordan Vale
SKILLS: Windows 10/11, Active Directory, ServiceNow, Python, SQL, TCP/IP, DNS
Data Center Technician | Northbeam Hosting | 2023 - Present
- Built a Python + SQL dashboard that cut repeat failures 18% in six months
- Work ServiceNow tickets for colocation customers
CERTIFICATIONS: AWS Certified Cloud Practitioner (2023)
"""
POSTING = (
    "Harborlight Credit Union needs a Systems Administrator to run Active "
    "Directory, VMware vSphere and Microsoft Entra ID. Nice to have: ITIL, SC-300."
)
POSTING_WITH_CONTACT = POSTING + " Contact: Priya Natarajan, IT Operations Manager."

GOOD = """Hello Harborlight Credit Union team,

Harborlight keeps branches and the core banking platform running for its
members, and keeping systems up is the work I like best. I've spent three
years at Northbeam Hosting doing exactly that for colocation customers, where
a server that stays down for an hour means a customer who calls twice. A small
team that people count on every day is where I do my best work.

At Northbeam I built a Python and SQL dashboard that tracks hardware failure
rates across both halls. Before it, we swapped the same drives and power
supplies again and again without seeing the pattern. The dashboard showed
which parts and racks failed most, we changed how we stocked and replaced
them, and repeat failures dropped 18% in six months. I still check it at the
start of every shift.

I run Active Directory accounts and groups, work ServiceNow tickets for
customers within the agreed times, and hold the AWS Certified Cloud
Practitioner. I write things down so the next person can fix the same problem
faster, and I like explaining a fix in plain words. I'd be glad to talk about
how I could help your branches and members.

Sincerely,
[Name]"""

STOCK = """Dear Hiring Manager,

I am writing to express my enthusiastic interest in the Systems Administrator position at Harborlight Credit Union. While my recent experience is rooted in data center operations, I am a fast learner. Harborlight's mission resonates deeply with me.

At Northbeam I built a Python and SQL dashboard that cut repeat failures 18% in six months. I have not yet worked with VMware vSphere, but I plan to earn SC-300 soon. I also apply ITIL principles every day.

This would give your team a competitive edge. I run Active Directory accounts and groups and work ServiceNow tickets.

Sincerely,
[Name]"""


# --------------------------------------------------------------------------- #
# The post-check (letter_quality)
# --------------------------------------------------------------------------- #


def test_missing_skills_are_the_jobs_skills_the_resume_lacks():
    missing = letter_quality.missing_skills(RESUME, POSTING)
    assert "vmware" in missing and "entra id" in missing
    assert "active directory" not in missing


def test_a_good_letter_has_no_problems():
    assert (
        letter_quality.problems(
            GOOD, RESUME, POSTING, company="Harborlight Credit Union"
        )
        == []
    )


def test_a_stock_letter_lists_every_problem():
    found = " ".join(
        letter_quality.problems(
            STOCK, RESUME, POSTING, company="Harborlight Credit Union"
        )
    )
    assert "I am writing to express" in found  # the opening
    assert "fast learner" in found and "resonates" in found
    assert "competitive edge" in found
    assert "lacks" in found  # a gap
    assert "plans" in found  # "I plan to earn SC-300"
    assert "ITIL" in found and "SC-300" in found  # not in the résumé
    assert "vmware" in found  # a job skill the résumé doesn't show
    assert "Hello Harborlight Credit Union team," in found  # "Dear Hiring Manager"


def test_clean_rewrites_the_opening_and_drops_what_cant_stay():
    out = letter_quality.clean(
        STOCK, RESUME, POSTING, company="Harborlight Credit Union"
    )
    assert out.startswith("Hello Harborlight Credit Union team,\n\n")
    assert "I'm applying for the Systems Administrator position" in out
    for gone in (
        "writing to express",
        "fast learner",
        "rooted in",
        "competitive edge",
        "VMware",
        "SC-300",
        "ITIL",
        "plan to",
    ):
        assert gone not in out, gone
    assert "resonates" not in out and "matters to me" in out
    # What the résumé backs stays, and so does the sign-off.
    assert "cut repeat failures 18% in six months" in out
    assert "I run Active Directory accounts" in out
    assert out.endswith("Sincerely,\n[Name]")


def test_clean_leaves_a_good_letter_alone():
    out = letter_quality.clean(
        GOOD, RESUME, POSTING, company="Harborlight Credit Union"
    )
    assert " ".join(out.split()) == " ".join(GOOD.split())


@pytest.mark.parametrize(
    ("first", "posting", "want"),
    [
        ("Hi Priya,", POSTING_WITH_CONTACT, None),  # the posting names her
        ("Dear Priya Natarajan,", POSTING_WITH_CONTACT, "Hi Priya Natarajan,"),
        ("Hi Sarah,", POSTING, "Hello Acme team,"),  # made up
        ("Dear Hiring Manager,", POSTING, "Hello Acme team,"),
        ("To whom it may concern,", POSTING, "Hello Acme team,"),
        ("Hello Acme team,", POSTING, None),
    ],
)
def test_greeting_names_a_person_only_when_the_posting_does(first, posting, want):
    assert letter_quality.greeting_fix(first, posting, "Acme") == want


def test_a_sign_off_name_blank_is_not_a_placeholder_but_others_are():
    assert not any(
        "placeholder" in p for p in letter_quality.problems(GOOD, RESUME, POSTING)
    )
    bad = GOOD.replace("Python and SQL", "[tool]")
    assert any(
        "placeholder" in p for p in letter_quality.problems(bad, RESUME, POSTING)
    )


def test_length_is_checked():
    short = "Hello Acme team,\n\nI fix servers.\n\nSincerely,\n[Name]"
    assert any(
        "too short" in p for p in letter_quality.problems(short, RESUME, POSTING)
    )
    long = GOOD.replace(
        "I'd be glad", " ".join(["More words here."] * 60) + " I'd be glad"
    )
    assert any(
        "Keep it to" in p for p in letter_quality.problems(long, RESUME, POSTING)
    )


def test_reasoning_is_dropped():
    out = letter_quality.clean(
        "<think>plan the letter</think>\n" + GOOD, RESUME, POSTING
    )
    assert "<think>" not in out and out.startswith("Hello")


def test_a_tailored_resume_loses_job_skills_it_added():
    tailored = (
        "SKILLS\n"
        "Windows Server, Active Directory, Microsoft Entra ID, VMware vSphere, ServiceNow\n"
        "- Built a Python + SQL dashboard"
    )
    missing = letter_quality.missing_skills(RESUME, POSTING)
    out = letter_quality.drop_from_skill_lists(tailored, missing)
    assert "Entra" not in out and "VMware" not in out
    assert "Active Directory" in out and "ServiceNow" in out
    assert "- Built a Python + SQL dashboard" in out


# --------------------------------------------------------------------------- #
# generate_cover_letter: one retry, then cleaned
# --------------------------------------------------------------------------- #


@pytest.fixture
def replies(monkeypatch):
    """The model answers from a list, one per call; records what it was asked."""

    def make(answers: list[str]) -> list[str]:
        asked: list[str] = []

        async def fake(system, user_content, budget_s=75):
            asked.append(user_content)
            return answers[len(asked) - 1], 10, "m"

        monkeypatch.setattr(ai_service, "_invoke_with_model", fake)
        return asked

    return make


async def test_a_stock_letter_is_asked_for_again_with_its_problems(replies):
    asked = replies([STOCK, GOOD])
    text, model, ms = await ai_service.generate_cover_letter(
        RESUME, POSTING, "Systems Administrator", "Harborlight Credit Union"
    )
    assert len(asked) == 2
    assert "YOUR LAST DRAFT" in asked[1] and "fast learner" in asked[1]
    assert text.startswith("Hello Harborlight Credit Union team,")
    assert (model, ms) == ("m", 20)


async def test_a_good_letter_is_asked_for_once(replies):
    asked = replies([GOOD])
    await ai_service.generate_cover_letter(
        RESUME, POSTING, "Systems Administrator", "Harborlight Credit Union"
    )
    assert len(asked) == 1


async def test_a_second_try_that_is_worse_keeps_the_first_cleaned(replies):
    replies([STOCK, STOCK + "\nI am a quick learner and passionate."])
    text, _, _ = await ai_service.generate_cover_letter(
        RESUME, POSTING, "Systems Administrator", "Harborlight Credit Union"
    )
    assert "fast learner" not in text and "quick learner" not in text
    assert "SC-300" not in text


async def test_a_failed_second_try_keeps_the_first_cleaned(monkeypatch):
    calls = []

    async def fake(system, user_content, budget_s=75):
        calls.append(1)
        if len(calls) == 2:
            raise HTTPException(status_code=503, detail="busy")
        return STOCK, 10, "m"

    monkeypatch.setattr(ai_service, "_invoke_with_model", fake)
    text, _, _ = await ai_service.generate_cover_letter(RESUME, POSTING, "", "Acme")
    assert "competitive edge" not in text and "cut repeat failures" in text


def test_the_prompt_carries_the_rules_and_the_missing_skills():
    prompt = ai_service._COVER_LETTER_SYSTEM_PROMPT
    for rule in (
        "fast learner",
        "resonates",
        "competitive edge",
        "plan to earn",
        "[Name]",
    ):
        assert rule in prompt
    user = ai_service._cover_letter_user_content(RESUME, POSTING, "Sys admin", "Acme")
    assert "never mention or claim them" in user and "vmware" in user
    bridge = ai_service.build_prompt(
        "cover_letter", RESUME, POSTING, "Sys admin", "Acme"
    )
    assert "fast learner" in bridge  # the user's own AI gets the same rules


# --------------------------------------------------------------------------- #
# No hangs: one deadline for the whole call
# --------------------------------------------------------------------------- #


class _Chat:
    def __init__(self, delay: float = 0, content: str = "Hi"):
        self.delay, self.content = delay, content

    async def ainvoke(self, _messages):
        await asyncio.sleep(self.delay)
        return SimpleNamespace(content=self.content)


@pytest.fixture
def two_models(monkeypatch):
    async def models():
        return ["m1", "m2"]

    monkeypatch.setattr(ai_boost, "models_in_order", models)


async def test_a_model_that_never_answers_ends_in_a_plain_timeout(
    monkeypatch, two_models
):
    monkeypatch.setattr(ai_service, "_get_client", lambda m: _Chat(delay=60))
    with pytest.raises(HTTPException) as err:
        await ai_service._invoke_with_model("s", "u", budget_s=3.2)
    assert err.value.status_code == 503 and "timed out" in err.value.detail


async def test_a_client_that_blocks_while_set_up_still_times_out(
    monkeypatch, two_models
):
    import time

    def slow(_model):
        time.sleep(5)  # the client's blocking model-list read
        return _Chat()

    monkeypatch.setattr(ai_service, "_get_client", slow)
    started = time.monotonic()
    with pytest.raises(HTTPException) as err:
        await ai_service._invoke_with_model("s", "u", budget_s=3.2)
    assert err.value.status_code == 503
    assert time.monotonic() - started < 4.5  # the server answered in time


async def test_reasoning_only_or_empty_answer_falls_to_the_next_model(
    monkeypatch, two_models
):
    chats = {
        "m1": _Chat(content="<think>long thoughts"),
        "m2": _Chat(content="Dear team"),
    }
    monkeypatch.setattr(ai_service, "_get_client", lambda m: chats[m])
    content, _ms, model = await ai_service._invoke_with_model("s", "u")
    assert (content, model) == ("Dear team", "m2")


async def test_an_empty_answer_from_the_last_model_is_a_503(monkeypatch, two_models):
    monkeypatch.setattr(ai_service, "_get_client", lambda m: _Chat(content="  "))
    with pytest.raises(HTTPException) as err:
        await ai_service._invoke_with_model("s", "u")
    assert err.value.status_code == 503 and "nothing" in err.value.detail


# --------------------------------------------------------------------------- #
# Limits shown first: the switch says each helper's day
# --------------------------------------------------------------------------- #


async def test_smart_boost_says_the_letter_limit(client, boost_on):
    data = (await client.get("/v1/me/smart-boost")).json()
    assert data["caps"]["letter"] == 3 and data["caps_left"]["letter"] == 3
    assert data["exempt"] is False and "writing_on" in data


@pytest.mark.parametrize(
    "opening",
    [
        "I am writing to express my keen interest in the Systems Administrator role.",
        "I'm writing to apply for the Systems Administrator role.",
        "I am excited to apply for the Systems Administrator role.",
    ],
)
def test_every_stock_opening_becomes_a_plain_one(opening):
    letter = GOOD.replace(
        "Harborlight keeps branches", opening + " Harborlight keeps branches"
    )
    out = letter_quality.clean(
        letter, RESUME, POSTING, company="Harborlight Credit Union"
    )
    assert "I'm applying for the Systems Administrator role." in out
