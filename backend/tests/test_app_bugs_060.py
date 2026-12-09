"""Spec 060: app fixes, each seen failing first. Invented companies and people."""

import pytest
from httpx import AsyncClient

from app.schemas.scout import CaptureIn
from app.services import scout_runs
from tests.test_mcp_scout import POSTING
from tests.test_scout_results_levels import _run, _url


@pytest.mark.asyncio
class TestResultPay:
    """A result shows the pay its page copy has: the same pay the saved job
    gets, whatever the AI's note says."""

    async def test_result_carries_the_copys_pay(
        self, client: AsyncClient, db_session, test_user
    ):
        run = await _run(db_session, test_user)
        assert await scout_runs.record_capture(
            db_session,
            test_user.id,
            CaptureIn(
                url=_url(1),
                title="Systems Administrator",
                company="Vellacor",
                location="Springfield, IL",
                description=POSTING,
                via="linkedin",
                salary_min=81000,
                salary_max=92000,
                salary_period="yearly",
            ),
        )
        await scout_runs.report_job(
            db_session,
            test_user.id,
            str(run.id),
            _url(1),
            8,
            "fits",
            "Pay not listed",
            facts={"title": "Systems Administrator", "company": "Vellacor"},
        )
        # One with no pay on its page: nothing made up.
        assert await scout_runs.record_capture(
            db_session,
            test_user.id,
            CaptureIn(
                url=_url(2),
                title="Systems Administrator II",
                company="Vellacor West",
                location="Springfield, IL",
                description=POSTING,
                via="linkedin",
            ),
        )
        await scout_runs.report_job(
            db_session,
            test_user.id,
            str(run.id),
            _url(2),
            8,
            "fits",
            "",
            facts={"title": "Systems Administrator II", "company": "Vellacor West"},
        )
        await db_session.commit()

        items = (await client.get("/v1/scout/findings")).json()["items"]
        by_company = {i["company"]: i for i in items}
        paid = by_company["Vellacor"]
        assert (paid["salary_min"], paid["salary_max"], paid["salary_period"]) == (
            81000,
            92000,
            "yearly",
        )
        bare = by_company["Vellacor West"]
        assert bare["salary_min"] is None and bare["salary_max"] is None

        # Kept: the saved job has the very same pay.
        kept = await client.post(f"/v1/scout/findings/{paid['id']}/save", json={})
        assert kept.status_code in (200, 201), kept.text
        saved = (await client.get("/v1/saved-jobs/")).json()
        listing = next(
            s["job_listing"] for s in saved if s["job_listing"]["company"] == "Vellacor"
        )
        assert (listing["salary_min"], listing["salary_max"]) == (81000, 92000)
