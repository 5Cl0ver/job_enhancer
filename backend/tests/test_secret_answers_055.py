"""Spec 055 row 1: one-time codes, passwords, PINs, cards and SSNs are never
stored as remembered answers, and one an older Job Catcher stored is never
handed out again (the bundle, the answer list, the AI's text) — with no row
deleted. Invented person and codes only."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.custom_answer import CustomAnswer
from app.services import boost_rules
from app.services.apply_learn import _never
from app.services.secret_answers import (
    is_secret_answer,
    is_secret_question,
    without_secrets,
)

OLD_CODE = "399723"
SHIFT = {
    "question_key": "which shift do you prefer",
    "question_text": "Which shift do you prefer?",
    "answer": "Mornings",
}


class TestTheWords:
    @pytest.mark.parametrize(
        "q",
        [
            "Verification Code",
            "Enter the Verification Code",
            "Verification Code sent to your email address",
            "One-time passcode",
            "Enter OTP",
            "Security code",
            "Confirmation code",
            "Enter the code we sent",
            "Password",
            "PIN",
            "Security question",
            "Mother's maiden name",
            "Card number",
            "CVV",
            "Social Security Number",
            "SSN",
            "SIN",
        ],
    )
    def test_secrets(self, q):
        assert is_secret_question(q)

    @pytest.mark.parametrize(
        "q",
        [
            "Zip/Postal code",
            "PIN code",
            "Promo code",
            "Referral code",
            "Country code",
            "Do you have a security clearance?",
            "Pinterest profile",
            "How did you hear about us?",
            "Years of experience with code reviews",
        ],
    )
    def test_not_secrets(self, q):
        assert not is_secret_question(q)

    def test_keys_with_a_site_or_essay_prefix(self):
        assert is_secret_answer("careers.example|enter the verification code", "")
        assert is_secret_answer("verification code", None)
        assert not is_secret_answer("careers.example|which shift do you prefer", "")

    def test_without_secrets_keeps_order(self):
        rows = [
            CustomAnswer(
                question_key="verification code", question_text="Verification Code"
            ),
            CustomAnswer(
                question_key="which shift do you prefer", question_text="Which shift?"
            ),
        ]
        assert [r.question_key for r in without_secrets(rows)] == [
            "which shift do you prefer"
        ]

    def test_apply_learning_and_ai_drafts_refuse_codes(self):
        assert _never("Enter the Verification Code", OLD_CODE, "")
        assert (
            boost_rules.private_kind("Enter the Verification Code")
            == boost_rules.SECRET
        )


@pytest.mark.asyncio
class TestNeverStored:
    async def test_put_leaves_a_code_out_and_keeps_the_rest(
        self, client: AsyncClient, db_session
    ):
        res = await client.put(
            "/v1/users/me/custom-answers",
            json={
                "answers": [
                    {
                        "question_key": "verification code",
                        "question_text": "Verification Code",
                        "answer": OLD_CODE,
                    },
                    {
                        "question_key": "careers.example|one time passcode",
                        "question_text": "One-time passcode",
                        "answer": OLD_CODE,
                    },
                    SHIFT,
                ]
            },
        )
        assert res.status_code == 200
        assert OLD_CODE not in res.text
        keys = set(await db_session.scalars(select(CustomAnswer.question_key)))
        assert keys == {"which shift do you prefer"}


@pytest.mark.asyncio
class TestNeverReturned:
    async def _stored_before(self, db_session, test_user):
        """A code an older Job Catcher stored (before 0.61.0)."""
        db_session.add(
            CustomAnswer(
                user_id=test_user.id,
                question_key="verification code",
                question_text="Verification Code",
                answer=OLD_CODE,
            )
        )
        db_session.add(
            CustomAnswer(
                user_id=test_user.id,
                question_key="enter the verification code",
                question_text="Enter the Verification Code",
                answer=OLD_CODE,
            )
        )
        db_session.add(CustomAnswer(user_id=test_user.id, **SHIFT))
        await db_session.commit()

    async def test_bundle_and_list_never_return_it_and_no_row_is_deleted(
        self, client: AsyncClient, db_session, test_user
    ):
        await self._stored_before(db_session, test_user)
        bundle = await client.get("/v1/autofill/bundle")
        assert OLD_CODE not in bundle.text
        assert [a["question_key"] for a in bundle.json()["answers"]] == [
            "which shift do you prefer"
        ]
        listed = await client.get("/v1/users/me/custom-answers")
        assert OLD_CODE not in listed.text
        assert [a["question_key"] for a in listed.json()] == [
            "which shift do you prefer"
        ]
        # Nothing was deleted or edited: the rows are just never used.
        assert len(list(await db_session.scalars(select(CustomAnswer)))) == 3

    async def test_saving_another_answer_never_hands_the_old_code_back(
        self, client: AsyncClient, db_session, test_user
    ):
        await self._stored_before(db_session, test_user)
        res = await client.put(
            "/v1/users/me/custom-answers",
            json={"answers": [{**SHIFT, "answer": "Evenings"}]},
        )
        assert res.status_code == 200
        assert OLD_CODE not in res.text
