"""Fixtures shared by the job bot tests (spec 046)."""

import uuid

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.resume_track import ResumeTrack
from app.services.bots import engine as bot_engine


@pytest_asyncio.fixture
async def sessions(engine):
    """New sessions on the test database (the engine's own, Job Catcher's)."""
    return async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


@pytest_asyncio.fixture
async def track(db_session, test_user):
    t = ResumeTrack(
        id=uuid.uuid4(),
        user_id=test_user.id,
        name="IT Support",
        target_titles=["IT Support Specialist", "Help Desk Analyst"],
        key_skills=["Active Directory", "Microsoft 365", "Windows"],
        levels=["entry", "mid"],
        years=3,
        skip_rules={"exclude": ["Intern"]},
    )
    db_session.add(t)
    await db_session.commit()
    return t


@pytest.fixture(autouse=True)
def _no_waits(monkeypatch):
    """Retries back off instantly in tests."""

    async def instant(_seconds):
        return None

    monkeypatch.setattr(bot_engine, "_sleep", instant)


@pytest_asyncio.fixture
async def boards_on(db_session, test_user):
    """The account's "Job boards in your browser" switch on (spec 082): the
    board tests need it, since it's off by default."""
    test_user.browser_boards = True
    await db_session.commit()
    return test_user
