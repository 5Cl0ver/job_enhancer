"""What answer once sends to the AI (spec 087 FR-17, SC-8, T103).

A recording transport keeps every request. Planted private past wordings
(citizenship, residence, permits) and unique answer values must never
appear in what was sent (``status["sent"]`` / ``Outcome.sent``) or in the
requests themselves, and a box whose shortlist holds any private candidate
is not sent at all.

No test reaches NVIDIA (``ai_boost._transport`` is a MockTransport).
"""

import dataclasses
import json
import re
from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.profile import answer_once as svc
from app.profile import switch, write
from app.services import ai_boost

SITE_A = "jobs.alpha-hire.example"
PLANTED = [
    "Are you a US citizen?",
    "Are you a permanent resident?",
    "Do you hold a valid work permit?",
    "Do you have an EAD card?",
    "Are you a Singapore Citizen or PR?",
]
OPEN = [
    ("Are you open to remote roles?", "VAL-remote-5521"),
    ("Are you comfortable working weekends?", "VAL-weekend-8812"),
]


class Recorder:
    def __init__(self):
        self.bodies: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.bodies.append(request.content.decode("utf-8"))
        content = json.dumps({"answers": []})
        msg = {"role": "assistant", "content": content}
        return httpx.Response(200, json={"choices": [{"message": msg}]})

    @property
    def wire(self) -> str:
        return "\n".join(self.bodies)


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    svc._PAST_CACHE.clear()
    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    monkeypatch.setattr(settings, "admin_email", "user@test.dev")


@pytest.fixture
def rec(engine, monkeypatch) -> Recorder:
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)
    monkeypatch.setattr(settings, "nvidia_models_raw", "vendor/model-one")
    monkeypatch.setattr(settings, "nvidia_model", "")
    r = Recorder()
    monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(r))
    return r


@pytest.fixture
async def on(db_session, test_user):
    await switch.set_mode(db_session, "on")
    test_user.profile_store_since = datetime.now(UTC)
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


async def plant(db, user, wording, value):
    """A past answer saved straight as a custom field (no detector on the way
    in), so only answer once's own filters keep it out."""
    cf = await write.create_custom_field(
        db,
        user.id,
        wording,
        type="choice",
        options=["Yes", "No"],
        created_from="form",
    )
    await write.set_answer(
        db,
        user.id,
        cf.key,
        value,
        source="form",
        wording=wording,
        site=SITE_A,
        options=["Yes", "No"],
        widget="radio",
    )
    await db.commit()


def _sent_text(out: svc.Outcome) -> str:
    return json.dumps(out.sent or [], ensure_ascii=False)


async def test_planted_private_past_wordings_are_never_sent(db_session, on, rec):
    for w in PLANTED:
        await plant(db_session, on, w, "Yes")
    for w, v in OPEN:
        await plant(db_session, on, w, v)
    boxes = [
        svc.Box("b1", "Would you work remotely?", "radio", ("Yes", "No")),
        svc.Box("b2", "Can you work Saturdays or Sundays?", "radio", ("Yes", "No")),
        svc.Box("b3", "Are you able to start in two weeks?", "radio", ("Yes", "No")),
    ]
    out = await svc.run(db_session, on, boxes)
    assert rec.bodies, "the AI was asked about the open questions"
    sent = _sent_text(out)
    for text in (sent, rec.wire):
        low = text.lower()
        for w in PLANTED:
            assert w.lower() not in low, w
        for word in ("citizen", "permanent resident", "work permit", " pr?"):
            assert word not in low, word
        assert not re.search(r"(?<![a-z])ead(?![a-z])", low)
        for _, v in OPEN:
            assert v not in text  # never a value
        assert SITE_A not in text  # never a site


async def test_a_box_with_any_private_candidate_is_not_sent(
    db_session, on, rec, monkeypatch
):
    """Even if a private past question got past ``past()``'s own filter, the
    AI step drops the whole box (and offers nothing for it)."""
    await plant(db_session, on, "Are you open to remote roles?", "Yes")
    real = await svc.past(db_session, on.id)
    (good,) = real
    leaked = dataclasses.replace(
        good,
        handle="wdead01",
        wording="Are you a US citizen? Open to remote roles?",
        cleaned=good.cleaned,
    )

    async def with_leak(db, user_id):
        return [good, leaked]

    monkeypatch.setattr(svc, "past", with_leak)
    out = await svc.run(
        db_session,
        on,
        [svc.Box("b1", "Are you open to remote roles?", "radio", ("Yes", "No"))],
    )
    assert rec.bodies == []
    assert "citizen" not in _sent_text(out).lower()
    (r,) = out.boxes
    assert r.decision == "none" and r.why == "private_candidate"


async def test_no_value_in_any_request_with_many_boxes(db_session, on, rec):
    values = {}
    for n, topic in enumerate(["forklifts", "spreadsheets", "night shifts", "travel"]):
        v = f"VAL-{n}-{topic.replace(' ', '')}-0091"
        values[topic] = v
        await write.save_form_answers(
            db_session,
            on.id,
            [
                write.FormAnswer(
                    wording=f"Tell us about your {topic}", kind="text", value=v
                )
            ],
            site=SITE_A,
        )
        await db_session.commit()
    boxes = [
        svc.Box(f"b{n}", f"Describe your experience with {t}", "text")
        for n, t in enumerate(values)
    ]
    out = await svc.run(db_session, on, boxes)
    assert rec.bodies
    for v in values.values():
        assert v not in rec.wire and v not in _sent_text(out)


# Review of PR #265: work rights asked in other words. Each is sensitive
# (087 hard rule: work authorization and sponsorship never go to the AI).
OTHER_WORDS = [
    "Will you now or in the future require an employer to file a petition on "
    "your behalf?",
    "Do you have unrestricted rights to live and work in Australia?",
    "Are you currently on a TN?",
]


@pytest.mark.parametrize("wording", OTHER_WORDS)
def test_work_rights_in_other_words_are_private(wording):
    assert svc.private_wording(wording), wording


async def test_work_rights_in_other_words_never_go_to_the_ai(db_session, on, rec):
    for w in OTHER_WORDS:
        await plant(db_session, on, w, "No")
    await plant(db_session, on, "Are you open to remote roles?", "Yes")
    boxes = [
        svc.Box(
            "b1",
            "Would you need an employer to file a petition for you?",
            "radio",
            ("Yes", "No"),
        ),
        svc.Box(
            "b2",
            "Do you have full rights to live and work in Australia?",
            "radio",
            ("Yes", "No"),
        ),
        svc.Box("b3", "Would you work remotely?", "radio", ("Yes", "No")),
    ]
    out = await svc.run(db_session, on, boxes)
    low = (_sent_text(out) + rec.wire).lower()
    assert "petition" not in low and "live and work" not in low and " tn" not in low
    by_box = {r.box: r for r in out.boxes}
    assert by_box["b1"].decision == "none" and by_box["b2"].decision == "none"


async def _plant_choice(db, user, wording, value, options):
    cf = await write.create_custom_field(
        db, user.id, wording, type="choice", options=options, created_from="form"
    )
    await write.set_answer(
        db,
        user.id,
        cf.key,
        value,
        source="form",
        wording=wording,
        site=SITE_A,
        options=options,
        widget="combobox",
    )
    await db.commit()


@pytest.mark.parametrize(
    "options",
    [
        # A type-ahead list: what showed was the matches for what was typed.
        ["Zorblax Studio 2024", "Zorblax Studio Lite", "Zorblax Cloud"],
        # A drawn list read closed: the only "choice" is the pick itself.
        ["Zorblax Studio 2024"],
    ],
)
async def test_past_choices_that_carry_the_value_never_go(db_session, on, rec, options):
    await _plant_choice(
        db_session,
        on,
        "Which design software do you use the most?",
        "Zorblax Studio 2024",
        options,
    )
    box = svc.Box(
        "b1", "What design software do you use most often?", "combobox", ("A", "B")
    )
    out = await svc.run(db_session, on, [box])
    assert rec.bodies, "the question itself still goes"
    assert "zorblax" not in (rec.wire + _sent_text(out)).lower()


async def test_past_closed_choices_still_go(db_session, on, rec):
    await _plant_choice(
        db_session,
        on,
        "How many days a week can you work on site?",
        "Three",
        ["One", "Two", "Three", "Four", "Five"],
    )
    box = svc.Box(
        "b1",
        "How many days per week could you be in the office?",
        "select",
        ("1", "2", "3"),
    )
    await svc.run(db_session, on, [box])
    assert "One | Two | Three | Four | Five" in rec.wire
