"""Spec 054 (B8): a job type read where the place should be is no place."""

from app.services.job_facts import NOT_SPECIFIED, clean_location


def test_a_job_type_is_never_the_place():
    assert clean_location("Help Desk Analyst", "Full-time") == NOT_SPECIFIED
    assert clean_location("Help Desk Analyst", "Part-time, Contract") == NOT_SPECIFIED
    assert clean_location("Help Desk Analyst", "full time") == NOT_SPECIFIED


def test_a_real_place_stays():
    assert clean_location("Help Desk Analyst", "Fernwick, QX") == "Fernwick, QX"
    assert (
        clean_location("Help Desk Analyst", "Contract Ave, Fernwick, QX")
        == "Contract Ave, Fernwick, QX"
    )
    assert clean_location("Help Desk Analyst", "Remote") == "Remote"
