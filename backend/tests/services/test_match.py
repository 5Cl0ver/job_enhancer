"""Unit tests for resume ↔ job-description match scoring."""

from app.services.match import (
    extract_keywords,
    is_soft,
    match_resume,
    skills_in_resume,
)

JOB = """We're hiring a Full-Stack Engineer. You'll build customer-facing web
apps with React and TypeScript on the frontend and Python (FastAPI) services
on the backend, backed by PostgreSQL and Redis. You'll own features end to
end, write unit testing coverage, participate in code reviews, and deploy via
Docker and CI/CD on AWS. Strong communication skills required."""

RESUME = """Jane Doe — Full-stack developer. 3 years building React +
TypeScript SPAs and Python FastAPI backends with Postgres. Shipped a job
search app with Docker deploys on AWS. Passionate about testing and clear
communication."""


def test_extract_keywords_finds_named_skills():
    kws = extract_keywords(JOB)
    for expected in [
        "react",
        "typescript",
        "python",
        "fastapi",
        "postgresql",
        "redis",
        "docker",
        "ci/cd",
        "aws",
        "communication",
    ]:
        assert expected in kws, f"{expected} missing from {kws}"
    # Not named in the description → not a keyword.
    assert "kubernetes" not in kws


def test_symbol_heavy_terms_do_not_false_match():
    # "c" in "customer" must not match c# / c++; "go" in "good" must not match go.
    kws = extract_keywords("A good customer-focused role. No specific stack.")
    assert kws == []


def test_match_scores_coverage_and_lists_missing():
    result = match_resume(RESUME, JOB)
    assert result.matched, "resume should cover several keywords"
    # Postgres in resume counts for postgresql in job (equivalents).
    assert "postgresql" in result.matched
    # Redis / code reviews are in the job but not the resume.
    assert "redis" in result.missing
    assert 0 < result.score < 100
    hard_matched = [k for k in result.matched if not is_soft(k)]
    hard = hard_matched + [k for k in result.missing if not is_soft(k)]
    assert result.score == round(len(hard_matched) / len(hard) * 100)


def test_traits_never_raise_the_score():
    job = "Help desk role: documentation and communication, SQL."
    without = match_resume("Wrote SQL reports.", job)
    with_traits = match_resume("Wrote SQL reports. Documentation, communication.", job)
    assert "documentation" in with_traits.matched  # still listed
    assert "help desk" in without.missing
    assert with_traits.score == without.score == 50


def test_troubleshooting_is_a_skill_that_counts():
    job = "Support role: troubleshooting and SQL. Good communication."
    assert not is_soft("troubleshooting")
    assert match_resume("SQL.", job).score == 50
    assert match_resume("SQL and troubleshooting.", job).score == 100


def test_a_posting_of_only_traits_is_scored_on_them():
    job = "Great communication and leadership."
    assert match_resume("Communication.", job).score == 50
    assert match_resume("Communication and leadership.", job).score == 100
    assert match_resume("Nothing here.", job).score == 0


def test_no_keywords_means_zero_score_not_crash():
    result = match_resume(RESUME, "We are a great place to work.")
    assert result.score == 0
    assert result.matched == []
    assert result.missing == []


def test_skills_in_resume_keeps_the_resumes_own_words_and_order():
    text = (
        "Rolled out Azure AD and Intune to 300 people. Daily PowerShell. "
        "Strong communication. Later: azure ad again, SSO via Okta."
    )
    # As written, first mention first, no repeats, no soft skills.
    assert skills_in_resume(text) == ["Azure AD", "Intune", "PowerShell", "SSO", "Okta"]


def test_skills_in_resume_stops_at_the_limit():
    text = "Python, JavaScript, TypeScript, Java, SQL, HTML, CSS, Bash"
    assert skills_in_resume(text, limit=3) == ["Python", "JavaScript", "TypeScript"]


def test_job_keywords_now_cover_it_admin_roles():
    kws = extract_keywords(
        "Administer Microsoft 365, Active Directory and Intune; script in PowerShell."
    )
    assert {"microsoft 365", "active directory", "intune", "powershell"} <= set(kws)
