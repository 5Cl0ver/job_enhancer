"""Sign-up asks for a name (spec 061, US5).

The sign-up form sends the name as Supabase ``user_metadata.full_name``; the
account is made on the first signed-in request, and its name comes from
there. Invented data only.
"""

import pytest
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select

from app.middleware import auth
from app.models.user import User


@pytest.mark.asyncio
async def test_sign_up_name_becomes_the_account_name(db_session, monkeypatch):
    async def claims(_token: str) -> dict:
        return {
            "email": "wren.tester@example.com",
            "user_metadata": {"full_name": "Wren Tester"},
        }

    monkeypatch.setattr(auth, "_decode_token", claims)
    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials="a.b.c")
    user = await auth._resolve_user(creds, db_session, allow_pass=False)
    assert user.name == "Wren Tester"
    saved = (
        await db_session.execute(
            select(User).where(User.email == "wren.tester@example.com")
        )
    ).scalar_one()
    assert saved.name == "Wren Tester"


@pytest.mark.asyncio
async def test_no_name_is_fine(db_session, monkeypatch):
    async def claims(_token: str) -> dict:
        return {"email": "sam.example@example.com", "user_metadata": {}}

    monkeypatch.setattr(auth, "_decode_token", claims)
    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials="a.b.c")
    user = await auth._resolve_user(creds, db_session, allow_pass=False)
    assert user.name is None
