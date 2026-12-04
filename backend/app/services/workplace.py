"""Remote, hybrid or on-site: one pure reading of a posting (spec 052).

A page's own "remote" flag (or a word scan) once tagged a posting marked
"(Hybrid)" as Remote. Hybrid always wins over remote when both appear: a
hybrid job still asks you into an office.

Signals, strongest first:
1. The title or location says hybrid ("Analyst (Hybrid)", "Hybrid - Denver, CO").
2. The description says the role itself is hybrid ("This is a hybrid role",
   "Workplace type: Hybrid"). Only such clear phrases count: a page that merely
   mentions hybrid work somewhere doesn't.
   Also labeled lines and tags real postings use (spec 053): "Schedule
   Type: Hybrid (4 days per week in-office …)", "#LI-Hybrid", "Hybrid Work
   Environment in …".
3. The title or location says remote (not "non-remote", "no remote").
4. The title or location says on-site / in office.
5. The text plainly says the role is on-site ("This position is located
   on-site at …", "#LI-Onsite"), then plainly remote ("Fully remote …").
6. The page's own flag (``claimed_remote``).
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
_HYBRID_DESCRIPTION = re.compile(
    r"[(\[]\s*hybrid\s*[)\]]"
    r"|\b(?:this|the)\s+(?:is\s+a\s+)?(?:role|position|job)\s+is\s+hybrid\b"
    r"|\bthis\s+is\s+a\s+hybrid\b"
    r"|\bhybrid\s+(?:role|position|schedule|work\s+(?:arrangement|model|schedule)|working\s+(?:model|arrangement)|workplace)\b"
    r"|\b(?:workplace|work|location|employment|remote)\s+(?:type|model|status|arrangement)\s*:\s*hybrid\b",
    re.I,
)
_REMOTE = re.compile(r"(?<![-\w])(?<!not )(?<!no )(?<!non )remote\b", re.I)
_ONSITE = re.compile(r"\bon[-\s]?site\b|\bin[-\s]office\b", re.I)

# What a posting's text says plainly about the role itself (spec 053). Real
# postings put it in a labeled line ("Schedule Type: Hybrid (4 days per week
# in-office / 1 day remote)", "Hybrid Work Environment in …"), in LinkedIn's
# workplace tags (#LI-Hybrid, #LI-Onsite, #LI-Remote), or in one clear
# sentence ("This position is located on-site at …"). A passing mention
# ("we support remote teams") never counts.
_LABEL = (
    r"\b(?:workplace|work|location|employment|remote|schedule|work\s+schedule)"
    r"\s+(?:type|model|status|arrangement|setting)\s*:\s*"
)
_HYBRID_MORE = re.compile(
    r"#LI-Hybrid\b"
    rf"|{_LABEL}hybrid\b"
    r"|\bhybrid\s+(?:work\s+)?environment\b"
    r"|\bhybrid\s*\(\s*\d"
    r"|\b\d\s*(?:days?|x)\s*(?:a|per|/)\s*week\s+(?:in[-\s]office|in\s+the\s+office|on[-\s]?site)\b",
    re.I,
)
_ONSITE_TEXT = re.compile(
    r"#LI-Onsite\b"
    rf"|{_LABEL}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b"
    r"|\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:\w+\s+){0,2}(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b"
    r"|\b(?:this|the)\s+(?:role|position|job)\s+is\s+located\s+on[-\s]?site\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?(?:on[-\s]?site|in[-\s]office|in[-\s]person)\s+(?:role|position|job)\b"
    r"|\b(?:fully|100%)\s+(?:on[-\s]?site|in[-\s]office|in[-\s]person)\b",
    re.I,
)
_REMOTE_TEXT = re.compile(
    r"#LI-Remote\b"
    rf"|{_LABEL}(?:fully\s+)?remote\b"
    r"|\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:a\s+)?(?:fully\s+|100%\s+)?remote\b"
    r"|\bthis\s+is\s+an?\s+(?:fully\s+|100%\s+)?remote\s+(?:role|position|job)\b"
    r"|\b(?:fully|100%)\s+remote\b",
    re.I,
)


def workplace(
    title: str | None,
    location: str | None,
    description: str | None = None,
    claimed_remote: bool = False,
) -> Workplace:
    """Where the job is worked, from the posting's own words.

    Order: hybrid anywhere it's plainly said; then the title or location;
    then a plain on-site or remote statement in the text (on-site first: a
    page's own remote flag, or a board's "Remote" filter, never beats the
    posting saying the role is on-site); then the page's flag."""
    title, location, description = title or "", location or "", description or ""
    if _HYBRID_TITLE.search(title) or _HYBRID_LOCATION.search(location):
        return "hybrid"
    if _HYBRID_DESCRIPTION.search(description) or _HYBRID_MORE.search(description):
        return "hybrid"
    head = f"{title} \n {location}"
    if _REMOTE.search(head):
        return "remote"
    if _ONSITE.search(head):
        return "onsite"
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
) -> bool:
    """True only for a fully remote job (a hybrid one is never Remote)."""
    return workplace(title, location, description, claimed_remote) == "remote"
