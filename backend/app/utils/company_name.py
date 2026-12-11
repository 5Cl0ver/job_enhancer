"""A company name without a job feed's junk number in front (069 A).

Shown and written only: the stored name stays as the feed sent it, so job
de-duplication and email matching never change. Some feeds hand over
"100 Intel Corporation": a rank glued to the employer's name. Only a 3-4
digit number goes, and only when what follows is a whole company name of
its own (a real word, then Corporation, Inc, LLC…). Names that really start
with a number stay: "3M", "7 Eleven Inc", "84 Lumber", "360 Group LLC".
"""

import re

# Only a long number (3+ digits, like "100"): real names start with short
# ones ("7 Eleven Inc", "2 Brothers Moving LLC", "360 Group" is kept by the
# two-word rule).
_LEADING_NUMBER = re.compile(r"^\s*\d{3,4}\s+(?=\S)")
_COMPANY_END = re.compile(
    r"\b(?:corporation|corp|incorporated|inc|llc|l\.l\.c|ltd|limited|company|co"
    r"|group|holdings|plc|llp|lp|gmbh|ag|sa|nv|bv)\.?\s*$",
    re.IGNORECASE,
)
_GENERIC = {
    "group",
    "holdings",
    "company",
    "global",
    "digital",
    "services",
    "solutions",
}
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
    # "360 Group LLC": what's left is only generic words, so the number is the name.
    if _COMPANY_END.fullmatch(rest.split()[0]) or rest.split()[0].lower() in _GENERIC:
        return name
    return rest
