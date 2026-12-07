"""Remote, hybrid or on-site: one pure reading of a posting (spec 052, 053).

A page's own "remote" flag (or a word scan) once tagged a posting marked
"(Hybrid)" as Remote. Hybrid wins over remote when the posting says so
plainly: a hybrid job still asks you into an office.

Signals, strongest first:
1. The title or location says hybrid ("Analyst (Hybrid)", "Hybrid - Denver, CO").
2. The text says the ROLE is hybrid in so many words (spec 053): "This role
   is hybrid", a labeled line ("Schedule Type: Hybrid (4 days per week
   in-office …)", "Workplace type: Hybrid"), LinkedIn's "#LI-Hybrid" tag,
   "N days per week in-office", "Hybrid Work Environment in <Place>".
3. The title or location says remote (not "non-remote", "no remote"). It
   beats vague hybrid wording in the text ("a hybrid environment of on-prem
   and cloud servers", "we offer a hybrid work environment").
4. The title or location says on-site / in office.
5. Vaguer hybrid wording ("(Hybrid)", "hybrid schedule") in the text.
6. The text plainly says the role is on-site ("This position is located
   on-site at …", "#LI-Onsite"), then plainly remote ("Fully remote …").
   A denial never counts ("This role is not on-site", "we are not fully
   remote").
7. The page's own flag (``claimed_remote``).

A page's own workplace field (``stated``: "Work Pattern: Hybrid", LinkedIn's
"On-site" pill, read by Job Catcher, spec 055) comes right after signal 1:
the site's structured answer beats reading the text.

A labeled line may use a colon or a dash ("Work Arrangement - Onsite",
"LOCATION: On-Site in …"), and five days a week in the office is on-site,
fewer is hybrid (spec 055).
"""

from __future__ import annotations

import re
from typing import Literal

Workplace = Literal["remote", "hybrid", "onsite", "unknown"]

# In a location every "hybrid" is the workplace. In a title it must stand
# apart from the job's name ("Hybrid Cloud Engineer" is a kind of engineer):
# in brackets, after/before a dash, at the very end, or "hybrid role/remote…".
_HYBRID_LOCATION = re.compile(r"\bhybrid\b", re.I)
_HYBRID_TITLE = re.compile(
    r"[(\[]\s*hybrid\b"
    r"|(?:^|\s)[-–—|,/]\s*hybrid\b"
    r"|\bhybrid\s*[-–—|,/)\]]"
    r"|\bhybrid\s*$"
    r"|\bhybrid\s+(?:role|position|schedule|remote|work|working|onsite|on-site|in-office|opportunity)\b",
    re.I,
)
_REMOTE = re.compile(r"(?<![-\w])(?<!not )(?<!no )(?<!non )remote\b", re.I)
_ONSITE = re.compile(r"\bon[-\s]?site\b|\bin[-\s]office\b", re.I)

# A labeled line: "Schedule Type: …", "Workplace type: …", "Work model: …",
# and (spec 055) "Work Arrangement - Onsite", "LOCATION: On-Site in …": a
# colon or a dash after the label.
# A bare "Location" / "Work location" / "Workplace" label counts only at the
# start of a line: "Interview location: On-site" is about the interview.
_LABEL = (
    r"(?:\b(?:workplace|work|location|employment|remote|schedule|work\s+schedule)"
    r"\s+(?:type|model|status|arrangement|setting|pattern|mode)"
    r"|(?:^|\n)[ \t*•\-]*(?:job\s+|work\s+)?(?:workplace|location))"
    r"\s*(?::|\s[-–—])\s*"
)
# The labeled value is the workplace word itself, not the start of a name
# ("Location: Remote Hills, CA office" is a place).
_END = (
    r"(?=\s*(?:$|[\n.,;:()\[\]|/–—-])"
    r"|\s+(?:in|at|within|from|or|and|with|only|position|role|job|work|\d)\b)"
)
# In the office, as a phrase; and "N days a week".
_AT_WORK = r"(?:in[-\s]office|in\s+the\s+office|on[-\s]?site)"
_A_WEEK = r"(?:days?|x)\s*(?:a|per|/)\s*week"
# A denial right before: "not", "never", "isn't" (fixed-width look-behinds).
_NOT = r"(?<!not\s)(?<!never\s)(?<!n't\s)"
_ROLE_IS = r"\b(?:this|the)\s+(?:role|position|job)\s+is\s+"
# Words between "is" and the workplace, never a denial.
_SOFT = r"(?:(?!not\b|never\b)\w+\s+){0,2}"

# The role is hybrid, in so many words.
_HYBRID_STRONG = re.compile(
    r"#LI-Hybrid\b"
    rf"|{_LABEL}hybrid\b{_END}"
    rf"|{_ROLE_IS}(?:a\s+)?hybrid\b"
    r"|\bthis\s+is\s+a\s+hybrid\s+(?:role|position|job)\b"
    r"|\bhybrid\s*\(\s*\d"
    # One to four days a week in the office (five is on-site, spec 055).
    rf"|\b[1-4]\s*{_A_WEEK}\s+{_AT_WORK}\b"
    rf"|\b{_AT_WORK}\s+[1-4]\s*{_A_WEEK}\b"
    # "Hybrid Work Environment in Fernwick, QX": a place follows.
    r"|\bhybrid\s+work\s+environment\s+(?:in|at)\s+(?-i:[A-Z])",
    re.I,
)
# Vaguer: true for most postings that say it, but a remote title or place
# wins over it.
_HYBRID_WEAK = re.compile(
    r"[(\[]\s*hybrid\s*[)\]]"
    r"|\bhybrid\s+(?:role|position|schedule|work\s+(?:arrangement|model|schedule)|working\s+(?:model|arrangement)|workplace)\b",
    re.I,
)
_ONSITE_TEXT = re.compile(
    r"#LI-Onsite\b"
    rf"|{_LABEL}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b{_END}"
    # Five days a week in the office: "Ability to be onsite 5 days a week".
    rf"|\b5\s*{_A_WEEK}\s+{_AT_WORK}\b"
    rf"|\b{_AT_WORK}\s+5\s*{_A_WEEK}\b"
    rf"|{_ROLE_IS}{_SOFT}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?(?:on[-\s]?site|in[-\s]office|in[-\s]person)\s+(?:role|position|job)\b"
    rf"|{_NOT}\b(?:fully|100%)\s+(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b",
    re.I,
)
_REMOTE_TEXT = re.compile(
    r"#LI-Remote\b"
    rf"|{_LABEL}(?:fully\s+)?remote\b{_END}"
    rf"|{_ROLE_IS}{_SOFT}remote\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?remote\s+(?:role|position|job)\b"
    rf"|{_NOT}\b(?:fully|100%)\s+remote\b",
    re.I,
)


STATED: tuple[Workplace, ...] = ("remote", "hybrid", "onsite")


def workplace(
    title: str | None,
    location: str | None,
    description: str | None = None,
    claimed_remote: bool = False,
    stated: str | None = None,
) -> Workplace:
    """Where the job is worked, from the posting's own words (order above)."""
    title, location, description = title or "", location or "", description or ""
    if _HYBRID_TITLE.search(title) or _HYBRID_LOCATION.search(location):
        return "hybrid"
    if stated in STATED:
        return stated  # type: ignore[return-value]
    if _HYBRID_STRONG.search(description):
        return "hybrid"
    head = f"{title} \n {location}"
    if _REMOTE.search(head):
        return "remote"
    if _ONSITE.search(head):
        return "onsite"
    if _HYBRID_WEAK.search(description):
        return "hybrid"
    if _ONSITE_TEXT.search(description):
        return "onsite"
    if _REMOTE_TEXT.search(description):
        return "remote"
    return "remote" if claimed_remote else "unknown"


def is_remote(
    title: str | None,
    location: str | None,
    description: str | None = None,
    claimed_remote: bool = False,
    stated: str | None = None,
) -> bool:
    """True only for a fully remote job (a hybrid one is never Remote)."""
    return workplace(title, location, description, claimed_remote, stated) == "remote"
