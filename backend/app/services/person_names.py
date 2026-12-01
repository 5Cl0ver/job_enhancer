"""The name the user goes by (spec 050 C), in one place.

A letter's signature and every PDF's file name use the same name: the
preferred first (and last) name when the profile has one, else the legal one.
Pure: no database.
"""

import re

from app.models.application_profile import ApplicationProfile


def goes_by(p: ApplicationProfile | None) -> str:
    """The name the user goes by: their preferred first (and last) name when
    the profile has one, else the legal one."""
    if p is None:
        return ""
    first = (p.preferred_name or "").strip() or p.first_name
    last = (p.preferred_last_name or "").strip() or p.last_name
    name = " ".join(x for x in [first, last] if x)
    return re.sub(r"\s+", " ", name).strip()[:120]


def for_file(p: ApplicationProfile | None) -> str:
    """The same name, safe for a file name ("" when there's none)."""
    return re.sub(r"[^\w .'-]+", "", goes_by(p)).strip()[:80]
