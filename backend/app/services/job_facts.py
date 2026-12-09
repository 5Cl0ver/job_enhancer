"""A saved posting's facts, read once and the same way everywhere (spec 053).

Pure (no database, no network). Every job listing gets ``fill`` when it's
written (see ``app.models.job_listing``): its ``workplace`` (remote, hybrid,
on-site or unknown; see ``workplace.py``) and ``salary_source`` (whether its
pay is the posting's own words or a site's number). ``fill`` never changes
what the saver gave.

A new save read off a page (``CaptureIn``, Job Catcher's ``ManualJobCreate``)
is also cleaned once, before it's stored:

- ``clean_location``: its own place, never the end of its title run into
  the search city ("Deployed Engineer Fernwick, QX" → "Fernwick, QX").
- ``clean_description``: its text as the posting wrote it. Page-text tools
  sometimes put each line break one or two letters early ("KEY
  RESPONSIBILITI\\nES…"), and a page that holds the posting twice gave the
  whole "Overview … Job Location" block two times in a row.
- ``pay_read``: the pay the posting's own words state wins over a job
  site's number (an aggregator's estimate).

Read-only extras for the job's page: ``places`` (every place a multi-city
posting names) and ``remote_states`` (the states a remote job is open in).
"""

from __future__ import annotations

import html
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
# A job type read where the place should be ("Full-time", "Part-time,
# Contract"): never a place (spec 054).
_JOB_TYPE_ONLY = re.compile(
    r"^(?:(?:full|part)[-\s]?time|contract(?:or)?|permanent|temporary|temp|internship"
    r"|apprenticeship|seasonal|freelance|per[-\s]?diem)"
    r"(?:\s*(?:,|/|&|\band\b|\bor\b)\s*(?:(?:full|part)[-\s]?time|contract(?:or)?|permanent"
    r"|temporary|temp|internship|apprenticeship|seasonal|freelance|per[-\s]?diem))*$",
    re.IGNORECASE,
)


# A piece that is a place itself ("Fernwick, QX", "New York, NY"), or a
# workplace word: never cut off as "the end of the title".
_IS_PLACE = re.compile(
    r",\s*[A-Z]{2}\b|\b(?:remote|hybrid|on[-\s]?site|united states|usa|canada)\b",
    re.IGNORECASE,
)


def _title_tail_gone(title: str, location: str) -> str:
    """The location with the end of the title cut off its front, when a page
    read ran the two together ("Deployed Engineer Fernwick, QX", "Junior AI
    EngineerFernwick, QX"). Only when the title's end runs straight on into
    the place (a space or no space, never a comma: "New York, NY, United
    States" is all place), what's left is still a place, and the part cut
    isn't one itself."""
    t = " ".join(title.split())
    low_t, low_l = t.lower(), location.lower()
    # Longest tail first; a tail starts at a word.
    for at in range(len(t)):
        if at and t[at - 1] not in " -–—,/(|":
            continue
        tail = low_t[at:].strip()
        if len(tail) < 3 or not low_l.startswith(tail):
            continue
        cut = location[: len(tail)]
        after = location[len(tail) : len(tail) + 1]
        glued = after.isupper()  # "EngineerFernwick": no city glues on
        if not (glued or after == " "):
            continue
        # With a space between, only a job's words are cut: at least two,
        # and never a whole part after the title's dash or comma, which is
        # often a place itself ("Nurse - Salt Lake" + "Salt Lake City, UT").
        before = t[:at].rstrip()
        segment = bool(before) and before[-1] in "-–—,/(|"
        if not glued and (len(tail.split()) < 2 or segment):
            continue
        rest = location[len(tail) :].strip()
        if rest and _PLACE_START.match(rest) and not _IS_PLACE.search(cut):
            return rest
    return location


def clean_location(title: str | None, location: str | None) -> str:
    """The posting's place, without read errors. Never invents a place and
    never empties one: a place that can't be cleaned stays as it was. A job
    type where the place should be ("Full-time") is no place at all."""
    loc = " ".join((location or "").split())
    if not loc:
        return NOT_SPECIFIED
    if _JOB_TYPE_ONLY.match(loc):
        return NOT_SPECIFIED
    loc = re.sub(r"\s*,(?:\s*,)+", ",", loc)
    loc = _LABEL.sub("", loc)
    m = _ICIMS.match(loc)
    if m:
        loc = f"{m.group(3).strip()}, {m.group(2)}"
    t = " ".join((title or "").split())
    if t:
        loc = _title_tail_gone(t, loc)
    return loc or NOT_SPECIFIED


# A job's place is kept in 255 characters. A posting listing many places is
# cut after the last whole place that fits, never mid-name.
_PLACE_BREAKS = (";", "|", " / ", " or ", ",")
_MORE = " and more"


def fit_location(location: str, limit: int = 255) -> str:
    """The place, fitted to ``limit``: whole places only, then "and more"."""
    if len(location) <= limit:
        return location
    room = location[: limit - len(_MORE)]
    for mark in _PLACE_BREAKS:
        cut = room.rfind(mark)
        if cut > 0:
            return room[:cut].rstrip(" ,;|/") + _MORE
    return room.rstrip() + _MORE


# --------------------------------------------------------------------------- #
# Description
# --------------------------------------------------------------------------- #
# A break put one to three characters early: the word's last letters (or its
# closing punctuation) start the next line, run straight into its first word.
#   "RESPONSIBILITI\nESApplication", "chang\nesFeature", "(s\n).Collaboration"
#
# Never real text: the glued word after the fragment is a long capitalised
# word ("Application", "Feature"), so "REQUIREMENTS\nBSc", "AWS\nAPIs",
# ".NET", "iOS", "macOS" and "iPhone" never match; a lone letter only counts
# with its punctuation ("y.Data"), never on its own ("i" + "Phone").
_EARLY_UPPER = re.compile(r"(?<=[A-Z])(\n+)([A-Z]{1,3})(?=[A-Z][a-z]{3,})")
_EARLY_LOWER = re.compile(
    r"(?<=[a-z(])(\n+)("
    r"[a-z]{2,3}(?=[A-Z][a-z]{2,})"  # "chang\nesFeature"
    r"|[a-z]{1,3}[.)]{1,2}(?=[A-Z])"  # "workflow\ns.System", "user\ns.IDEAL"
    r"|[.)]{1,2}(?=[A-Z][a-z]{2,})"  # "application(s\n).Collaboration"
    r")"
)
# The same at the very end of a block: a lone "." or ")" on its own line
# ("operations\n\n.\nKEY"), or a word's last letter before "… more".
_EARLY_END = re.compile(
    r"(?<=[a-z])(\n+)([.)]{1,2}(?=\n|$)|[a-z]{1,2}\.(?= …| \.\.\.|$))"
)
# Every place a break could have been put early: a line ending in a letter,
# then more text.
_BREAK_AFTER_WORD = re.compile(r"[A-Za-z(]\n+\S")
# The fault shows at least this often, and at most of those places: a copy
# with it has it at nearly every block's end. Anything less is real text.
_EARLY_MIN = 3
_EARLY_SHARE = 0.5


def _list_marker(text: str, m: re.Match) -> bool:
    """A lettered list's next marker ("…agent\\nb.Configure" after a line
    starting "a."), never a moved word end."""
    frag = m.group(2)
    if not re.fullmatch(r"[a-z][.)]", frag):
        return False
    start = text.rfind("\n", 0, m.start()) + 1
    previous = text[start : m.start()].lstrip()
    return previous[:2] == chr(ord(frag[0]) - 1) + frag[1]


def mend_breaks(text: str) -> str:
    """Put line breaks a page-text tool placed early back after the word."""
    found = [
        m
        for rx in (_EARLY_UPPER, _EARLY_LOWER, _EARLY_END)
        for m in rx.finditer(text)
        if not _list_marker(text, m)
    ]
    places = len(_BREAK_AFTER_WORD.findall(text))
    if len(found) < _EARLY_MIN or len(found) < _EARLY_SHARE * places:
        return text
    # From the end, so earlier positions stay right.
    for m in sorted(found, key=lambda m: m.start(), reverse=True):
        text = text[: m.start()] + m.group(2) + m.group(1) + text[m.end() :]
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


_ENTITY = re.compile(r"&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,30});", re.I)


def decode_entities(text: str) -> str:
    """Characters a site's data left escaped (spec 056: "&#xA0;" between
    paragraphs, escaped twice in its job data) as themselves, and a no-break
    space as a space. Word for word when there are none."""
    if not _ENTITY.search(text) and "\xa0" not in text:
        return text
    # Only whole entities, ";" and all: "&region=" or "&not=" in a link stays.
    for _ in range(2):  # "&amp;#xA0;" is escaped twice
        text = _ENTITY.sub(lambda m: html.unescape(m.group(0)), text)
    text = re.sub(r"[ \t]+\n", "\n", text.replace("\xa0", " "))
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def clean_description(text: str | None) -> str | None:
    if not text:
        return text
    return drop_repeats(mend_breaks(decode_entities(text)))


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
    r"\b(?:job|position|posting|page|requisition)\s+(?:was\s+)?not\s+found\b"
    r"|\bno\s+longer\s+accepting\s+applications\b"
    r"|\b(?:this|the)\s+(?:job|position|posting|opening)\s+"
    r"(?:has\s+(?:been\s+)?(?:filled|closed|expired|removed)\b"
    r"|is\s+(?:now\s+)?(?:closed|expired)\b(?!\s+to\b)"
    r"|is\s+no\s+longer\s+(?:available|open)\b)"
    r"|\b(?:410|404)\b[^\n]{0,40}\b(?:gone|not\s+found)\b",
    re.IGNORECASE,
)
_CLOSED_HEAD = 400
# A page that says the job is gone is short: a whole posting is never read
# as closed, whatever it says ("no longer posted on <board>", "closed to
# agencies").
_CLOSED_MAX = 1200


def posting_closed(text: str | None) -> bool:
    """True when a short page opens by saying the job is gone."""
    text = text or ""
    return len(text) <= _CLOSED_MAX and bool(_CLOSED.search(text[:_CLOSED_HEAD]))


# --------------------------------------------------------------------------- #
# What every listing write records
# --------------------------------------------------------------------------- #
def pay_source(
    salary_min: int | None, salary_max: int | None, description: str | None
) -> str | None:
    """Where a listing's pay comes from: "posting" when the posting's own
    words state these amounts, "listing" when it has pay the words don't
    state, None when it has none."""
    if not (salary_min or salary_max):
        return None
    said = stated_pay(description)
    if said and {said.low, said.high} - {None} <= {salary_min, salary_max}:
        return POSTING
    return LISTING


def fill(listing) -> None:
    """What a listing write records (any object with the JobListing fields):
    its workplace and where its pay comes from. Never changes a field the
    saver gave: pay is only filled in from the posting's own words when the
    listing has none (and its currency only when it has none either)."""
    if not (listing.salary_min or listing.salary_max) and (
        listing.currency in (None, "", "USD")
    ):
        said = stated_pay(listing.description)
        if said is not None:
            listing.salary_min, listing.salary_max = said.low, said.high
            listing.salary_period = said.period
            listing.currency = listing.currency or "USD"
    listing.salary_source = pay_source(
        listing.salary_min, listing.salary_max, listing.description
    )
    listing.workplace = workplace_svc.workplace(
        listing.title,
        listing.location,
        listing.description,
        bool(listing.is_remote),
        getattr(listing, "stated_workplace", None),
    )
