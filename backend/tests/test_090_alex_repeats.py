"""Spec 090 US1: a normal (pre-088) account's repeats carry (T101-T109).

Alex, moved to the profile store by ``migrate.run_user`` as a pre-088
account is, teaches five answers on one site through form-answers, then
meets made-up copies of every wording Grok's 0.97.0 run missed on other
sites. Each repeat must end as a fill (the matcher, through ``/resolve``,
labelled with the site it was taught on) or a card (the answer-once
engine). Salary and work rights are never sent to the AI. Made-up data only.
"""

from __future__ import annotations

import pytest

from app.api.v1 import answer_once as api
from app.config import settings
from app.profile import answer_once as svc
from app.profile import answer_once_guard as guard
from app.profile import migrate, store
from app.services import ai_boost

ONCE = "/v1/answers/answer-once"
RESOLVE = "/v1/profile/resolve"
SITE_A = "jobs.ashbyhq.com"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    api._limiter.reset()
    svc._PAST_CACHE.clear()
    svc._PAST_BYTES[0] = 0
    monkeypatch.setattr(settings, "admin_email", "owner@test.dev")

    async def no_ai(*a, **k):
        raise AssertionError("no AI call in the rules pass")

    monkeypatch.setattr(ai_boost, "ask", no_ai)


async def _moved(db, user):
    run = await migrate.run_user(db, user, "apply")
    await db.commit()
    assert user.profile_store_since is not None, run.error
    return user


# Taught once on site A (Grok's answers on Alex).
TEACH = [
    (
        "How did you hear about this job?",
        "select",
        ["LinkedIn", "Indeed", "Company website", "Referral", "Other"],
        "Company website",
    ),
    ("How many days per week are you able to work in the office?", "text", [], "4"),
    ("How many years of professional experience do you have?", "text", [], "4"),
    ("Desired salary", "text", [], "75,000"),
    (
        "Are you legally authorized to work in the United States?",
        "radio",
        ["Yes", "No"],
        "Yes",
    ),
]

# Made-up copies of the repeats Grok saw missed, per site: (wording, kind,
# options, how it must end).
REPEATS = [
    # How did you hear (Gusto, Weston, Vercel)
    (
        "How did you hear about us?",
        "select",
        ["Job board", "Company Website", "Employee referral", "Social media"],
        "fill",
    ),
    (
        "How did you hear about this position?",
        "select",
        ["LinkedIn", "Company website", "Other"],
        "fill",
    ),
    (
        "Where did you hear about this job?",
        "select",
        ["Company website", "Other"],
        "fill",
    ),
    # In-office days (Chime, SugarAI, Vercel): a card, never a silent fill.
    ("How many days a week can you come into our office?", "text", [], "card"),
    ("How many days per week could you work from the office?", "text", [], "card"),
    ("How many days per week can you be in the office?", "text", [], "card"),
    # The local Postgres run (Vercel's wording): an office that names its
    # city is still the user's office days, offered as a card.
    (
        "How many days per week could you work from the office in New York?",
        "text",
        [],
        "card",
    ),
    (
        "How many days per week can you be in our San Francisco office?",
        "text",
        [],
        "card",
    ),
    # Salary (Weston, Turner Mining)
    ("What are your salary expectations?", "text", [], "fill"),
    ("Desired Pay", "text", [], "fill"),
    # Work authorization (Vercel)
    ("Are you authorized to work in the US?", "radio", ["Yes", "No"], "fill"),
]


async def _teach(client, db, alex):
    items = [
        {
            "wording": w,
            "kind": k,
            "value": v,
            **({"options": o} if o else {}),
            "widget": k,
        }
        for (w, k, o, v) in TEACH
    ]
    r = await client.post(
        "/v1/profile/form-answers", json={"items": items, "site": SITE_A}
    )
    assert r.status_code == 200, r.text
    return r.json()["results"]


async def _tap_work_auth(client):
    """The "Save for next time?" tap on the work-rights answer (FR-108)."""
    w, k, o, v = TEACH[4]
    item = {"wording": w, "kind": k, "options": o, "value": v}
    item |= {"field_key": "auth.authorized", "confirmed": True}
    r = await client.post(
        "/v1/profile/form-answers", json={"site": SITE_A, "items": [item]}
    )
    assert r.status_code == 200, r.text


async def _outcomes(client) -> dict[str, tuple[str, dict]]:
    qs = [
        {
            "id": f"q{n}",
            "text": t,
            "kind": k,
            "site": "boards.greenhouse.io",
            **({"options": o} if o else {}),
        }
        for n, (t, k, o, _e) in enumerate(REPEATS)
    ]
    resolved = (await client.post(RESOLVE, json={"questions": qs, "ai": False})).json()
    by_id = {m["id"]: m for m in resolved["matches"]}
    boxes = [
        {"id": f"q{n}", "question": t, "kind": k, "options": o}
        for n, (t, k, o, _e) in enumerate(REPEATS)
    ]
    once = (await client.post(ONCE, json={"boxes": boxes})).json()
    once_by = {b["box"]: b for b in once["boxes"]}
    out = {}
    for n, (t, *_r) in enumerate(REPEATS):
        m = by_id[f"q{n}"]
        b = once_by.get(f"q{n}", {})
        if m["decision"] in {"fill", "check"} and m.get("answer"):
            out[t] = ("fill", m)
        elif b.get("decision") in {"fill", "card"}:
            out[t] = ("card" if b["decision"] == "card" else "fill", b)
        else:
            out[t] = ("none", {"match": m, "once": b})
    return out


@pytest.mark.asyncio
async def test_every_missed_repeat_fills_or_cards(client, db_session, test_user):
    """T101 / T109 (SC-2)."""
    alex = await _moved(db_session, test_user)
    await _teach(client, db_session, alex)
    await _tap_work_auth(client)
    out = await _outcomes(client)
    bad = {}
    for t, _k, _o, want in REPEATS:
        got, detail = out[t]
        if want == "card" and got != "card":
            bad[t] = (want, got, detail)
        if want == "fill" and got != "fill":
            bad[t] = (want, got, detail)
    assert not bad, bad


@pytest.mark.asyncio
async def test_how_heard_fills_company_website_labelled_with_site(
    client, db_session, test_user
):
    """FR-101 / FR-103: the matcher's fill names the site it was taught on."""
    alex = await _moved(db_session, test_user)
    await _teach(client, db_session, alex)
    qs = [
        {
            "id": "h",
            "text": "How did you hear about us?",
            "kind": "select",
            "options": ["Job board", "Company Website", "Social media"],
            "site": "jobs.lever.co",
        }
    ]
    m = (await client.post(RESOLVE, json={"questions": qs, "ai": False})).json()[
        "matches"
    ][0]
    assert m["field_key"] == "app.how_heard"
    assert m["answer"]["value"] == "Company website"
    assert m["sites_seen"] == [SITE_A]


@pytest.mark.asyncio
async def test_work_auth_settles_on_profile_waiting_for_tap(
    client, db_session, test_user
):
    """T107 (FR-108): a typed work-rights answer lands on ``auth.authorized``,
    waiting for the user's tap (never a custom field), and never reaches the
    AI path."""
    alex = await _moved(db_session, test_user)
    results = await _teach(client, db_session, alex)
    auth = results[4]
    assert auth["field_key"] == "auth.authorized"
    assert auth.get("confirm") is True
    kept = await store.get_answer(db_session, alex.id, "auth.authorized")
    assert kept is not None and kept.value is True
    assert kept.confirmed_at is None and kept.needs_look == "unconfirmed_sensitive"
    rows = await svc.past(db_session, alex.id)
    assert all(p.field_key != "auth.authorized" for p in svc.ai_rows(rows))
    # The tap: the same answer, confirmed, is then handed out by /resolve.
    r = await client.post(
        "/v1/profile/form-answers",
        json={
            "site": SITE_A,
            "items": [
                {
                    "wording": TEACH[4][0],
                    "kind": "radio",
                    "options": ["Yes", "No"],
                    "value": "Yes",
                    "field_key": "auth.authorized",
                    "confirmed": True,
                }
            ],
        },
    )
    assert r.status_code == 200, r.text
    await db_session.refresh(kept)
    assert kept.confirmed_at is not None


@pytest.mark.asyncio
async def test_past_counts_every_usable_row(client, db_session, test_user):
    """T104 (FR-106): ``past`` is every row that may be offered here, not
    only the AI-safe ones (salary and work rights are 2 of Alex's 5)."""
    alex = await _moved(db_session, test_user)
    await _teach(client, db_session, alex)
    out = (
        await client.post(
            ONCE,
            json={"boxes": [{"id": "x", "question": "Desired Pay", "kind": "text"}]},
        )
    ).json()
    rows = await svc.past(db_session, alex.id)
    assert len(svc.ai_rows(rows)) < len(rows)
    assert out["past"] == len(rows)


# ── T102 (FR-102): what carries to another job, and what never does ──────
@pytest.mark.parametrize(
    "wording",
    [
        "How did you hear about this job?",
        "How did you hear about this position?",
        "How did you hear about us?",
        "Where did you hear about this role?",
        "How many days could you come into our office?",
        "How many days a week can you work in the office?",
    ],
)
def test_carries(wording):
    assert not guard.job_relative(wording, ["Acme"])


@pytest.mark.parametrize(
    "wording",
    [
        "Why do you want to work at Acme?",
        "Why this company?",
        "Who referred you?",
        "If referred, who referred you?",
        "Name of the employee who referred you",
        "Have you worked here before?",
        "Have you applied to us in the last 12 months?",
        "Why do you want to join our team?",
        "Why are you interested in this role?",
        # 090 review: where the job is stays tied (only office days carry).
        "Are you able to commute to this location?",
        "Do you live within 30 miles of our office?",
        "Are you willing to work from our office in Austin?",
        "Are you comfortable working at this office location?",
    ],
)
def test_does_not_carry(wording):
    assert guard.job_relative(wording, ["Acme"])


# ── T103 (FR-105): privacy reads the question, not "Social media" ────────
def test_social_media_choice_is_not_private():
    assert not svc.private_wording(
        "How did you hear about us?",
        ["Job board", "Company Website", "Employee referral", "Social media"],
    )


@pytest.mark.parametrize(
    "wording,choices",
    [
        ("Social security number", []),
        ("What is your SSN?", []),
        ("Please select", ["Male", "Female", "Prefer not to say"]),
        ("Expected range", ["$50k-$70k", "$70k-$90k"]),
        ("Which applies to you?", ["I am a protected veteran", "I am not a veteran"]),
    ],
)
def test_private_still_private(wording, choices):
    assert svc.private_wording(wording, choices)


# ── The local Postgres run: an office in a named city (090 FR-104) ───────
def test_office_days_in_a_named_city_is_a_card_never_a_fill():
    """A place names the office, not a different question: the place
    difference is a reason on the card, never a veto, and never a fill."""
    import app.models  # noqa: F401  (the models, before the readers)
    from app.profile.answer_anywhere import decide, read

    a = read.reading(
        "How many days per week are you able to work in the office?", "text"
    )
    for q in (
        "How many days per week could you work from the office in New York?",
        "How many days per week can you be in our San Francisco office?",
    ):
        v = decide.decide(a, read.reading(q, "text"))
        assert v.outcome == "card", (q, v)
        assert "office" in v.why and "place" in v.why, v.why


def test_a_place_still_vetoes_outside_office_days():
    """Elsewhere a different place is still a different question."""
    import app.models  # noqa: F401
    from app.profile.answer_anywhere import decide, read

    a = read.reading("Are you willing to relocate to New York?", "radio", ("Yes", "No"))
    b = read.reading(
        "Are you willing to relocate to San Francisco?", "radio", ("Yes", "No")
    )
    assert decide.decide(a, b).outcome == "none"


# ── 090 review: a commute / location answer never fills another company ──
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "wording",
    [
        "Are you able to commute to this location?",
        "Do you live within 30 miles of our office?",
        "Are you willing to work from our office in Austin?",
    ],
)
async def test_location_answer_is_not_answer_once_filled_elsewhere(
    client, db_session, test_user, wording
):
    await _moved(db_session, test_user)
    o = ["Yes", "No"]
    r = await client.post(
        "/v1/profile/form-answers",
        json={
            "site": SITE_A,
            "items": [
                {"wording": wording, "kind": "radio", "options": o, "value": "Yes"}
            ],
        },
    )
    assert r.status_code == 200, r.text
    once = (
        await client.post(
            ONCE,
            json={
                "company": "Globex",
                "boxes": [
                    {"id": "q", "question": wording, "kind": "radio", "options": o}
                ],
            },
        )
    ).json()
    assert once["boxes"][0]["decision"] != "fill", once
