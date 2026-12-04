"""Spec 053: "How did you hear about us?" comes only from where the job was
found. The apply brief says which job board a job was saved from, or nothing
when its link is the company's own page (then the user answers it)."""

from pathlib import Path

import pytest

from app.services.apply_runs import found_on


@pytest.mark.parametrize(
    ("url", "board"),
    [
        ("https://www.indeed.com/viewjob?jk=0123abcd", "Indeed"),
        ("https://www.linkedin.com/jobs/view/4000000001/", "LinkedIn"),
        ("https://www.ziprecruiter.com/c/Northwind/Job/Clerk", "ZipRecruiter"),
        ("https://builtin.com/job/clerk/123", "Built In"),
        ("https://northwind.wd5.myworkdayjobs.com/en-US/External/job/X_JR-1", ""),
        ("https://job-boards.greenhouse.io/northwind/jobs/123", ""),
        ("https://notindeed.com/job/1", ""),
        ("", ""),
        (None, ""),
    ],
)
def test_found_on(url: str | None, board: str) -> None:
    assert found_on(url) == board


def test_playbook_never_guesses_pay_or_how_heard() -> None:
    text = (Path(__file__).parents[1] / "app" / "apply" / "playbook.md").read_text(
        encoding="utf-8"
    )
    assert "job.found_on" in text
    assert "middle of the posting's range" not in text
    assert "never type a number yourself" in text
