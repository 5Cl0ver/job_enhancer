"""Smart boost core (spec 049 I): the one AI door, its caps, cache, privacy,
model fallback and daily model check, and the person's switch.

Every test talks to a fake HTTP transport: nothing ever reaches NVIDIA.
"""

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.models.ai_cache import AiCache
from app.models.application_profile import ApplicationProfile
from app.models.bug_report import BugReport
from app.models.usage import UsageCounter
from app.services import ai_boost, allowance
from app.services.users import create_user

M1, M2 = "vendor/model-one", "vendor/model-two"


class Titles(BaseModel):
    titles: list[str]


GOOD = json.dumps({"titles": ["Charge Nurse", "Clinic Nurse"]})


def _reply(content: str, status: int = 200) -> httpx.Response:
    if status != 200:
        return httpx.Response(status, json={"error": "x"})
    return httpx.Response(
        200, json={"choices": [{"message": {"role": "assistant", "content": content}}]}
    )


class FakeNvidia:
    """Answers per model from a script; records every request."""

    def __init__(self, script: dict):
        self.script = script
        self.calls: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append(body)
        answer = self.script.get(body["model"], (GOOD, 200))
        if isinstance(answer, Exception):
            raise answer
        return _reply(*answer)

    @property
    def models(self) -> list[str]:
        return [c["model"] for c in self.calls]


@pytest.fixture(autouse=True)
def _models(monkeypatch):
    monkeypatch.setattr(settings, "nvidia_models_raw", f"{M1},{M2}")
    monkeypatch.setattr(settings, "nvidia_model", "")
    monkeypatch.setattr(settings, "nvidia_api_key", "test")


@pytest.fixture(autouse=True)
def _own_sessions(engine, monkeypatch):
    """Smart boost works in sessions of its own: here, on the test database."""
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(ai_boost, "_sessions", lambda: factory)


@pytest.fixture
def fake(monkeypatch):
    def make(script: dict | None = None) -> FakeNvidia:
        f = FakeNvidia(script or {})
        monkeypatch.setattr(ai_boost, "_transport", httpx.MockTransport(f))
        return f

    return make


@pytest_asyncio.fixture
async def boosted(db_session, test_user):
    test_user.smart_boost = True
    await db_session.commit()
    return test_user


MSGS = [
    {"role": "system", "content": "Suggest job titles."},
    {"role": "user", "content": "Résumé: Registered nurse, 4 years, ICU."},
]


async def _count(db, user_id, kind) -> int:
    return (
        await db.scalar(
            select(UsageCounter.count).where(
                UsageCounter.user_id.is_(None)
                if user_id is None
                else UsageCounter.user_id == user_id,
                UsageCounter.kind == kind,
            )
        )
        or 0
    )


# --------------------------------------------------------------------------- #
# Off means off
# --------------------------------------------------------------------------- #


async def test_off_makes_zero_calls(db_session, test_user, fake):
    f = fake()
    assert await ai_boost.ask(test_user, "titles", MSGS, Titles) is None
    assert f.calls == []
    assert await _count(db_session, test_user.id, "boost_titles") == 0


async def test_no_key_makes_zero_calls(db_session, boosted, fake, monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", " ")
    f = fake()
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert f.calls == []


async def test_on_answers_and_spends_one(db_session, boosted, fake):
    f = fake()
    out = await ai_boost.ask(boosted, "titles", MSGS, Titles)
    assert out == Titles(titles=["Charge Nurse", "Clinic Nurse"])
    assert f.models == [M1]
    assert await _count(db_session, boosted.id, "boost_titles") == 1
    assert await _count(db_session, None, allowance.BOOST_APP) == 1


# --------------------------------------------------------------------------- #
# Fallback chain
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "first",
    [("", 410), ("", 404), ("", 503), httpx.ReadTimeout("slow"), ("I think so", 200)],
)
async def test_falls_to_the_next_model(db_session, boosted, fake, first):
    f = fake({M1: first})
    out = await ai_boost.ask(boosted, "titles", MSGS, Titles)
    assert out is not None
    assert f.models == [M1, M2]


@pytest.mark.parametrize("status", [401, 403, 429, 400])
async def test_stops_on_key_or_rate_limit_and_refunds(
    db_session, boosted, fake, status
):
    f = fake({M1: ("", status)})
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert f.models == [M1]
    assert await _count(db_session, boosted.id, "boost_titles") == 0
    assert await _count(db_session, None, allowance.BOOST_APP) == 0


async def test_all_fail_is_none_and_refunded(db_session, boosted, fake):
    f = fake({M1: ("", 500), M2: ("", 410)})
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert f.models == [M1, M2]
    assert await _count(db_session, boosted.id, "boost_titles") == 0


async def test_a_timeout_is_not_refunded(db_session, boosted, fake):
    # The provider may still have done (and charged) a timed-out call.
    fake({M1: httpx.ReadTimeout("slow"), M2: httpx.ReadTimeout("slow")})
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert await _count(db_session, boosted.id, "boost_titles") == 1


async def test_retired_model_is_skipped(db_session, boosted, fake):
    db_session.add(
        allowance.AppSetting(key=ai_boost.HEALTH_KEY, value={M1: {"state": "eol"}})
    )
    await db_session.commit()
    f = fake()
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles)
    assert f.models == [M2]


def test_model_list_config(monkeypatch):
    monkeypatch.setattr(settings, "nvidia_models_raw", " a/x , b/y,a/x,")
    monkeypatch.setattr(settings, "nvidia_model", "")
    assert settings.nvidia_models == ["a/x", "b/y"]
    monkeypatch.setattr(settings, "nvidia_model", "c/z")
    assert settings.nvidia_models == ["c/z", "a/x", "b/y"]


def test_retired_default_is_gone():
    from app.config import Settings

    fields = Settings.model_fields
    assert "llama" not in str(fields["nvidia_models_raw"].default)
    assert fields["nvidia_model"].default == ""


# --------------------------------------------------------------------------- #
# Strict replies
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "text",
    [
        "",
        "Sure! Here are some titles: Nurse, Charge Nurse",
        'Here you go: {"titles": ["Nurse"]}',
        '{"titles": "Nurse"}',
        '{"title": ["Nurse"]}',
        '{"titles": ["Nurse"]',
        "[1, 2]",
    ],
)
def test_junk_is_none(text):
    assert ai_boost.parse_reply(text, Titles) is None


@pytest.mark.parametrize(
    "text",
    [
        '{"titles": ["Nurse"]}',
        '```json\n{"titles": ["Nurse"]}\n```',
        '<think>hmm, let me see</think>\n{"titles": ["Nurse"]}',
    ],
)
def test_clean_json_parses(text):
    assert ai_boost.parse_reply(text, Titles) == Titles(titles=["Nurse"])


async def test_junk_from_every_model_is_none(db_session, boosted, fake):
    fake({M1: ("Nurse, Charge Nurse", 200), M2: ("<b>no</b>", 200)})
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert await _count(db_session, boosted.id, "boost_titles") == 0


# --------------------------------------------------------------------------- #
# Caps and the app's budget
# --------------------------------------------------------------------------- #


async def test_personal_cap_stops_before_any_call(db_session, boosted, fake):
    await allowance.save_limits(db_session, {"boost_titles": 2})
    f = fake()
    for i in range(2):
        msgs = [{"role": "user", "content": f"Résumé {i}"}]
        assert await ai_boost.ask(boosted, "titles", msgs, Titles)
    msgs = [{"role": "user", "content": "Résumé 3"}]
    assert await ai_boost.ask(boosted, "titles", msgs, Titles) is None
    assert len(f.calls) == 2
    # Another helper has its own day.
    assert await ai_boost.ask(boosted, "answer", msgs, Titles)


async def test_owner_passes_own_cap_but_not_app_budget(db_session, admin_user, fake):
    admin_user.smart_boost = True
    await db_session.commit()
    await allowance.save_limits(db_session, {"boost_titles": 0, "boost_app_day": 1})
    fake()
    one = [{"role": "user", "content": "one"}]
    two = [{"role": "user", "content": "two"}]
    assert await ai_boost.ask(admin_user, "titles", one, Titles)
    assert await ai_boost.ask(admin_user, "titles", two, Titles) is None


async def test_app_budget_full_spends_nothing_of_the_person(db_session, boosted, fake):
    other = await create_user(db_session, email="other@example.com", name="Ola Q")
    other.smart_boost = True
    await db_session.commit()
    await allowance.save_limits(db_session, {"boost_app_day": 1})
    f = fake()
    assert await ai_boost.ask(other, "titles", MSGS, Titles)
    msgs = [{"role": "user", "content": "A different résumé"}]
    assert await ai_boost.ask(boosted, "titles", msgs, Titles) is None
    assert len(f.calls) == 1
    # The person's own counter was given back when the app's day was full.
    assert await _count(db_session, boosted.id, "boost_titles") == 0
    assert await _count(db_session, None, allowance.BOOST_APP) == 1


async def test_boost_take_is_conditional(db_session, test_user):
    """The counters only move under their limits (the conditional UPDATE the
    allowance system uses), so the app's day never goes past its budget."""
    await allowance.save_limits(db_session, {"boost_app_day": 2})
    taken = [
        await allowance.boost_take(db_session, test_user, "boost_reword")
        for _ in range(5)
    ]
    assert sum(t is not None for t in taken) == 2
    assert await _count(db_session, None, allowance.BOOST_APP) == 2
    assert await _count(db_session, test_user.id, "boost_reword") == 2


async def test_owner_can_set_boost_limits(admin_client):
    r = await admin_client.put(
        "/v1/admin/allowances", json={"boost_answer": 3, "boost_app_day": 50}
    )
    assert r.status_code == 200, r.text
    assert r.json()["boost_answer"] == 3
    assert r.json()["boost_app_day"] == 50


# --------------------------------------------------------------------------- #
# Cache
# --------------------------------------------------------------------------- #


async def test_cache_hit_costs_nothing(db_session, boosted, fake):
    f = fake()
    first = await ai_boost.ask(boosted, "titles", MSGS, Titles)
    again = await ai_boost.ask(boosted, "titles", MSGS, Titles)
    assert first == again
    assert len(f.calls) == 1
    assert await _count(db_session, boosted.id, "boost_titles") == 1
    row = await db_session.scalar(select(AiCache))
    assert row.helper == "titles" and row.model == M1
    assert len(row.input_hash) == 64


async def test_cache_is_per_helper_and_expires(db_session, boosted, fake):
    f = fake()
    await ai_boost.ask(boosted, "titles", MSGS, Titles)
    await ai_boost.ask(boosted, "look", MSGS, Titles)
    assert len(f.calls) == 2
    row = await db_session.scalar(select(AiCache).where(AiCache.helper == "titles"))
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()
    await ai_boost.ask(boosted, "titles", MSGS, Titles)
    assert len(f.calls) == 3


async def test_purge_cache(engine, db_session):
    now = datetime.now(UTC)
    for i, when in enumerate((now - timedelta(days=1), now + timedelta(days=1))):
        db_session.add(
            AiCache(
                helper="titles",
                model=M1,
                input_hash=str(i) * 64,
                output={},
                created_at=now,
                expires_at=when,
            )
        )
    await db_session.commit()
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    assert await ai_boost.purge_cache(factory) == 1


# --------------------------------------------------------------------------- #
# Privacy
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("sample", "gone"),
    [
        ("Call +44 20 7946 0958 after 5", "7946"),
        ("Mobil: +49 30 12345678", "12345678"),
        ("Tel +1 (555) 010-2233", "010-2233"),
        ("SSN 123-45-6789", "45-6789"),
        ("DOB 04/12/1990", "1990"),
        ("D.O.B.: 1990-12-04", "1990"),
        ("born 4 Dec 1990 in a small town", "1990"),
        ("Date of birth: December 4, 1990", "1990"),
        ("lives at 123 main street, apt 4", "main street"),
        ("123 Main St. Suite 200", "main st"),
        ("12 rue de la Paix, Paris", "rue de la"),
        ("Hauptstrasse 5, Berlin", "hauptstrasse"),
        ("Lindenstraße 12a", "lindenstraße"),
        ("calle Mayor 10, Madrid", "mayor"),
        ("Via Roma 12, Milano", "roma"),
        ("9 Quarry Hill Way", "quarry"),
        ("linkedin.com/in/jo-ng", "jo-ng"),
        ("see github.com/jo-ng-dev for code", "jo-ng-dev"),
        ("gitlab.com/jng", "jng"),
        ("www.linkedin.com/in/someone-else", "someone-else"),
        ("Ng, Jo — nurse", "ng,"),
        ("Jo led the night shift", "jo "),
        ("Written by NG.", "ng."),
    ],
)
def test_strip_pii_samples(sample, gone):
    out = ai_boost.strip_pii(sample, ["Jo Ng"])
    assert gone.lower() not in out.lower(), out


@pytest.mark.parametrize(
    "kept",
    [
        "Charge nurse 2019–2021",
        "Charge nurse 2019-2021",
        "ICU 2018 - 2022",
        "Pay $55,000 to $66,000 a year",
        "5 years in a 30-bed unit",
        "Managed 3 teams along the way",
        "Cut costs 15% in 2020",
        "Jan 2019 – Mar 2021",
        "Joined the Ngong project team",  # names only as whole words
        "https://careers.example.com/jobs/123",
        "Took 200 calls a day via phone",
        "Level 2 trauma center, 12 beds",
    ],
)
def test_strip_pii_keeps_work_facts(kept):
    assert ai_boost.strip_pii(kept, ["Jo Ng"]) == kept


def test_strip_pii():
    text = (
        "Dana Fieldcrest\n"
        "dana.f@example.com · (555) 123-4567 · +1 555.987.6543\n"
        "42 Maple Grove Lane, Apt 3B, Springfield · PO Box 77\n"
        "https://www.linkedin.com/in/dana-fieldcrest · https://danafieldcrest.dev/cv\n"
        "https://careers.example.com/jobs/123\n"
        "Registered Nurse 2019-2023, 12 beds, $58,000. Ms. Fieldcrest led a team."
    )
    out = ai_boost.strip_pii(text, ["Dana Fieldcrest"])
    for gone in (
        "Dana",
        "Fieldcrest",
        "example.com ·",
        "123-4567",
        "987",
        "Maple Grove",
        "Box 77",
        "linkedin",
        "danafieldcrest",
    ):
        assert gone.lower() not in out.lower(), (gone, out)
    for kept in (
        "Registered Nurse 2019-2023",
        "12 beds",
        "$58,000",
        "https://careers.example.com/jobs/123",
    ):
        assert kept in out, (kept, out)


async def test_nothing_personal_is_sent(db_session, boosted, fake):
    boosted.name = "Rowan Tillbury"
    db_session.add(
        ApplicationProfile(
            user_id=boosted.id,
            first_name="Rowan",
            last_name="Tillbury",
            email="rowan.t@example.com",
            phone="555-201-7788",
            address_line1="9 Quarry Hill Rd",
            portfolio_url="https://rt-portfolio.example.net",
        )
    )
    await db_session.commit()
    f = fake()
    msgs = [
        {
            "role": "user",
            "content": (
                "ROWAN TILLBURY · rowan.t@example.com · 555-201-7788 · "
                "9 Quarry Hill Rd · rt-portfolio.example.net\nWarehouse lead, 5 years."
            ),
        }
    ]
    assert await ai_boost.ask(boosted, "titles", msgs, Titles)
    sent = json.dumps(f.calls[0]).lower()
    for gone in ("rowan", "tillbury", "rowan.t@", "201-7788", "quarry", "rt-portfolio"):
        assert gone not in sent, gone
    assert "warehouse lead, 5 years." in sent


async def test_logs_carry_no_text(db_session, boosted, fake, caplog):
    fake({M1: ("Charge Nurse", 200)})
    caplog.set_level("DEBUG", logger="app.services.ai_boost")
    msgs = [{"role": "user", "content": "Secret résumé words about ICU nights"}]
    await ai_boost.ask(boosted, "titles", msgs, Titles)
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "ICU" not in logged and "Charge Nurse" not in logged
    assert "titles" in logged


async def test_any_failure_is_silent(db_session, boosted, fake, monkeypatch):
    fake()

    async def broken(*_a, **_k):
        raise RuntimeError("database went away")

    monkeypatch.setattr(allowance, "boost_take", broken)
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None


@pytest.mark.parametrize("how", ["broken", "junk", "ok"])
async def test_callers_session_is_never_touched(
    db_session, boosted, fake, monkeypatch, how
):
    """A suggestion never commits or rolls back the caller's unsaved work."""
    from app.models.collection import Collection

    if how == "broken":

        async def broken(*_a, **_k):
            raise RuntimeError("database went away")

        monkeypatch.setattr(allowance, "boost_take", broken)
    fake({M1: ("junk", 200), M2: ("junk", 200)} if how == "junk" else {})
    pending = Collection(user_id=boosted.id, name="Unsaved folder")
    db_session.add(pending)
    commits, rollbacks = [], []
    monkeypatch.setattr(db_session, "commit", lambda: commits.append(1))
    monkeypatch.setattr(db_session, "rollback", lambda: rollbacks.append(1))

    await ai_boost.ask(boosted, "titles", MSGS, Titles)

    assert commits == [] and rollbacks == []
    assert pending in db_session.new
    monkeypatch.undo()
    await db_session.commit()
    assert await db_session.scalar(
        select(Collection.id).where(Collection.name == "Unsaved folder")
    )


async def test_switch_read_fresh_from_the_database(db_session, boosted, fake):
    """Off in the database stops a call even from a stale copy that says on."""
    f = fake()
    other = async_sessionmaker(bind=db_session.bind, expire_on_commit=False)
    async with other() as s:
        row = await s.get(type(boosted), boosted.id)
        row.smart_boost = False
        await s.commit()
    assert boosted.smart_boost is True  # the caller's copy is stale
    assert await ai_boost.ask(boosted, "titles", MSGS, Titles) is None
    assert f.calls == []


# --------------------------------------------------------------------------- #
# Daily model check
# --------------------------------------------------------------------------- #


async def test_model_check_marks_eol_and_reports_once(engine, db_session, fake):
    f = fake({M1: ("", 410), M2: ("OK", 200)})
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    await ai_boost.check_models(factory)
    assert [c["messages"][0]["content"] for c in f.calls] == ["Say OK."] * 2

    health = await ai_boost.model_health(db_session)
    assert health[M1]["state"] == "eol" and health[M2]["state"] == "ok"
    reports = (await db_session.scalars(select(BugReport))).all()
    assert len(reports) == 1
    assert reports[0].kind == "model_retired"
    assert M1 in reports[0].title

    await ai_boost.check_models(factory)  # still retired: no second report
    db_session.expire_all()
    reports = (await db_session.scalars(select(BugReport))).all()
    assert len(reports) == 1 and reports[0].count == 1

    statuses = {s["name"]: s for s in await ai_boost.model_statuses(db_session)}
    assert statuses[f"AI model {M1}"]["status"] == "down"
    assert statuses[f"AI model {M2}"]["status"] == "healthy"


async def test_model_check_failing_is_not_eol(engine, db_session, fake):
    fake({M1: ("", 503), M2: ("", 401)})
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    await ai_boost.check_models(factory)
    health = await ai_boost.model_health(db_session)
    assert health[M1]["state"] == "failing" and health[M2]["state"] == "failing"
    assert (await db_session.scalars(select(BugReport))).all() == []


async def test_model_check_off_without_key(engine, fake, monkeypatch):
    monkeypatch.setattr(settings, "nvidia_api_key", "")
    f = fake()
    await ai_boost.check_models(async_sessionmaker(bind=engine))
    assert f.calls == []


# --------------------------------------------------------------------------- #
# The switch (GET/PATCH /v1/me/smart-boost)
# --------------------------------------------------------------------------- #


async def test_switch_is_off_by_default(client):
    r = await client.get("/v1/me/smart-boost")
    assert r.status_code == 200
    body = r.json()
    assert body["on"] is False and body["consented_at"] is None
    assert body["available"] is True
    assert set(body["caps_left"]) == {
        "titles",
        "look",
        "answer",
        "reword",
        "suggest",
        "letter",
        "fill",
    }


async def test_turning_on_records_consent_and_off_stops_calls(
    client, db_session, test_user, fake
):
    r = await client.patch("/v1/me/smart-boost", json={"on": True})
    assert r.status_code == 200
    assert r.json()["on"] is True and r.json()["consented_at"]
    f = fake()
    assert await ai_boost.ask(test_user, "titles", MSGS, Titles)
    assert (await client.get("/v1/me/smart-boost")).json()["caps_left"]["titles"] == 4

    r = await client.patch("/v1/me/smart-boost", json={"on": False})
    assert r.json() == {**r.json(), "on": False, "consented_at": None}
    msgs = [{"role": "user", "content": "new"}]
    assert await ai_boost.ask(test_user, "titles", msgs, Titles) is None
    assert len(f.calls) == 1


async def test_switch_rejects_non_bool(client):
    assert (
        await client.patch("/v1/me/smart-boost", json={"on": "yes"})
    ).status_code == 422
    assert (await client.patch("/v1/me/smart-boost", json={})).status_code == 422


async def test_switch_needs_sign_in(anon_client):
    assert (await anon_client.get("/v1/me/smart-boost")).status_code in (401, 403)


# --------------------------------------------------------------------------- #
# The AI writing paths use the same list and fallback (ai_service)
# --------------------------------------------------------------------------- #


class _FakeChat:
    def __init__(self, model: str, script: dict, asked: list):
        self.model, self.script, self.asked = model, script, asked

    async def ainvoke(self, _messages):
        self.asked.append(self.model)
        answer = self.script.get(self.model, "Dear team,")
        if isinstance(answer, Exception):
            raise answer
        return SimpleNamespace(content=answer)


@pytest.fixture
def chat(monkeypatch):
    from app.services import ai_service

    def make(script: dict) -> list:
        asked: list = []
        monkeypatch.setattr(
            ai_service, "_get_client", lambda m: _FakeChat(m, script, asked)
        )
        return asked

    return make


async def test_writing_falls_to_next_model_when_retired(chat, monkeypatch):
    from app.services import ai_service

    # A retired id set as NVIDIA_MODEL goes first, and hands over.
    monkeypatch.setattr(settings, "nvidia_model", "old/retired-model")
    asked = chat({"old/retired-model": Exception("[410] Gone: end of life")})
    # The model call itself (a letter is checked and may be asked for again,
    # spec 069 B: that's tested in test_ai_writing_069b).
    content, _ms, model = await ai_service._invoke_with_model("system", "user")
    assert asked == ["old/retired-model", M1]
    assert (content, model) == ("Dear team,", M1)


async def test_writing_skips_models_the_check_found_retired(db_session, chat):
    from app.services import ai_service

    db_session.add(
        allowance.AppSetting(key=ai_boost.HEALTH_KEY, value={M1: {"state": "eol"}})
    )
    await db_session.commit()
    asked = chat({})
    content, _ms = await ai_service._invoke("system", "user")
    assert asked == [M2] and content == "Dear team,"


async def test_writing_rate_limit_does_not_fall_through(chat):
    from fastapi import HTTPException

    from app.services import ai_service

    asked = chat({M1: Exception("429 Too Many Requests")})
    with pytest.raises(HTTPException) as err:
        await ai_service._invoke("system", "user")
    assert err.value.status_code == 429 and asked == [M1]


async def test_writing_last_model_failing_is_503(chat):
    from fastapi import HTTPException

    from app.services import ai_service

    asked = chat({M1: Exception("[503] busy"), M2: Exception("[404] Not Found")})
    with pytest.raises(HTTPException) as err:
        await ai_service._invoke("system", "user")
    assert err.value.status_code == 503 and asked == [M1, M2]
