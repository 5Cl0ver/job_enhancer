"""A saved posting's facts, read once and the same way everywhere (spec 053).

Pure (no database, no network). Every job listing goes through ``tidy``
before it's written (see ``app.models.job_listing``), so a job saved by Job
Catcher, Claude Scout, a bot or a job feed shows:

- ``clean_location``: its own place, never the end of its title run into
  the search city ("Deployed Engineer Fernwick, QX" → "Fernwick, QX").
- ``clean_description``: its text as the posting wrote it. Page-text tools
  sometimes put each line break one or two letters early ("KEY
  RESPONSIBILITI\\nES…"), and a page that holds the posting twice gave the
  whole "Overview … Job Location" block two times in a row.
- ``stated_pay``: the pay the posting's own words state. It wins over a job
  site's number (an aggregator's estimate) and ``salary_source`` says which
  one is shown.
- ``workplace``: remote, hybrid, on-site or unknown (see ``workplace.py``).

Read-only extras for the job's page: ``places`` (every place a multi-city
posting names) and ``remote_states`` (the states a remote job is open in).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.services import workplace as workplace_svc

NOT_SPECIFIED = "Not specified"

# --------------------------------------------------------------------------- #
# Location
# --------------------------------------------------------------------------- #
# "Fernwick, QX", "Fernwick, Quexo, United States", "Remote", "United States".
_PLACE_START = re.compile(
    r"^(?:[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3},\s*[A-Z][A-Za-z]+"
    r"|remote\b|united states\b|usa\b|canada\b|hybrid\b|on[-\s]?site\b)",
    re.IGNORECASE,
)
_LABEL = re.compile(r"^locations?\s*:?\s*(?=[A-Z])", re.IGNORECASE)
# iCIMS writes "US-OR-Fernwick".
_ICIMS = re.compile(r"^([A-Z]{2})-([A-Z]{2})-([A-Za-z][A-Za-z .'-]+)$")


def _title_tail_gone(title: str, location: str) -> str:
    """The location with the end of the title cut off its front, when a page
    read ran the two together ("Junior AI EngineerFernwick, QX")."""
    t = " ".join(title.split())
    low_t, low_l = t.lower(), location.lower()
    # Longest tail first; a tail starts at a word.
    for at in range(len(t)):
        if at and t[at - 1] not in " -–—,/(|":
            continue
        tail = low_t[at:].strip()
        if len(tail) < 3 or not low_l.startswith(tail):
            continue
        rest = location[len(tail) :].lstrip(" -–—,|·")
        if rest and _PLACE_START.match(rest):
            return rest
    return location


def clean_location(title: str | None, location: str | None) -> str:
    """The posting's place, without read errors. Never invents a place:
    when what's left isn't one, it's "Not specified"."""
    loc = " ".join((location or "").split())
    if not loc:
        return NOT_SPECIFIED
    loc = re.sub(r"\s*,(?:\s*,)+", ",", loc)
    loc = _LABEL.sub("", loc)
    m = _ICIMS.match(loc)
    if m:
        loc = f"{m.group(3).strip()}, {m.group(2)}"
    t = " ".join((title or "").split())
    if t:
        loc = _title_tail_gone(t, loc)
        # The whole "place" is the start of the title ("Support Engineer, AI").
        if len(loc) >= 6 and t.lower().startswith(loc.lower()) and loc != t:
            return NOT_SPECIFIED
    return loc or NOT_SPECIFIED


# --------------------------------------------------------------------------- #
# Description
# --------------------------------------------------------------------------- #
# A break put one to three characters early: the word's last letters (or its
# closing punctuation) start the next line, run straight into its first word.
#   "RESPONSIBILITI\nESApplication", "chang\nesFeature", "(s\n).Collaboration"
_EARLY_UPPER = re.compile(r"(?<=[A-Z])(\n+)([A-Z]{1,3})(?=[A-Z][a-z])")
_EARLY_LOWER = re.compile(r"(?<=[a-z(])(\n+)([a-z]{1,3}[.)]{0,2}|[.)]{1,2})(?=[A-Z])")
# The same at the very end of a block: "hour\n\ns. … more", "operations\n\n.\n".
_EARLY_END = re.compile(r"(?<=[a-z])(\n+)([a-z]{1,2}\.|[.)]{1,2})(?=[ \n]|$)")
# This many early breaks mean the copy has the fault (one alone could be real).
_EARLY_MIN = 3


def mend_breaks(text: str) -> str:
    """Put line breaks a page-text tool placed early back after the word."""
    found = (
        len(_EARLY_UPPER.findall(text))
        + len(_EARLY_LOWER.findall(text))
        + len(_EARLY_END.findall(text))
    )
    if found < _EARLY_MIN:
        return text
    for rx in (_EARLY_UPPER, _EARLY_LOWER, _EARLY_END):
        text = rx.sub(lambda m: m.group(2) + m.group(1), text)
    return re.sub(r"[ \t]+\n", "\n", text)


# A block repeated straight after itself must be at least this long to drop
# (short lines like "Benefits" may truly repeat).
_REPEAT_MIN_LINES = 3
_REPEAT_MIN_CHARS = 200


def drop_repeats(text: str) -> str:
    """Remove a block of lines that comes twice in a row (a page holding the
    posting twice). Only an exact repeat of a long block counts."""
    lines = text.split("\n")
    dropped = False
    for _ in range(5):  # a few repeats at most
        words = [(i, " ".join(line.split())) for i, line in enumerate(lines)]
        full = [(i, w) for i, w in words if w]
        keys = [w for _, w in full]
        cut = None
        for a in range(len(keys)):
            for b in range(a + _REPEAT_MIN_LINES, len(keys)):
                k = b - a
                if b + k > len(keys) or keys[b] != keys[a]:
                    continue
                if keys[a:b] == keys[b : b + k] and sum(map(len, keys[a:b])) >= (
                    _REPEAT_MIN_CHARS
                ):
                    cut = (full[b][0], full[b + k - 1][0])
                    break
            if cut:
                break
        if not cut:
            break
        first, last = cut
        lines = lines[:first] + lines[last + 1 :]
        dropped = True
    if not dropped:
        return text  # word for word when there's nothing to drop
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def clean_description(text: str | None) -> str | None:
    if not text:
        return text
    return drop_repeats(mend_breaks(text))


# --------------------------------------------------------------------------- #
# Pay
# --------------------------------------------------------------------------- #
POSTING = "posting"  # the posting's own words state it
LISTING = "listing"  # a job site's number (its data, maybe an estimate)


@dataclass(frozen=True)
class StatedPay:
    low: int | None
    high: int | None
    period: str  # "yearly" | "hourly"
    text: str


def stated_pay(description: str | None) -> StatedPay | None:
    """The pay the posting's text states in US dollars, per year or hour.
    A labeled line ("Salary: …", "Pay range: …") first, else a range in the
    text. None when it states none clearly."""
    if not description:
        return None
    from app.services.scout_rules import pay

    for text in (pay.pay_lines(description), description):
        for p in pay.parse_pays(text, "USD"):
            if p.currency != "USD" or p.period not in ("year", "hour"):
                continue
            low = round(p.low) if p.low else None
            high = round(p.high) if p.high else None
            lo, hi = _SANE[p.period]
            if not (low or high) or any(
                v is not None and not lo <= v <= hi for v in (low, high)
            ):
                continue  # not a wage ("$100 million in stock")
            return StatedPay(
                low, high, "yearly" if p.period == "year" else "hourly", p.text.strip()
            )
    return None


# What a person's pay can be, per period: anything else isn't a wage.
_SANE = {"year": (10_000, 2_000_000), "hour": (7, 1_000)}


@dataclass(frozen=True)
class PayRead:
    low: int | None
    high: int | None
    period: str | None
    source: str | None


def pay_read(
    salary_min: int | None,
    salary_max: int | None,
    salary_period: str | None,
    description: str | None,
) -> PayRead:
    """The pay to keep, and where it comes from. The posting's own stated
    pay wins over a site's number; a site's number stays when the posting
    states none."""
    said = stated_pay(description)
    if said is not None:
        return PayRead(said.low, said.high, said.period, POSTING)
    if salary_min or salary_max:
        return PayRead(salary_min, salary_max, salary_period, LISTING)
    return PayRead(None, None, salary_period, None)


# --------------------------------------------------------------------------- #
# Places a posting lists
# --------------------------------------------------------------------------- #
_STATE = r"[A-Z]{2}"
_REMOTE_STATES = re.compile(
    r"remote[^.\n]{0,80}?\b(?:in|from)\s+(?:the\s+)?following\s+(?:states|locations)"
    rf"\s*:?\s*({_STATE}(?:\s*,\s*(?:and\s+)?{_STATE}){{2,}})"
)
_CITY = r"[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3},\s*[A-Z]{2}\b"
_PLACE_LIST = re.compile(
    r"(?:locations?|hybrid[^:\n]{0,40}?|work\s+environment|based|located)\s*(?:in|at|:)\s*"
    rf"((?:{_CITY}\s*(?:,?\s*or\b|,?\s*and\b|;|/)\s*)+{_CITY})",
    re.IGNORECASE,
)
_SPLIT = re.compile(r"\s*(?:,?\s*\bor\b|,?\s*\band\b|;|/)\s*")


def remote_states(description: str | None) -> list[str]:
    """The US states a remote job says it's open in ("… available in the
    following states: AZ, CA, CO …"), or []."""
    m = _REMOTE_STATES.search(description or "")
    if not m:
        return []
    return list(dict.fromkeys(re.findall(_STATE, m.group(1))))


def places(location: str | None, description: str | None) -> list[str]:
    """Every place the posting names: its location field (several, split by
    ";") and a line listing cities ("Hybrid Work Environment in Fernwick, QX
    or Dunmore, ZV"). One place or none: []."""
    found: list[str] = []
    for part in (location or "").split(";"):
        part = part.strip()
        if part and part != NOT_SPECIFIED:
            found.append(part)
    m = _PLACE_LIST.search(description or "")
    if m:
        found += [p.strip() for p in _SPLIT.split(m.group(1)) if p.strip()]
    seen: dict[str, str] = {}
    for p in found:
        seen.setdefault(re.sub(r"\W+", " ", p).lower().strip(), p)
    out = list(seen.values())
    return out if len(out) > 1 else []


# --------------------------------------------------------------------------- #
# A posting that's gone
# --------------------------------------------------------------------------- #
# What job sites show in place of a closed posting. Only at the start of the
# page's text: a live posting may say "applications are no longer accepted
# after June 1" further down.
_CLOSED = re.compile(
    r"\b(?:job|position|posting|page|role|requisition)\s+(?:was\s+)?not\s+found\b"
    r"|\bno\s+longer\s+(?:accepting\s+applications|available|open|active|posted)\b"
    r"|\b(?:this|the)\s+(?:job|position|posting|role|opening)\s+"
    r"(?:has\s+(?:been\s+)?(?:filled|closed|expired|removed)|is\s+(?:closed|expired|no\s+longer))"
    r"|\bjob\s+(?:posting\s+)?(?:has\s+)?expired\b"
    r"|\b(?:410|404)\b[^\n]{0,40}\b(?:gone|not\s+found)\b",
    re.IGNORECASE,
)
_CLOSED_HEAD = 400


def posting_closed(text: str | None) -> bool:
    """True when a page's text opens by saying the job is gone."""
    return bool(_CLOSED.search((text or "")[:_CLOSED_HEAD]))


# --------------------------------------------------------------------------- #
# One pass over a listing before it's written
# --------------------------------------------------------------------------- #
def tidy(listing) -> None:
    """Clean a listing in place (any object with the JobListing fields)."""
    listing.location = clean_location(listing.title, listing.location)[:255]
    listing.description = clean_description(listing.description)
    read = pay_read(
        listing.salary_min,
        listing.salary_max,
        listing.salary_period,
        listing.description,
    )
    if read.source == POSTING:
        listing.salary_min, listing.salary_max = read.low, read.high
        listing.salary_period = read.period
        listing.currency = "USD"
    listing.salary_source = read.source
    place = workplace_svc.workplace(
        listing.title, listing.location, listing.description, bool(listing.is_remote)
    )
    listing.workplace = place
    listing.is_remote = place == "remote"
