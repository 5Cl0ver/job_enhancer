"""Remote, hybrid or on-site: one pure reading of a posting (spec 052).

A page's own "remote" flag (or a word scan) once tagged a posting marked
"(Hybrid)" as Remote. Hybrid always wins over remote when both appear: a
hybrid job still asks you into an office.

Signals, strongest first:
1. The title or location says hybrid ("Analyst (Hybrid)", "Hybrid - Denver, CO").
2. The description says the role itself is hybrid ("This is a hybrid role",
   "Workplace type: Hybrid"). Only such clear phrases count: a page that merely
   mentions hybrid work somewhere doesn't.
3. The title or location says remote (not "non-remote", "no remote").
4. The title or location says on-site / in office.
5. The page's own flag (``claimed_remote``).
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


def workplace(
    title: str | None,
    location: str | None,
    description: str | None = None,
    claimed_remote: bool = False,
) -> Workplace:
    """Where the job is worked, from the posting's own words."""
    title, location, description = title or "", location or "", description or ""
    if _HYBRID_TITLE.search(title) or _HYBRID_LOCATION.search(location):
        return "hybrid"
    if _HYBRID_DESCRIPTION.search(description):
        return "hybrid"
    head = f"{title} \n {location}"
    if _REMOTE.search(head):
        return "remote"
    if _ONSITE.search(head):
        return "onsite"
    return "remote" if claimed_remote else "unknown"


def is_remote(
    title: str | None,
    location: str | None,
    description: str | None = None,
    claimed_remote: bool = False,
) -> bool:
    """True only for a fully remote job (a hybrid one is never Remote)."""
    return workplace(title, location, description, claimed_remote) == "remote"
