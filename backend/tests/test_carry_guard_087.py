"""The carry guard (spec 087 PR 3, T301 to T303; FR-15, SC-3).

The 084 rules matcher names one catalog field for wordings that ask
different things, and the field's answer then lands in all of them: 127
wrong fills in the 087 research, in the families of
``tests/data/carry_guard_families.json`` (synthetic wordings). The guard
stops each one on one side or the other, keeps two wordings of the same
question carrying, fails closed without 087's slot reader, and runs inside
``POST /v1/profile/resolve`` and ``write.settled_field``.
"""

import json
import sys
from pathlib import Path

import httpx
import pytest

from app.api.v1 import profile as profile_api
from app.profile import carry_guard, matcher, switch, write
from app.profile.interfaces import Question
from app.services import ai_boost

FAMILIES = json.loads(
    (Path(__file__).parent / "data" / "carry_guard_families.json").read_text("utf-8")
)
URL = "/v1/profile/resolve"
EMPTY = matcher._Tables({}, {}, {}, {})
RULES = matcher.RulesMatcher()


def _named(side: dict) -> tuple[str | None, str]:
    m = RULES._one(
        Question(
            "x", side["text"], tuple(side.get("options") or ()), kind=side["kind"]
        ),
        EMPTY,
    )
    return m.field_key, m.decision


def _value(side: dict, field: str):
    """What the user would type or pick under ``side`` (the store's shape)."""
    from app.profile import catalog

    if catalog.field(field).type == "money":
        return {"amount": 90000, "currency": "USD", "period": "year"}
    opts = side.get("options") or ()
    if opts:
        return opts[-1] if opts[0] in ("None", "0%") else opts[0]
    return "x"


def _guard(side: dict, field: str, value=None) -> str | None:
    return carry_guard.check(
        field,
        side["text"],
        kind=side["kind"],
        options=tuple(side.get("options") or ()),
        value=value,
    )


def _carries(pair: dict, field: str) -> bool:
    """The answer typed under ``a`` lands in ``b``: ``a`` names the field and
    keeps it (the guard lets it be that field's), then ``b`` takes it."""
    a, b = pair["a"], pair["b"]
    if _guard(a, field) is not None:
        return False
    return _guard(b, field, value=_value(a, field)) is None


CASES = [
    (f["family"], f["field"], n, p)
    for f in FAMILIES["families"]
    for n, p in enumerate(f["wrong"])
]
RIGHT = [
    (f["family"], f["field"], n, p)
    for f in FAMILIES["families"]
    for n, p in enumerate(f["right"])
]


def test_the_families_add_up_to_the_measured_127():
    total = sum(f["measured"] for f in FAMILIES["families"] + FAMILIES["custom"])
    assert total == 127
    named = {f["family"] for f in FAMILIES["families"] + FAMILIES["custom"]}
    assert named <= carry_guard.FAMILIES | {"custom_words"}


@pytest.mark.parametrize(("family", "field", "n", "pair"), CASES)
def test_the_matcher_still_names_one_field_for_both(family, field, n, pair):
    """The test is about the matcher's own wrong fill: both sides name it."""
    for side in (pair["a"], pair["b"]):
        key, decision = _named(side)
        assert key == field and decision in ("fill", "check", "ask"), (
            family,
            side["text"],
            key,
            decision,
        )


@pytest.mark.parametrize(("family", "field", "n", "pair"), CASES)
def test_every_wrong_family_is_stopped(family, field, n, pair):
    assert not _carries(pair, field), (family, pair)


@pytest.mark.parametrize(("family", "field", "n", "pair"), CASES)
def test_the_family_named_is_the_one_that_stopped_it(family, field, n, pair):
    why = _guard(pair["a"], field) or _guard(
        pair["b"], field, value=_value(pair["a"], field)
    )
    assert why == family


@pytest.mark.parametrize(("family", "field", "n", "pair"), RIGHT)
def test_the_same_question_still_carries(family, field, n, pair):
    for side in (pair["a"], pair["b"]):
        assert _named(side)[0] == field, side["text"]
    assert _carries(pair, field), (family, pair)
    assert _carries({"a": pair["b"], "b": pair["a"]}, field), (family, pair)


@pytest.mark.parametrize(
    "case",
    [(f["family"], c) for f in FAMILIES["custom"] for c in f["wrong"]],
    ids=lambda c: c[1]["label"][:30],
)
def test_a_field_of_your_own_is_not_carried_to_another_question(case):
    family, c = case
    b = c["b"]
    why = carry_guard.check(
        "custom.x",
        b["text"],
        kind=b["kind"],
        options=tuple(b.get("options") or ()),
        label=c["label"],
        layer=c["layer"],
        scope="everywhere",
    )
    assert why is not None and (why == family or why.startswith("custom_")), why


@pytest.mark.parametrize(
    "c",
    [c for f in FAMILIES["custom"] for c in f.get("right", [])],
    ids=lambda c: c["label"][:30],
)
def test_your_own_question_asked_again_still_carries(c):
    b = c["b"]
    assert (
        carry_guard.check(
            "custom.x",
            b["text"],
            kind=b["kind"],
            label=c["label"],
            layer=c["layer"],
            scope="everywhere",
        )
        is None
    )


def test_a_company_question_kept_for_that_job_is_not_stopped():
    assert (
        carry_guard.check(
            "custom.x",
            "Which location are you applying for?",
            kind="select",
            options=("North", "South"),
            label="Which location are you applying for?",
            layer="user_wording",
            scope="job",
        )
        is None
    )


def test_pay_kept_by_the_hour_fills_an_hourly_box():
    v = {"amount": 40, "currency": "USD", "period": "hour"}
    assert carry_guard.check("pay.expected", "Desired hourly rate", value=v) is None
    assert carry_guard.check("pay.expected", "Desired salary", value=v) is None
    assert (
        carry_guard.check("pay.expected", "Desired annual salary", value=v)
        == "pay_period"
    )


def test_fields_with_no_family_pass():
    assert carry_guard.check("contact.email", "Email address") is None
    assert carry_guard.check(None, "Anything") is None


# ── fails closed (T302) ──────────────────────────────────────────────────
@pytest.fixture
def no_reader(monkeypatch):
    """The slot reader can't be imported."""
    monkeypatch.setitem(sys.modules, "app.profile.answer_anywhere.read", None)
    monkeypatch.delattr("app.profile.answer_anywhere.read", raising=False)


def test_without_the_slot_reader_the_guard_fails_closed(no_reader):
    assert not carry_guard.reader_ready()
    assert carry_guard.check("contact.email", "Email") == carry_guard.NO_READER


# ── the route (T303) ─────────────────────────────────────────────────────
@pytest.fixture
async def on(db_session, test_user):
    from datetime import UTC, datetime

    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    await db_session.commit()
    return test_user


@pytest.fixture(autouse=True)
def fresh_limit():
    profile_api._limiter.reset()
    yield
    profile_api._limiter.reset()


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    def refuse(request):
        raise AssertionError(f"reached the network: {request.url}")

    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(refuse))


async def _resolve(client, *questions: dict) -> list[dict]:
    r = await client.post(URL, json={"questions": list(questions)})
    assert r.status_code == 200, r.text
    return r.json()["matches"]


async def test_resolve_never_hands_a_field_answer_to_a_box_that_asks_else(
    client, on, db_session
):
    await write.set_answer(db_session, on.id, "pay.expected", 90000, source="you")
    await write.set_answer(db_session, on.id, "contact.phone", "555 0100", source="you")
    await write.set_answer(
        db_session, on.id, "exp.current_company", "Acme", source="you"
    )
    await db_session.commit()
    salary, hourly, total, phone, home, current, recent = await _resolve(
        client,
        {"id": "1", "text": "Desired salary", "kind": "text"},
        {
            "id": "2",
            "text": "What hourly pay rate are you looking for?",
            "kind": "text",
        },
        {"id": "3", "text": "Expected total compensation (base + bonus + equity)"},
        {"id": "4", "text": "Phone number", "kind": "text"},
        {"id": "5", "text": "Home phone number", "kind": "text"},
        {"id": "6", "text": "Current company", "kind": "text"},
        {"id": "7", "text": "Most recent employer", "kind": "text"},
    )
    for m in (salary, phone, current):
        assert m["decision"] == "fill" and m["answer"] is not None, m
    for m in (hourly, total, home, recent):
        assert m["answer"] is None, m
        assert m["field_key"] is None and m["decision"] == "fallback", m


async def test_resolve_without_the_slot_reader_makes_every_fill_a_card(
    client, on, db_session, no_reader
):
    await write.set_answer(db_session, on.id, "contact.phone", "555 0100", source="you")
    await db_session.commit()
    (m,) = await _resolve(client, {"id": "1", "text": "Phone number", "kind": "text"})
    assert m["field_key"] == "contact.phone"
    assert m["decision"] == "ask" and m["answer"] is None


async def test_an_answer_typed_in_an_hourly_box_is_not_kept_as_your_salary(
    on, db_session
):
    """The other side: a box that asks else never becomes the field's."""
    key = await write.settled_field(
        db_session,
        on.id,
        "What hourly pay rate are you looking for?",
        kind="text",
        options=None,
        value="40",
    )
    assert key is None
    key = await write.settled_field(
        db_session, on.id, "Desired salary", kind="text", options=None, value="90000"
    )
    assert key == "pay.expected"


# ── review gaps: wordings the matcher names a field for, that ask else ──
YEAR = {"amount": 90000, "currency": "USD", "period": "year"}
GAPS = [
    # pay by the hour, written short or in a note
    ("pay.expected", "Expected pay per hr", "text", (), YEAR, "pay_period"),
    ("pay.expected", "Expected compensation (hr)", "text", (), YEAR, "pay_period"),
    ("pay.expected", "Desired compensation (USD/h)", "text", (), YEAR, "pay_period"),
    ("pay.expected", "Pay expectations p/h", "text", (), YEAR, "pay_period"),
    (
        "pay.expected",
        "Expected salary. Note: enter your hourly rate",
        "text",
        (),
        YEAR,
        "pay_period",
    ),
    # what you earned is not what you want, and a past job's is not now
    ("pay.expected", "Salary at your most recent job", "text", (), YEAR, "pay_earned"),
    (
        "pay.current",
        "What was your previous salary?",
        "text",
        (),
        YEAR,
        "current_not_recent",
    ),
    ("pay.current", "Last salary", "text", (), YEAR, "current_not_recent"),
    # someone else's details are not yours
    ("links.linkedin", "Reference 1 LinkedIn URL", "text", (), "x", "someone_else"),
    ("links.linkedin", "Manager LinkedIn", "text", (), "x", "someone_else"),
    # a detail of the company is not its name
    (
        "exp.current_company",
        "Current employer phone",
        "text",
        (),
        "x",
        "current_detail",
    ),
    ("exp.current_company", "Current company email", "text", (), "x", "current_detail"),
    (
        "exp.current_company",
        "Current company location",
        "text",
        (),
        "x",
        "current_detail",
    ),
    # the job's place is not where you live
    (
        "address.city",
        "City of the office you're applying to",
        "text",
        (),
        "x",
        "job_place",
    ),
    ("address.city", "Which city is this job in?", "text", (), "x", "job_place"),
    ("address.city", "Preferred work location (city)", "text", (), "x", "job_place"),
    ("address.state", "Job location state", "text", (), "x", "job_place"),
    # a security question's name is not yours (spec 088: with the matcher on
    # for everyone, "Rex" became a first name and would fill "First name")
    (
        "contact.first_name",
        "What's the name of your first pet?",
        "text",
        (),
        "Rex",
        "not_your_name",
    ),
]


@pytest.mark.parametrize(("field", "text", "kind", "opts", "value", "family"), GAPS)
def test_review_gaps_are_stopped(field, text, kind, opts, value, family):
    named = _named({"text": text, "kind": kind, "options": opts})[0]
    if family == "not_your_name":
        # The matcher's own name rule (patterns_en.json) now leaves a pet's
        # name unnamed too; the guard still stops it if anything names it.
        assert named in (field, None)
    else:
        assert named == field
    assert (
        carry_guard.check(field, text, kind=kind, options=opts, value=value) == family
    )


@pytest.mark.parametrize(
    ("field", "text"),
    [
        ("pay.expected", "Expected salary"),
        ("pay.current", "Current salary"),
        ("links.linkedin", "LinkedIn profile URL"),
        ("exp.current_company", "Current company"),
        ("exp.current_title", "Current title"),
        ("address.city", "City"),
        ("address.state", "State"),
        ("contact.phone", "Mobile phone"),
        ("contact.first_name", "First name"),
        ("contact.first_name", "Legal first name"),
        ("contact.last_name", "Last name"),
        ("contact.full_name", "Full name"),
        ("contact.preferred_name", "Preferred name"),
    ],
)
def test_review_plain_wordings_still_pass(field, text):
    v = YEAR if field.startswith("pay.") else "x"
    assert _named({"text": text, "kind": "text"})[0] == field
    assert carry_guard.check(field, text, kind="text", value=v) is None
