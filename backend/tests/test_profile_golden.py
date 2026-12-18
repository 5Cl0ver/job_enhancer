"""Golden tests (spec 083, T015): every old endpoint answers as today with
the switch off, and with it on answers the same apart from the intended
differences in plan.md."""

from datetime import UTC, datetime

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.application_profile import ApplicationProfile
from app.models.apply import ProfileFact
from app.models.custom_answer import CustomAnswer
from app.models.resume import Resume
from app.profile import migrate, switch
from app.services import master_profile

T0 = datetime(2026, 11, 1, tzinfo=UTC)
VETERAN = {"on": True, "choices": ["I am not a protected veteran"]}


def _resume(user, *, master, active, text, jobs):
    return Resume(
        user_id=user.id,
        filename=f"{text}.pdf",
        mime_type="application/pdf",
        file_size_bytes=1,
        extracted_text=text,
        is_master=master,
        is_active=active,
        parsed_history={"jobs": jobs},
        parsed_history_at=T0,
    )


@pytest.fixture
async def owner(db_session, test_user):
    db = db_session
    db.add(
        ApplicationProfile(
            user_id=test_user.id,
            first_name="Robin",
            last_name="Vale",
            email="robin@work.dev",
            phone="+1 555 0100",
            city="Fernwick",
            state="OR",
            min_pay={"amount": 90000, "currency": "USD", "period": "year"},
            desired_salary=95000,
            authorized_to_work=True,
            how_heard="LinkedIn",
            sensitive_answers={"veteran": VETERAN},
            avoid_words=["senior"],
            notice_period="2 weeks",
            updated_at=T0,
        )
    )

    def ca(key, text, answer, **kw):
        return CustomAnswer(
            user_id=test_user.id,
            question_key=key,
            question_text=text,
            answer=answer,
            updated_at=T0,
            **kw,
        )

    db.add_all(
        [
            ca(
                "what is your favourite colour",
                "What is your favourite colour?",
                "Green",
            ),
            ca(
                "careers.acme.com|desired salary",
                "Desired salary",
                "100,000",
                host="careers.acme.com",
            ),
            ca(
                "essay|tell us about a project you led",
                "Tell us about a project you led",
                "I led a migration.",
            ),
            ca(
                "boards.greenhouse.io/acme|why do you want to work here",
                "Why do you want to work here?",
                "Your mission",
            ),
            ca(
                "how many years of python",
                "How many years of Python?",
                "6",
                source="claude",
            ),
        ]
    )
    db.add(
        ProfileFact(
            user_id=test_user.id,
            question="What was your best project?",
            answer="The billing rebuild",
        )
    )
    db.add_all(
        [
            _resume(
                test_user,
                master=False,
                active=True,
                text="usual",
                jobs=[{"title": "Clerk", "company": "Old Co"}],
            ),
            _resume(
                test_user,
                master=True,
                active=False,
                text="master",
                jobs=[{"title": "Engineer", "company": "Northwind"}],
            ),
        ]
    )
    await db.commit()
    return test_user


URLS = (
    "/v1/users/me/application-profile",
    "/v1/users/me/custom-answers",
    "/v1/users/me/looking-for",
    "/v1/profile-facts",
    "/v1/autofill/bundle",
)


async def _collect(client, db, user) -> dict:
    out = {}
    for url in URLS:
        r = await client.get(url)
        assert r.status_code == 200, (url, r.text)
        out[url] = r.json()
    out["master"] = await master_profile.profile_text(db, user)
    return out


def _answers(bundle) -> dict:
    return {
        a["question_key"]: (a["answer"], a.get("source")) for a in bundle["answers"]
    }


def _rows(rows) -> set:
    return {
        (r["question_key"], r["question_text"], r["answer"], r["source"]) for r in rows
    }


@pytest.fixture
async def moved(owner, db_session, engine, monkeypatch):
    """Today's answers, then the owner moved into the store."""
    from app.profile import matcher_switch

    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(migrate, "sessions", lambda: maker)
    # These goldens start from the matcher off (spec 088 made no row "on");
    # the matcher tests below turn it on themselves.
    await matcher_switch.set_setting(db_session, mode="off")
    await db_session.commit()
    return owner


async def test_switch_off_is_today(client, db_session, moved):
    today = await _collect(client, db_session, moved)
    await migrate.run_user(db_session, moved, "apply")
    await db_session.commit()
    for mode in ("off", "shadow"):
        await switch.set_mode(db_session, mode)
        await db_session.commit()
        assert await _collect(client, db_session, moved) == today, mode


async def test_switch_on_is_today_plus_the_intended_differences(
    client, db_session, moved
):
    today = await _collect(client, db_session, moved)
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    now = await _collect(client, db_session, moved)

    # The Me pages read the same values.
    profile_url, answers_url, wants_url, facts_url, bundle_url = URLS
    today_profile = dict(today[profile_url])
    now_profile = dict(now[profile_url])
    # (2) One pay figure: desired_salary is pay.expected (min_pay won).
    assert today_profile.pop("desired_salary") == 95000
    assert now_profile.pop("desired_salary") == 90000
    assert now_profile == today_profile
    assert now[wants_url] == today[wants_url]
    # (2) The per-site pay answer is gone from My answers and the bundle.
    pay_key = "careers.acme.com|desired salary"
    assert _rows(now[answers_url]) == {
        r for r in _rows(today[answers_url]) if r[0] != pay_key
    }
    assert {(f["id"], f["question"], f["answer"]) for f in now[facts_url]} == {
        (f["id"], f["question"], f["answer"]) for f in today[facts_url]
    }

    t, n = today[bundle_url], now[bundle_url]
    # (1) The bundle's email is the profile email, not the sign-in email.
    assert t["email"] == "user@test.dev" and n["email"] == "robin@work.dev"
    # (2) One pay figure in the bundle; no per-site pay answer.
    assert n["profile"]["desired_salary"] == 90000
    assert pay_key in _answers(t) and pay_key not in _answers(n)
    # (3) Work history from the master résumé; the usual file still uploads.
    assert t["history"]["jobs"][0]["company"] == "Old Co"
    assert n["history"]["jobs"][0]["company"] == "Northwind"
    assert n["resume"] == t["resume"]
    # (4) Facts reach Job Catcher.
    assert _answers(n)["what was your best project"] == ("The billing rebuild", None)
    # Everything else Job Catcher had is still there, the same.
    for key, value in _answers(t).items():
        if key != pay_key:
            assert _answers(n)[key] == value, key
    # (5) Two keys are added; the rest of the bundle's keys are the same.
    assert set(n) - set(t) == {"catalog_version", "fields"}
    assert n["catalog_version"] == 1 and n["version"] != t["version"]
    for key in ("taught", "promoted", "ai_writing", "smart_boost", "rules"):
        assert n[key] == t[key], key
    t_profile = {k: v for k, v in t["profile"].items() if k != "desired_salary"}
    n_profile = {k: v for k, v in n["profile"].items() if k != "desired_salary"}
    assert n_profile == t_profile

    # (1, 8) Claude's text: the profile email, one pay line, no sensitive line.
    master = now["master"]
    assert "- Email: robin@work.dev" in master and "user@test.dev" not in master
    assert "Authorized to work" not in master and "veteran" not in master.lower()
    assert "95,000" not in master and "90,000" in master
    assert '"What was your best project?" -> The billing rebuild' in master


async def test_changed_false_stays_cheap(client, db_session, moved):
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    first = (await client.get("/v1/autofill/bundle")).json()
    again = (
        await client.get("/v1/autofill/bundle", params={"version": first["version"]})
    ).json()
    assert again["changed"] is False and again["version"] == first["version"]
    # A change in the store moves the version.
    r = await client.put("/v1/profile/fields/address.city", json={"value": "Portland"})
    assert r.status_code == 200
    third = (
        await client.get("/v1/autofill/bundle", params={"version": first["version"]})
    ).json()
    assert third["changed"] is True and third["profile"]["city"] == "Portland"


# ── spec 084, T014: the matcher's part of the bundle ──────────────────────
async def test_matcher_off_or_shadow_is_083s_bundle_plus_the_matcher_key(
    client, db_session, moved
):
    from app.profile import matcher_switch

    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    bundle_url = URLS[-1]
    first = (await client.get(bundle_url)).json()
    assert first["matcher"] == {"mode": "off", "index_etag": None, "ai": "off"}
    base = {k: v for k, v in first.items() if k != "matcher"}
    cases = [
        ({"mode": "off"}, "off"),
        ({"mode": "shadow"}, "shadow"),
        ({"mode": "pilot", "pilot_users": []}, "shadow"),
    ]
    for setting, mode in cases:
        await matcher_switch.set_setting(db_session, **setting)
        await db_session.commit()
        got = (await client.get(bundle_url)).json()
        assert {k: v for k, v in got.items() if k != "matcher"} == base, setting
        assert got["matcher"]["mode"] == mode
        assert (got["matcher"]["index_etag"] is None) == (mode == "off")
        # The rest of today's 083 endpoints are unchanged too.
        for url in URLS[:-1]:
            assert (await client.get(url)).status_code == 200


async def test_matcher_key_on_every_reply(client, db_session, moved, monkeypatch):
    from app.config import settings
    from app.profile import match_index, matcher_switch

    monkeypatch.setattr(settings, "nvidia_api_key", "test-key")
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await matcher_switch.set_setting(db_session, mode="shadow", ai="on")
    await db_session.commit()
    first = (await client.get("/v1/autofill/bundle")).json()
    etag = await match_index.etag(db_session, moved.id)
    assert first["matcher"] == {"mode": "shadow", "index_etag": etag, "ai": "on"}
    again = (
        await client.get("/v1/autofill/bundle", params={"version": first["version"]})
    ).json()
    assert again["changed"] is False
    assert again["matcher"] == first["matcher"]


async def test_store_off_bundle_carries_matcher_off(client, db_session, owner):
    from app.profile import matcher_switch

    await matcher_switch.set_setting(db_session, mode="on", ai="on")
    await db_session.commit()
    got = (await client.get("/v1/autofill/bundle")).json()
    assert got["matcher"] == {"mode": "off", "index_etag": None, "ai": "off"}
    assert "job_fields" not in got and "needs_confirm" not in got


async def test_matcher_on_adds_its_parts_and_moves_the_version(
    client, db_session, moved
):
    from app.profile import matcher_switch

    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    before = (await client.get("/v1/autofill/bundle")).json()
    await matcher_switch.set_setting(
        db_session, mode="pilot", pilot_users=[str(moved.id)]
    )
    await db_session.commit()
    # A Job Catcher holding the 083 version gets the new bundle at once.
    got = (
        await client.get("/v1/autofill/bundle", params={"version": before["version"]})
    ).json()
    assert got["changed"] is True and got["version"] != before["version"]
    assert got["matcher"]["mode"] == "on" and got["matcher"]["index_etag"]
    assert set(got) - set(before) == {"job_fields", "needs_confirm"}
    assert got["fields"]["contact.full_name"] == {
        "value": "Robin Vale",
        "value_text": "Robin Vale",
        "source": "derived",
        "confirmed": True,
        "scope": "everywhere",
        "company_key": None,
    }
    for key, value in before["fields"].items():
        assert got["fields"][key] == value, key


async def test_matcher_on_bundle_moves_with_the_day_and_leaves_today_to_the_page(
    client, db_session, moved, monkeypatch
):
    """data-model 5: the version changes when ``fields`` change. A derived
    age changes with the day; today's date is worked out by Job Catcher in
    the user's own time zone (``COMPUTED_KEYS``), never by the server."""
    from datetime import date

    from app.profile import matcher_switch, read

    class Day(date):
        now = date(2026, 12, 16)

        @classmethod
        def today(cls):
            return cls.now

    monkeypatch.setattr(read, "date", Day)
    monkeypatch.setattr(read, "server_day", lambda: Day.now)
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await matcher_switch.set_setting(
        db_session, mode="pilot", pilot_users=[str(moved.id)]
    )
    await db_session.commit()
    first = (await client.get("/v1/autofill/bundle")).json()
    assert "app.today_date" not in first["fields"]
    same = (
        await client.get("/v1/autofill/bundle", params={"version": first["version"]})
    ).json()
    assert same["changed"] is False
    Day.now = date(2026, 12, 17)
    nxt = (
        await client.get("/v1/autofill/bundle", params={"version": first["version"]})
    ).json()
    assert nxt["changed"] is True and nxt["version"] != first["version"]
    # With the matcher off the version is 083's: no day in it.
    await matcher_switch.set_setting(db_session, mode="off", pilot_users=[])
    await db_session.commit()
    off = (await client.get("/v1/autofill/bundle")).json()
    Day.now = date(2026, 12, 18)
    again = (
        await client.get("/v1/autofill/bundle", params={"version": off["version"]})
    ).json()
    assert again["changed"] is False


async def test_matcher_on_bundle_works_the_age_out_on_the_users_own_day(
    client, db_session, moved, monkeypatch
):
    """``?today=`` (084, PR 1 review): Job Catcher may say what day it is
    where the user is. Within a day of the server's UTC date it is used for
    the derived age and the version; otherwise the server's date is."""
    from datetime import date

    from app.profile import matcher_switch, read, write

    monkeypatch.setattr(read, "server_day", lambda: date(2026, 12, 16))
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await matcher_switch.set_setting(
        db_session, mode="pilot", pilot_users=[str(moved.id)]
    )
    await write.set_answer(
        db_session, moved.id, "age.birth_date", "2000-12-17", source="you"
    )
    await db_session.commit()

    async def get(today=None):
        params = {"today": today} if today else {}
        return (await client.get("/v1/autofill/bundle", params=params)).json()

    server = await get()
    assert server["fields"]["age.years"]["value"] == 25
    mine = await get("2026-12-17")  # already the 17th where the user is
    assert mine["fields"]["age.years"]["value"] == 26
    assert mine["version"] != server["version"]
    assert (await get("2026-12-16"))["version"] == server["version"]
    for strange in (
        "2026-12-20",
        "2026-12-14",
        "not-a-day",
        "2026-13-01",
        "2026-12-17T08:30:00+05:30",
        "y" * 300,
    ):
        got = await get(strange)
        assert got["fields"]["age.years"]["value"] == 25, strange
        assert got["version"] == server["version"], strange
    # Held version + the user's day: unchanged while the day is the same.
    again = (
        await client.get(
            "/v1/autofill/bundle",
            params={"version": mine["version"], "today": "2026-12-17"},
        )
    ).json()
    assert again["changed"] is False


async def test_matcher_off_bundle_ignores_today(client, db_session, moved):
    """Switch off: ``today`` changes nothing, byte for byte."""
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await db_session.commit()
    plain = (await client.get("/v1/autofill/bundle")).content
    for today in (
        "2026-12-17",
        "2026-12-17T08:30:00+05:30",  # a full ISO date and time
        "x" * 500,  # junk, however long
        "",
    ):
        r = await client.get("/v1/autofill/bundle", params={"today": today})
        assert r.status_code == 200, today[:40]
        assert r.content == plain, today[:40]


async def test_the_bundle_reads_the_store_switch_and_matcher_setting_once(
    client, db_session, moved, monkeypatch
):
    """PR 1 review: the matcher part reuses the request's ``uses_store``
    and reads the ``profile_matcher`` setting once (mode and AI)."""
    from app.config import settings
    from app.profile import matcher_switch

    monkeypatch.setattr(settings, "nvidia_api_key", "test-key")
    await migrate.run_user(db_session, moved, "apply")
    await switch.set_mode(db_session, "on")
    await matcher_switch.set_setting(db_session, mode="shadow", ai="on")
    await db_session.commit()
    calls = {"uses_store": 0, "setting": 0}
    real_uses, real_setting = switch.uses_store, matcher_switch.setting

    async def uses_store(db, user):
        calls["uses_store"] += 1
        return await real_uses(db, user)

    async def setting(db):
        calls["setting"] += 1
        return await real_setting(db)

    monkeypatch.setattr(switch, "uses_store", uses_store)
    monkeypatch.setattr(matcher_switch, "setting", setting)
    got = (await client.get("/v1/autofill/bundle")).json()
    assert got["matcher"]["mode"] == "shadow" and got["matcher"]["ai"] == "on"
    assert calls["setting"] == 1
    # The matcher part itself never asks the store switch again.
    from app.api.v1 import autofill

    calls.update(uses_store=0, setting=0)
    part = await autofill._matcher_part(db_session, moved, True)
    assert part == got["matcher"]
    assert calls == {"uses_store": 0, "setting": 1}
    calls.update(setting=0)
    off = await autofill._matcher_part(db_session, moved, False)
    assert off == {"mode": "off", "index_etag": None, "ai": "off"}
    assert calls == {"uses_store": 0, "setting": 0}
