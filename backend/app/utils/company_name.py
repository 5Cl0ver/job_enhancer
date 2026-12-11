"""A company name without a job feed's junk number in front (069 A).

Some feeds hand over "100 Intel Corporation": a count or rank glued to the
employer's name. The number goes only when what follows is plainly a whole
company name of its own (it ends in Corporation, Inc, LLC…), so names that
really start with a number stay as they are: "3M", "7-Eleven", "84 Lumber",
"24 Hour Fitness", "3 Day Blinds LLC".
"""

import re

_LEADING_NUMBER = re.compile(r"^\s*\d{1,4}\s+(?=\S)")
_COMPANY_END = re.compile(
    r"\b(?:corporation|corp|incorporated|inc|llc|l\.l\.c|ltd|limited|company|co"
    r"|group|holdings|plc|llp|lp|gmbh|ag|sa|nv|bv)\.?\s*$",
    re.IGNORECASE,
)
# Real companies whose name starts with a number and a space.
_NUMBER_NAMES = (
    "1 800",
    "3 day blinds",
    "7 brew",
    "24 hour fitness",
    "76 ",
    "84 lumber",
    "99 cents",
    "180 medical",
)


def clean_company(name):
    """'100 Intel Corporation' → 'Intel Corporation'. Anything else (and
    non-strings) passes through untouched."""
    if not isinstance(name, str):
        return name
    m = _LEADING_NUMBER.match(name)
    if m is None:
        return name
    rest = name[m.end() :].strip()
    if name.strip().lower().startswith(_NUMBER_NAMES):
        return name
    # What's left must be a name on its own: a word, then a company ending.
    if not re.match(r"[A-Za-z]", rest) or not _COMPANY_END.search(rest):
        return name
    if len(rest.split()) < 2:
        return name
    return rest
