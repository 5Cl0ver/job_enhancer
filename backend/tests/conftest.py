"""Pytest fixtures for the Job Enhancer backend test suite.

Each test gets a fresh in-memory SQLite database. The `client` fixture is
authenticated as a regular user (auth dependency overridden); use
`admin_client` for admin routes and `anon_client` to test 401 behavior.
"""

import os

# Before any app import: tests never see a real database or a real key, even
# with a backend/.env on the machine (settings read the environment first).
os.environ.update(
    {
        "DATABASE_URL": "sqlite+aiosqlite:///:memory:",
        "SUPABASE_URL": "https://example.supabase.co",
        "SUPABASE_JWT_SECRET": "",
        "NVIDIA_API_KEY": "test",
        "ADZUNA_APP_ID": "test",
        "ADZUNA_APP_KEY": "test",
        "JSEARCH_API_KEY": "test",
        "MAIL_ENC_KEY": "",
        "GITHUB_TOKEN": "",
        "MCP_PUBLIC_URL": "",
        "ADMIN_EMAIL": "",
    }
)

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool

from app.database import get_db
from app.main import app
from app.middleware.auth import get_current_user, get_user_or_pass
from app.models import Base
from app.models.user import User
from app.services.users import create_user

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"


def _postgres_lengths(session, flush_context, instances):
    """SQLite never checks a String(n) length; Postgres refuses the write
    (spec 090: a 21-character needs_look mark in a 20-wide column answered
    500 on Postgres while every test passed). Every flush in every test is
    checked here the way Postgres would check it."""
    from sqlalchemy import String

    bad = []
    for obj in list(session.new) + list(session.dirty):
        table = getattr(obj, "__table__", None)
        if table is None:
            continue
        for col in table.columns:
            length = getattr(col.type, "length", None)
            if not isinstance(col.type, String) or not length:
                continue
            value = getattr(obj, col.key, None)
            if isinstance(value, str) and len(value) > length:
                bad.append(
                    f"{table.name}.{col.name} ({len(value)} > {length}): {value[:60]!r}"
                )
    if bad:
        raise AssertionError("Postgres would refuse: " + "; ".join(bad))


@pytest.fixture(autouse=True, scope="session")
def postgres_lengths():
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    event.listen(Session, "before_flush", _postgres_lengths)
    yield
    event.remove(Session, "before_flush", _postgres_lengths)


@pytest_asyncio.fixture
async def engine():
    """Fresh in-memory database per test — full isolation."""
    engine = create_async_engine(
        TEST_DATABASE_URL,
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()


@pytest_asyncio.fixture
async def db_session(engine):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    async with factory() as session:
        yield session


@pytest_asyncio.fixture
async def test_user(db_session: AsyncSession) -> User:
    """Regular user with default collection + 8 default stages seeded.

    An account from before spec 088: not moved to the profile store
    (``profile_store_since`` unset), so the many tests written for the legacy
    path keep testing it. Since 088 a new account starts on the store; the
    tests for that path set ``profile_store_since`` themselves (and
    ``tests/test_on_for_everyone_088.py`` checks a new account)."""
    user = await create_user(db_session, email="user@test.dev", name="Test User")
    user.profile_store_since = None
    await db_session.commit()
    return user


@pytest_asyncio.fixture
async def admin_user(db_session: AsyncSession) -> User:
    return await create_user(
        db_session,
        email="admin@test.dev",
        name="Admin",
        admin_email="admin@test.dev",
    )


def _make_client(db_session: AsyncSession, user: User | None):
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    if user is not None:
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_user_or_pass] = lambda: user
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


@pytest_asyncio.fixture
async def email_runs(engine, monkeypatch):
    """Email checks (spec 058) run in sessions of their own: in a test, on the
    test's database. Waits for (or ends) any still going at the end."""
    from app.services import email_scan_runs

    maker = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr(email_scan_runs, "sessions", lambda: maker)
    monkeypatch.setattr(email_scan_runs, "RECONNECT_WAIT_S", 0.0)
    email_scan_runs.begin()
    yield email_scan_runs
    for task in list(email_scan_runs._TASKS.values()):
        task.cancel()
    await email_scan_runs.wait_all()
    email_scan_runs.begin()


@pytest_asyncio.fixture
async def client(db_session: AsyncSession, test_user: User, email_runs):
    """HTTP client authenticated as a regular user."""
    async with _make_client(db_session, test_user) as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def admin_client(db_session: AsyncSession, admin_user: User):
    """HTTP client authenticated as the admin."""
    async with _make_client(db_session, admin_user) as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def anon_client(db_session: AsyncSession):
    """HTTP client with NO authentication — for 401 tests."""
    async with _make_client(db_session, None) as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def ai_on(monkeypatch):
    """AI writing on (the default since 2026-12-17); kept so tests say they need it."""
    from app.config import settings

    monkeypatch.setattr(settings, "ai_writing_on", True)


@pytest_asyncio.fixture
async def boost_on(monkeypatch, db_session: AsyncSession, test_user: User):
    """Smart boost on for the test user, with a (fake) AI key on the server."""
    from app.config import settings

    monkeypatch.setattr(settings, "nvidia_api_key", "test")
    test_user.smart_boost = True
    await db_session.commit()


@pytest.fixture(autouse=True)
def _no_github_releases():
    """Never ask GitHub for the newest Job Catcher in a test: "none known yet"
    unless a test sets it (test_extension_connect resets the cache itself)."""
    from app.services import releases

    releases._cache.update(next=float("inf"), value=None, failing=False)
    yield
    releases.reset_cache()


@pytest.fixture(autouse=True)
def _no_slow_models_carried():
    """A model a test timed out is skipped for ten minutes (090 FR-201):
    never into the next test."""
    from app.services import ai_boost

    ai_boost._SLOW.clear()
    yield
    ai_boost._SLOW.clear()


@pytest.fixture(autouse=True)
def _no_real_database_for_server_errors(monkeypatch):
    """A 500 in a test is kept by ``catch_server_error`` in a session of its
    own (``AsyncSessionLocal``): with a real DATABASE_URL in .env that would
    write to it. Tests never get one (test_bug_reports_caught sets its own)."""
    from app.services import bug_reports

    def _refuse():
        raise RuntimeError("no real database in tests")

    monkeypatch.setattr(bug_reports, "_sessions", _refuse)


@pytest.fixture(autouse=True)
def _no_real_database_for_rescore(monkeypatch):
    """Bot results scored again after a change (spec 050 C) use sessions of
    their own: never the real database in a test."""
    from app.services.bots import rescore

    def _refuse():
        raise RuntimeError("no real database in tests")

    monkeypatch.setattr(rescore, "_sessions", _refuse)


@pytest.fixture(autouse=True)
def _no_real_database_for_email_checks(monkeypatch):
    """Email checks (spec 058) use sessions of their own: never the real
    database in a test (the ``email_runs`` fixture gives them the test's)."""
    from app.services import email_scan_runs

    def _refuse():
        raise RuntimeError("no real database in tests")

    monkeypatch.setattr(email_scan_runs, "sessions", _refuse)


@pytest.fixture(autouse=True)
def _no_real_database_for_pieces_follow(monkeypatch):
    """Pieces read again after the main résumé changed (spec 050 B) use
    sessions of their own: never the real database in a test."""
    from app.services import resume_choice

    def _refuse():
        raise RuntimeError("no real database in tests")

    monkeypatch.setattr(resume_choice, "_sessions", _refuse)


@pytest.fixture(autouse=True)
def _no_real_database_for_smart_boost(monkeypatch):
    """Smart boost (spec 049) uses sessions of its own too: never the real
    database in a test (test_smart_boost_049i points it at the test one)."""
    from app.services import ai_boost

    def _refuse():
        raise RuntimeError("no real database in tests")

    monkeypatch.setattr(ai_boost, "_sessions", _refuse)


@pytest.fixture(autouse=True)
def _fresh_ai_bucket():
    """The one shared AI bucket and its breaker (spec 087, ai_bucket) are
    process-wide: every test starts with them full and closed."""
    from app.services import ai_bucket

    ai_bucket.reset()
    yield
    ai_bucket.reset()
