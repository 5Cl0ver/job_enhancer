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
    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(migrate, "sessions", lambda: maker)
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
