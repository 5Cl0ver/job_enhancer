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
from app.profile.interfaces import Match
from app.services import fill_assist as fa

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
    "Highest level of education",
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
    # Nothing else of ``read`` (``read.values``, ``read.get_profile``...).
    of_read = {
        n.attr
        for n in ast.walk(tree)
        if isinstance(n, ast.Attribute)
        and isinstance(n.value, ast.Name)
        and n.value.id == "read"
    }
    assert of_read <= {
        "ai_safe_answers",
        "Answer",
        "private_question",
        "private_answer",
    }


# --------------------------------------------------------------------------- #
# The review's blockers (2026-12-16): each failed before its fix.
# --------------------------------------------------------------------------- #
def _fq(kind, labels, facts, proofs=None):
    options = tuple((f"o{i}", label) for i, label in enumerate(labels, 1))
    return fa.Question(
        "q1",
        "Q?",
        kind,
        options,
        120,
        tuple(facts),
        tuple(facts if proofs is None else proofs),
    )


@pytest.mark.parametrize(
    ("labels", "fact", "pick", "ok"),
    [
        (("Less than 1 year", "10+ years", "2-5 years"), "1", "10+ years", False),
        (("13 or more", "1-2"), "3", "13 or more", False),
        (("Yes", "No", "Not sure"), "No", "Not sure", False),
        (
            ("High school", "Bachelor's", "Master's"),
            "Bachelor's degree",
            "Bachelor's",
            True,
        ),
        (("Up to 25%", "Up to 50%"), "Up to 25%", "Up to 25%", True),
        (("Up to 25%", "Up to 50%"), "Up to 50%", "Up to 25%", False),
        (("Willing", "Unwilling"), "Not willing", "Willing", False),
    ],
)
def test_a_choice_is_proven_only_by_the_same_words_and_numbers(labels, fact, pick, ok):
    q = _fq("choice", labels, [("Fact", fact)])
    assert fa.fact_says(fa.norm(f"Fact: {fact}"), q, [pick], None) is ok


@pytest.mark.parametrize(
    ("fact", "text", "ok"),
    [
        ("2 weeks", "2 weeks", True),
        ("5 years", "5", True),
        ("None", "No", False),
        ("Not willing", "No", False),
        ("15 years", "5", False),
        ("2 weeks", "2", True),
    ],
)
def test_a_typed_answer_is_proven_only_by_the_same_words(fact, text, ok):
    q = _fq("text", (), [("Fact", fact)])
    assert fa.fact_says(fa.norm(f"Fact: {fact}"), q, [], text) is ok


def test_a_context_fact_never_proves_nor_drops_an_answer():
    q = _fq("choice", ("Yes", "No"), [("Worked here before", "No")], proofs=[])
    quote = fa.norm("Worked here before: No")
    assert not fa.fact_says(quote, q, ["No"], None)
    assert not fa.fact_denies(quote, q, ["Yes"])
    # "Not sure" or "None" as a proof fact is no yes or no either.
    q = _fq("choice", ("Yes", "No"), [("Travel", "None")])
    assert not fa.fact_says(fa.norm("Travel: None"), q, ["No"], None)


async def test_a_negated_question_gets_no_proof(db_session, test_user):
    await write.set_answer(
        db_session, test_user.id, "avail.relocate", True, source="you", confirmed=True
    )
    await db_session.commit()
    got = await need_to_know.facts_for(
        db_session,
        test_user.id,
        [
            ("q1", "Are you unwilling to relocate?", ["Yes", "No"]),
            ("q2", "Are you willing to relocate?", ["Yes", "No"]),
        ],
    )
    assert got["q1"] and not any(f.proof for f in got["q1"])
    assert [f.proof for f in got["q2"]] == [True]


async def test_shared_words_alone_never_prove(db_session, test_user, monkeypatch):
    """A fact found by shared words only (the matcher named no field) goes
    as context, never as proof."""
    await write.set_answer(
        db_session, test_user.id, "avail.relocate", True, source="you", confirmed=True
    )
    await db_session.commit()

    async def no_field(self, db, user_id, questions):
        return [Match(q.id, None, None, 0.0) for q in questions]

    monkeypatch.setattr(need_to_know.RulesMatcher, "match", no_field)
    got = await need_to_know.facts_for(
        db_session,
        test_user.id,
        [("q1", "Have you ever had to relocate for a previous job?", ["Yes", "No"])],
    )
    assert got["q1"] and not any(f.proof for f in got["q1"])


async def test_another_jobs_answer_is_never_a_fact(db_session, test_user):
    """An answer kept for one job (``app.worked_here_before`` is per job) is
    a fact for that job only."""
    mine = await _job(db_session, test_user.id)
    other = await _job(db_session, test_user.id, title="Other job")
    await write.set_answer(
        db_session,
        test_user.id,
        "app.worked_here_before",
        True,
        source="you",
        confirmed=True,
        saved_job_id=other.id,
    )
    await db_session.commit()
    q = [("q1", "Have you worked for this company before?", ["Yes", "No"])]
    for job_id in (None, mine.id):
        got = await need_to_know.facts_for(
            db_session, test_user.id, q, saved_job_id=job_id
        )
        assert "q1" not in got, job_id
    got = await need_to_know.facts_for(
        db_session, test_user.id, q, saved_job_id=other.id
    )
    assert [f.text for f in got["q1"]] == ["Yes"]


async def test_a_failure_reading_facts_never_fails_the_pass(
    client, db_session, on, wire, monkeypatch
):
    async def broken(*a, **k):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(need_to_know, "facts_for", broken)
    resume = await _resume(db_session, on.id)
    res = await client.post(URL, json=_body(resume, [FORKLIFT]))
    assert res.status_code == 200, res.text
    assert len(wire.calls) == 1 and "KNOWN" not in wire.user_message()


def test_a_yes_no_is_proven_only_by_a_plain_yes_or_no():
    """085 A re-check: "Yes, up to 25%" never proves a Yes to "travel 50%?"."""
    for fact, ok in (
        ("Yes", True),
        ("Yes.", True),
        ("Yes, up to 25%", False),
        ("Yes, but not weekends", False),
    ):
        q = _fq("choice", ("Yes", "No"), [("Willing to travel", fact)])
        assert (
            fa.fact_says(fa.norm(f"Willing to travel: {fact}"), q, ["Yes"], None) is ok
        ), fact


def test_a_multi_choice_is_sure_only_when_it_holds_all_the_fact_says():
    q = _fq(
        "multi",
        ("Full-time", "Part-time", "Contract"),
        [("Job types", "Full-time, Part-time")],
    )
    quote = fa.norm("Job types: Full-time, Part-time")
    assert not fa.fact_says(quote, q, ["Full-time"], None)
    assert fa.fact_says(quote, q, ["Full-time", "Part-time"], None)
