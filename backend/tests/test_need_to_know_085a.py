"""Need-to-know facts (spec 085 A) in the sealed AI pass (POST
/v1/answers/fill-assist), through the real Smart boost door with the fake
NVIDIA of test_fill_assist_071c (nothing reaches NVIDIA):

- a question gets the few profile facts its topic needs, and only it;
- never a sensitive answer, contact details, the street, pay or a link, even
  when the question's words would reach them;
- "sure" from a fact only when the quote is that question's own fact and the
  fact says the very answer given (a "No" against a "Yes" fact is a guess);
- nothing built from a fact is read from or kept in the cache.
"""

# The fixtures imported from test_fill_assist_071c are parameters here.
# ruff: noqa: F811

import pytest
from sqlalchemy import func, select

from app.models.ai_cache import AiCache
from app.profile import catalog, need_to_know, write

from .test_fill_assist_071c import (  # noqa: F401 (fixtures)
    URL,
    _a,
    _body,
    _job,
    _q,
    _quiet,
    _resume,
    on,
    wire,
)

RELOCATE = _q(
    "q1", "Would you be open to relocating for this role?", options=("Yes", "No")
)
EDUCATION = _q(
    "q2",
    "What is the highest level of school you have finished?",
    options=("High school", "Bachelor's degree", "Master's degree"),
)
FORKLIFT = _q("q3", "Do you have a forklift certificate?", options=("Yes", "No"))


def _line(key: str, value: str) -> str:
    return f"{catalog.field(key).label}: {value}"


async def _profile(db, user):
    for key, value in (
        ("avail.relocate", True),
        ("exp.education_level", "Bachelor's degree"),
        # Never a fact, whatever is asked.
        ("auth.sponsorship", False),
        ("selfid.gender", {"on": True, "choices": ["Zeta-gender"]}),
        ("pay.expected", {"amount": 81234, "currency": "USD", "period": "year"}),
        ("contact.phone", "555-010-2345"),
        ("address.line1", "12 Zeta Street"),
        ("contact.email", "zeta@example.com"),
    ):
        await write.set_answer(db, user.id, key, value, source="you", confirmed=True)
    await db.commit()


@pytest.mark.parametrize(
    ("key", "ok"),
    [
        ("avail.relocate", True),
        ("exp.education_level", True),
        ("address.city", True),
        ("app.how_heard", True),
        ("custom.abc123", True),
        ("auth.sponsorship", False),
        ("auth.authorized", False),
        ("selfid.veteran", False),
        ("age.over_18", False),
        ("age.birth_date", False),
        ("legal.criminal_record", False),
        ("legal.background_check", False),
        ("pay.expected", False),
        ("contact.phone", False),
        ("contact.first_name", False),
        ("address.line1", False),
        ("address.postal_code", False),
        ("links.linkedin", False),
        ("app.referred_by", False),
        ("app.why_company", False),
        ("not.a_field", False),
    ],
)
def test_which_fields_may_ever_be_a_fact(key, ok):
    assert need_to_know.may_go(key) is ok


async def test_a_question_gets_its_own_facts_and_never_a_private_one(
    client, db_session, on, wire
):
    await _profile(db_session, on)
    resume = await _resume(db_session, on.id)
    job = await _job(db_session, on.id)
    res = await client.post(
        URL, json=_body(resume, [RELOCATE, FORKLIFT], saved_job_id=str(job.id))
    )
    assert res.status_code == 200, res.text
    sent = wire.user_message()
    relocate = _line("avail.relocate", "Yes")
    assert f"KNOWN {relocate}" in sent
    # Under its own question only: nothing is known for the forklift one.
    q1, q3 = sent.split("q1 (choice)")[1].split("q3 (choice)")
    assert relocate in q1 and "KNOWN" not in q3
    # Only what the questions need: not the education answer.
    assert "Bachelor's degree" not in sent
    for never in ("Zeta", "81234", "555-010-2345", "Street"):
        assert never not in wire.sent, never
    assert res.json()["seen"]["facts"] == 1
    assert res.json()["seen"]["prompt"] == sent


async def test_a_private_question_is_never_sent_with_or_without_facts(
    client, db_session, on, wire
):
    await _profile(db_session, on)
    resume = await _resume(db_session, on.id)
    sponsor = _q(
        "q1",
        "Will you now or in the future need visa sponsorship?",
        options=("Yes", "No"),
    )
    res = await client.post(URL, json=_body(resume, [sponsor, EDUCATION]))
    assert res.status_code == 200, res.text
    assert res.json()["skipped"] == [{"id": "q1", "why": "private"}]
    sent = wire.user_message()
    assert "sponsorship" not in sent.lower()
    assert f"KNOWN {_line('exp.education_level', 'Bachelor')}" in sent


async def test_sure_only_when_the_fact_says_that_very_answer(
    client, db_session, on, wire
):
    await _profile(db_session, on)
    resume = await _resume(db_session, on.id)
    relocate = _line("avail.relocate", "Yes")
    education = _line("exp.education_level", "Bachelor's degree")
    wire.reply = {
        "answers": [
            # Right: the fact, copied, says Yes.
            _a("q1", ["o1"], sure=True, basis="profile", evidence=relocate),
            _a("q2", ["o2"], sure=True, basis="profile", evidence=education),
            # A profile answer for a question sent with no facts: dropped.
            _a("q3", ["o1"], sure=True, basis="profile", evidence=relocate),
        ]
    }
    body = (
        await client.post(URL, json=_body(resume, [RELOCATE, EDUCATION, FORKLIFT]))
    ).json()
    got = {a["id"]: a for a in body["answers"]}
    assert got["q1"]["sure"] and got["q1"]["option_ids"] == ["o1"]
    assert got["q2"]["sure"] and got["q2"]["option_ids"] == ["o2"]
    assert "q3" not in got

    wire.reply = {
        "answers": [
            # The opposite of the very fact it quotes (seen live, 2026-12-16:
            # "Yes" on "Can work on site: No"): not even a suggestion.
            _a("q1", ["o2"], sure=True, basis="profile", evidence=relocate),
            # A choice the fact doesn't say: a guess at most.
            _a("q2", ["o3"], sure=True, basis="profile", evidence=education),
        ]
    }
    body = (await client.post(URL, json=_body(resume, [RELOCATE, EDUCATION]))).json()
    got = {a["id"]: a for a in body["answers"]}
    assert "q1" not in got
    assert not got["q2"]["sure"] and got["q2"]["evidence"] == ""

    wire.reply = {
        "answers": [
            # A "fact" that was never sent (made up): no proof.
            _a(
                "q1",
                ["o1"],
                sure=True,
                basis="profile",
                evidence="Willing to relocate: Yes please",
            ),
        ]
    }
    body = (await client.post(URL, json=_body(resume, [RELOCATE]))).json()
    assert not body["answers"][0]["sure"]


async def test_nothing_built_from_a_fact_is_cached(client, db_session, on, wire):
    await _profile(db_session, on)
    resume = await _resume(db_session, on.id)
    relocate = _line("avail.relocate", "Yes")
    wire.reply = {
        "answers": [
            _a("q1", ["o1"], sure=True, basis="profile", evidence=relocate),
            _a("q3", ["o1"], sure=True, evidence="Certified forklift operator"),
        ]
    }
    for _ in range(2):
        res = await client.post(URL, json=_body(resume, [RELOCATE, FORKLIFT]))
        assert res.status_code == 200, res.text
    # Asked both times for the relocation question; the forklift one (no
    # facts) came from the cache the second time.
    assert len(wire.calls) == 2
    assert "q1 (choice)" in wire.user_message(1)
    assert "q3 (choice)" not in wire.user_message(1)
    rows = await db_session.scalars(
        select(AiCache.output).where(AiCache.helper == "fill_q")
    )
    kept = " ".join(str(r) for r in rows)
    assert "relocat" not in kept.lower() and "profile" not in kept
    assert await db_session.scalar(select(func.count()).select_from(AiCache)) == 1


def test_facts_come_only_from_the_safe_list():
    """Source guard: the facts are read through ``read.ai_safe_answers``
    only, never the legacy answer tables or the whole profile."""
    import ast
    from pathlib import Path

    tree = ast.parse(Path(need_to_know.__file__).read_text(encoding="utf-8"))
    names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    attrs = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    imported = {
        a.name for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) for a in n.names
    } | {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)}
    for never in ("CustomAnswer", "ApplicationProfile", "legacy", "store", "models"):
        assert never not in imported | names, never
    assert "ai_safe_answers" in attrs
    assert not attrs & {"get_profile", "values", "user_answers", "legacy_profile"}
