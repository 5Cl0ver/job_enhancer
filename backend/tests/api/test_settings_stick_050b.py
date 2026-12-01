"""Settings that stick (spec 050 B): a saved account setting is still there
when the page is loaded again.

Unlike the ``client`` fixture (one shared session, auth overridden), these
requests go through the real sign-in path with a fresh database session per
request, like the live server.
"""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.database import get_db
from app.main import app
from app.middleware import auth
from app.services.users import create_user

EMAIL = "pat.sample@example.com"


@pytest_asyncio.fixture
async def real_client(engine, monkeypatch):
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
    async with factory() as db:
        await create_user(db, email=EMAIL, name="Pat Sample")

    async def fresh_db():
        async with factory() as session:
            yield session

    async def claims(_token: str) -> dict:
        return {"email": EMAIL}

    monkeypatch.setattr(auth, "_decode_token", claims)
    app.dependency_overrides[get_db] = fresh_db
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://testserver",
        headers={"Authorization": "Bearer signed-in"},
    ) as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_follow_up_days_saved_and_read_back(real_client: AsyncClient):
    saved = await real_client.patch("/v1/users/me", json={"follow_up_days": 5})
    assert saved.status_code == 200
    assert saved.json()["follow_up_days"] == 5
    # The page loaded again: a new request, a new session.
    again = await real_client.get("/v1/users/me")
    assert again.json()["follow_up_days"] == 5


@pytest.mark.asyncio
async def test_other_account_saves_never_undo_follow_up_days(
    real_client: AsyncClient,
):
    await real_client.patch("/v1/users/me", json={"follow_up_days": 5})
    # Another card saving only its own setting.
    r = await real_client.patch("/v1/users/me", json={"review_resumes": False})
    assert r.json()["follow_up_days"] == 5
    assert (await real_client.get("/v1/users/me")).json()["follow_up_days"] == 5
