"""Spec 056 (C): saving jobs.

- C3: a careers site's name is never the company ("Quillon Careers" is
  Quillon) and entities a site's data escaped twice ("&amp;#xa0;") are
  characters, on every save.
- C5: the same posting saved again is the one job brought up to date, never a
  second (or third) copy, whatever the page called the company this time. A
  link many jobs share (a careers page) still never decides alone.

Invented companies and places throughout.
"""

import pytest

from app.services import job_facts, site_names
from app.services.scout_dedupe import sure_posting_key

LINKEDIN = "https://www.linkedin.com/jobs/view/4000000077/"


def _job(**over):
    return {
        "url": LINKEDIN,
        "title": "Desktop Support Technician I",
        "company": "Quillon Northwest",
        "location": "Fernwick, QX",
        "description": "Support the desks of Quillon's Fernwick office.",
        "origin": "extension",
        **over,
    }


async def _mine(client):
    return (await client.get("/v1/saved-jobs/")).json()


class TestCareersSiteName:
    @pytest.mark.parametrize(
        ("given", "kept"),
        [
            ("Quillon Careers", "Quillon"),
            ("Quillon Jobs", "Quillon"),
            ("Quillon Career Site", "Quillon"),
            ("Quillon", "Quillon"),
            ("Careers", "Careers"),  # nothing left: as it was
            ("LinkedIn Jobs", "LinkedIn Jobs"),  # refused by the save, not renamed
            ("Jobsworth Labs", "Jobsworth Labs"),
        ],
    )
    def test_without_careers_site(self, given, kept):
        assert site_names.without_careers_site(given) == kept

    @pytest.mark.asyncio
    async def test_a_save_keeps_the_employer(self, client):
        r = await client.post(
            "/v1/saved-jobs/manual",
            json=_job(
                url="https://jobs.quillon.example/en/jobs/7001/",
                company="Quillon Careers",
            ),
        )
        assert r.status_code == 201, r.text
        assert r.json()["job_listing"]["company"] == "Quillon"

    @pytest.mark.asyncio
    async def test_a_job_sites_name_is_still_refused(self, client):
        r = await client.post(
            "/v1/saved-jobs/manual", json=_job(company="LinkedIn Jobs")
        )
        assert r.status_code == 422


class TestEntities:
    def test_escaped_twice_is_a_space_between_paragraphs(self):
        text = "What you'll bring\n&#xa0;\nWe win with inclusion\n&amp;#xa0;\nQuillon’s culture"
        assert job_facts.decode_entities(text) == (
            "What you'll bring\n\nWe win with inclusion\n\nQuillon’s culture"
        )

    def test_word_for_word_without_any(self):
        text = "Tools  we use:\n\n\n- R & D"
        assert job_facts.decode_entities(text) is text

    @pytest.mark.asyncio
    async def test_every_save_decodes_them(self, client):
        r = await client.post(
            "/v1/saved-jobs/manual",
            json=_job(
                description="Benefits &amp;amp; perks\n&#xA0;\nQuillon &#8212; Fernwick"
            ),
        )
        assert (
            r.json()["job_listing"]["description"]
            == "Benefits & perks\n\nQuillon — Fernwick"
        )


class TestSurePostingKey:
    @pytest.mark.parametrize(
        ("url", "key"),
        [
            (LINKEDIN, "linkedin.com/jobs/view/4000000077"),
            (
                "https://www.linkedin.com/jobs/view/4000000077/?original_referer=",
                "linkedin.com/jobs/view/4000000077",
            ),
            (
                "https://www.linkedin.com/jobs/search/?keywords=desk&currentJobId=4000000077",
                "linkedin.com/jobs/view/4000000077",
            ),
            (
                "https://www.indeed.com/viewjob?jk=ABC123def&from=app",
                "indeed.com/viewjob?jk=abc123def",
            ),
            (
                "https://careers-quillon.icims.com/jobs/10001/help-desk-analyst-i/job?hub=6&jan1offset=-480",
                "careers-quillon.icims.com/jobs/10001",
            ),
            (
                "https://careers-quillon.icims.com/jobs/10001/help-desk-analyst-i/candidate",
                "careers-quillon.icims.com/jobs/10001",
            ),
            (
                "https://www.google.com/about/careers/applications/jobs/results/100000000000000001-field-tech?q=x",
                "google-careers/100000000000000001",
            ),
            (
                "https://jobs.lever.co/quillon/0f3e8d4a-1b2c-4d5e-8f90-123456789abc",
                "jobs.lever.co/quillon/0f3e8d4a-1b2c-4d5e-8f90-123456789abc",
            ),
            # A link many jobs share: never sure.
            ("https://jobs.lever.co/quillon", None),
            ("https://www.quillon.example/careers", None),
            ("https://www.quillon.example/careers?id=7", None),
            ("https://www.linkedin.com/jobs/search/?keywords=desk", None),
            ("mailto:jobs@quillon.example", None),
        ],
    )
    def test_keys(self, url, key):
        assert sure_posting_key(url) == key


class TestSameJobSavedAgain:
    @pytest.mark.asyncio
    async def test_a_resave_with_another_company_name_is_the_one_job(self, client):
        # The tester's three saves of one LinkedIn job: the page's name for the
        # company changed between them (and the link's tracking part).
        first = await client.post(
            "/v1/saved-jobs/manual", json=_job(company="Quillon Company")
        )
        assert first.status_code == 201, first.text
        again = await client.post(
            "/v1/saved-jobs/manual",
            json=_job(
                url=LINKEDIN + "?original_referer=",
                company="Quillon Northwest",
                description="Support the desks of Quillon's Fernwick office. Full posting text.",
            ),
        )
        assert again.status_code == 201, again.text
        assert again.json()["id"] == first.json()["id"]
        [row] = await _mine(client)
        assert row["job_listing"]["company"] == "Quillon Northwest"
        assert again.json()["job_listing"]["description"].endswith("Full posting text.")

    @pytest.mark.asyncio
    async def test_from_the_search_pane_too(self, client):
        first = await client.post("/v1/saved-jobs/manual", json=_job())
        again = await client.post(
            "/v1/saved-jobs/manual",
            json=_job(
                url="https://www.linkedin.com/jobs/search/?keywords=desk&currentJobId=4000000077"
            ),
        )
        assert again.json()["id"] == first.json()["id"]
        assert len(await _mine(client)) == 1

    @pytest.mark.asyncio
    async def test_a_name_the_user_gave_is_kept(self, client):
        first = (await client.post("/v1/saved-jobs/manual", json=_job())).json()
        r = await client.patch(
            f"/v1/saved-jobs/{first['id']}/listing",
            json={"company": "Quillon (Fernwick office)"},
        )
        assert r.status_code == 200, r.text
        await client.post("/v1/saved-jobs/manual", json=_job(company="Quillon Company"))
        [row] = await _mine(client)
        assert row["job_listing"]["company"] == "Quillon (Fernwick office)"

    @pytest.mark.asyncio
    async def test_another_posting_is_another_job(self, client):
        await client.post("/v1/saved-jobs/manual", json=_job())
        await client.post(
            "/v1/saved-jobs/manual",
            json=_job(
                url="https://www.linkedin.com/jobs/view/4000000078/",
                title="Desktop Support Technician II",
            ),
        )
        assert len(await _mine(client)) == 2

    @pytest.mark.asyncio
    async def test_a_shared_careers_link_never_decides_alone(self, client):
        page = "https://www.quillon.example/careers"
        await client.post("/v1/saved-jobs/manual", json=_job(url=page))
        await client.post(
            "/v1/saved-jobs/manual",
            json=_job(url=page, title="Network Technician", description="Racks."),
        )
        assert len(await _mine(client)) == 2
