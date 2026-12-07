"""A job site's own name is never the employer (spec 054 D3).

A LinkedIn page's tab reads "<role> at <company> — <place> | LinkedIn Jobs".
An older Job Catcher saved "LinkedIn Jobs" as the company, so the same job
saved from the company's own site was a second, unlinked card. Pure:

- :func:`site_listing_name`: "LinkedIn Jobs", "Indeed Careers": a job site's
  name with "Jobs" (or "Careers"), never an employer's.
- :func:`is_site_name`: that, or the site's bare name ("LinkedIn",
  "indeed.com"), which a real employer can have (LinkedIn hires too).
- :func:`fix_site_company`: when the company is a job site's name and the
  title reads "<role> at <company>", the role and the real company.
"""

from __future__ import annotations

import re

_SITES = (
    r"linked\s?in|indeed|glassdoor|zip\s?recruiter|monster|dice|careerbuilder"
    r"|simply\s?hired|handshake|wellfound|lensa|jobright|snagajob"
    r"|talent\.com|adzuna|jooble|usajobs"
)
_BARE = re.compile(rf"^(?:{_SITES})(?:\.[a-z]{{2,3}})?$", re.IGNORECASE)
_LISTING = re.compile(
    rf"^(?:{_SITES})(?:\.[a-z]{{2,3}})?\s*(?:[-–—|:·]\s*)?"
    r"(?:jobs?|careers?|job search)\b",
    re.IGNORECASE,
)
# "<role> at <company>", the rest of the tab (" — <place> | LinkedIn") cut off.
_TAIL = re.compile(r"\s+[|–—]\s+.*$")
_AT = re.compile(r"\s+at\s+", re.IGNORECASE)
_PLACE_TAIL = re.compile(r"\s+-\s+.*$")


def _clean(s: str | None) -> str:
    return " ".join(str(s or "").split())


def site_listing_name(company: str | None) -> bool:
    """A job site's name as a listing ("LinkedIn Jobs", "Indeed - Careers",
    "LinkedIn Jobs - Acme"): never an employer."""
    return bool(_LISTING.match(_clean(company)))


def is_site_name(company: str | None) -> bool:
    """A job site's name, bare ("LinkedIn") or as a listing."""
    c = _clean(company)
    return bool(c) and (bool(_BARE.match(c)) or site_listing_name(c))


def _site_tab(title: str) -> bool:
    """The title is a job site's tab: it ends "| LinkedIn" (or "| LinkedIn Jobs")."""
    parts = [p.strip() for p in _clean(title).split("|")]
    return len(parts) > 1 and is_site_name(parts[-1])


def _role_at(title: str) -> tuple[str, str] | None:
    head = _TAIL.sub("", _clean(title))
    parts = _AT.split(head)
    if len(parts) < 2:
        return None
    # The last " at " names the company ("Lead at Scale Engineer at Acme").
    role = _clean(" at ".join(parts[:-1]))
    company = _clean(_PLACE_TAIL.sub("", parts[-1]))
    if not role or not company or "@" in company or is_site_name(company):
        return None
    return role, company


_CAREERS_TAIL = re.compile(r"(?:\s+(?:careers?|jobs|career site))+$", re.IGNORECASE)


def without_careers_site(company: str) -> str:
    """An employer's name without its careers site's (spec 056): "Acme
    Careers", "Acme Jobs" → "Acme". A job site's listing name stays as it is
    (the save refuses it), and so does a name that is only those words."""
    c = _clean(company)
    if site_listing_name(c):
        return c
    return _CAREERS_TAIL.sub("", c).strip() or c


def fix_site_company(title: str, company: str) -> tuple[str, str]:
    """The title and company to keep. A job site's listing name as the
    company ("LinkedIn Jobs"), with the title naming the real one ("Desk Tech
    at Acme — Lakemont, ZZ"), becomes ("Desk Tech", "Acme"). A bare site name
    ("Indeed") may be the real employer, so it's split only when the title is
    that site's tab ("… | LinkedIn"): "Product Manager at Scale" saved at
    Indeed stays as it is. Anything else is returned as it was."""
    if not (site_listing_name(company) or (is_site_name(company) and _site_tab(title))):
        return title, company
    split = _role_at(title)
    return split if split else (title, company)
