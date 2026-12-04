"""A posting's own ids (spec 053): requisition ids ("R-12345", "JR-1001",
"REQ-2231") and labelled ids ("Job ID: 48213", "Requisition #A1234"), read
from a saved job's title and description.

Job Catcher compares them with the ids on a company's application page: a
job saved from a board (another address, another way of writing the
company) is still known there. Read exactly like the extension's
``src/jobRefs.js`` (keep them in step): "req:<digits>" for a requisition id,
"id:<letters and digits>" for a labelled one.
"""

import re

# R / JR / REQ, then 4+ digits (a repost's "-2" kept).
_REQ = re.compile(
    r"(?<![a-z0-9])(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?(?![a-z0-9])", re.I
)
_LABELLED = re.compile(
    r"\b(?:job|requisition|req|posting|position|vacancy|opening)\.?\s*"
    r"(?:id|#|no\.?|number|code|ref(?:erence)?)\s*[:#.]?\s*([a-z0-9][a-z0-9_-]{3,24})",
    re.I,
)
_WHOLE_REQ = re.compile(r"^(?:jr|req|r)[-_]?(\d{4,})(?:-(\d{1,3}))?$")
_MAX_TEXT = 20_000  # a posting's ids are near its top
_MAX_REFS = 20


def _req(digits: str, suffix: str | None) -> str:
    return f"req:{digits.lstrip('0') or '0'}{f'-{suffix}' if suffix else ''}"


def posting_refs(*texts: str | None) -> list[str]:
    """The ids in some texts, in the order found, each once."""
    out: dict[str, None] = {}
    for text in texts:
        s = (text or "")[:_MAX_TEXT]
        for m in _REQ.finditer(s):
            out[_req(m.group(1), m.group(2))] = None
        for m in _LABELLED.finditer(s):
            value = m.group(1).lower()
            if not re.search(r"\d", value):
                continue
            whole = _WHOLE_REQ.match(value)
            if whole:
                out[_req(whole.group(1), whole.group(2))] = None
                continue
            bare = value.replace("-", "").replace("_", "")
            if len(bare) >= 5:
                out[f"id:{bare}"] = None
    return list(out)[:_MAX_REFS]
