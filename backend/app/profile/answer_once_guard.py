"""Answer once's own guard (spec 086 A, R1 to R4, R9): what the other
detectors may miss, and what tells two alike-looking questions apart.

Pure: no database, no I/O. Every check reads the question's own words.

- ``sensitive``: pay, work rights, checks and records, age and birth,
  self-ID and health. A hit on either side keeps a pair out of answer once
  entirely (the catalog and today's rules handle those, with their taps).
- ``job_relative``: a question about this company or this job ("Have you
  worked here before?", "Why us?", "Who referred you?"). Such a past answer
  is only ever offered for the same company or job. How the user heard of a
  job and their office days are not (090 FR-102).
- ``negated``: a wording with a negation word ("unwilling", "not").
- ``subject``: who is asked about when it isn't the user (spouse, a
  relative, a friend).
- ``discriminators``: the differences that make two alike wordings two
  questions (numbers, currency, time zone, place, skills, a few verbs).
- ``stale``: an answer that goes out of date (a start date, "currently").

Skills come from the field data's own terms (``field_data.lookup``,
read-only) plus a short list of tools of the trade.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import UTC, datetime
from functools import lru_cache

# ── sensitive (R1) ────────────────────────────────────────────────────────
_SENSITIVE = re.compile(
    r"salar|compensat|\bpay\b|\bpaid\b|\bwages?\b|\brate\b|\bote\b|\bctc\b|"
    r"\bbonus|\bequity\b|[$€£¥₹]|\busd\b|\beur\b|\bgbp\b|"
    r"\bvisa\b|h-?1b|green card|right to work|eligib\w* to work|authori[sz]\w*|"
    r"\bsponsor|citizen|immigra|"
    # Residence and visa words (087 T109): "Singapore Citizen or PR",
    # "permanent resident", work permits and passes, EAD, OPT / CPT, the
    # visa classes, a stay's "status".
    r"permanent resid|\bresidency\b|\bpr\b(?=\s*(?:status|holder|card|\?|$|/|,|\)))|"
    r"work (?:permit|pass)|employment pass|permit to work|\bead\b|"
    r"\bopt\b(?!\s*-?\s*(?:in|out)\b)|\bcpt\b|"
    r"\b(?:h-?4|l-?1|l-?2|e-?3|o-?1|j-?1|f-?1)\b|\btn (?:visa|status)\b|"
    r"\bwork status\b|\bimmigration status\b|"
    # Work rights in other words (review of #265): "file a petition on your
    # behalf", "rights to live and work in", "on a TN".
    r"petition|live and work|\bright\w* to (?:live|reside|remain)\b|"
    r"\btn\b(?=\s*(?:\?|$|/|,|\)|holder|visa|status))|"
    r"clearance|background check|drug (?:test|screen)|convict|felon|"
    r"misdemeanou?r|criminal|arrest|\boffen[cs]e|"
    r"\bage\b|\b(?:18|21)\b|\bbirth|\bdob\b|how old|"
    r"gender|\bsex\b|\brace\b|racial|ethnic|pronoun|sexual orientation|"
    r"lgbt|transgender|disab|veteran|military|medical|health|pregnan|"
    r"religio|marital|social security|\bssn\b|passport",
    re.I,
)


def sensitive(text: str | None) -> bool:
    """Pay, work rights, checks and records, age and birth, self-ID, health."""
    return bool(text) and bool(_SENSITIVE.search(str(text)))


# ── job-relative (R4) ─────────────────────────────────────────────────────
# 090 FR-102: "our office", "how did you hear about this role", a referral
# source and in-office days are the user's own answers on every job; "why
# this company", "who referred you" and "worked here before" stay tied.
_HERE = re.compile(
    r"\bhere\b|\bthis (?:company|role|position|job|team|opportunity|office|"
    r"location|site|campus|facility|organi[sz]ation|employer|posting|vacancy)\b|"
    # 090 review: where this job is ("commute to this location", "within 30
    # miles of our office") stays tied; only office DAYS carry (as a card).
    r"\bour (?:offices?|locations?|sites?|campus|facility|facilities|"
    r"headquarters|hq|store|warehouse|plant|clinic|hospital|branch)\b|"
    r"\bour (?:company|organi[sz]ation|firm|team|mission|values?|culture|"
    r"products?|services?|clients?|customers?|business|brand|platform|vision|"
    r"people|employees?|staff|work)\b|"
    r"\brefer(?:red|rer|ring)?\b|\bemployee referral\b",
    re.I,
)
# "us" as the company ("applied to us", "worked with us"), never "Tell us
# about…" and never "US citizen" (a country).
_US = re.compile(
    r"\b(?:with|for|to|join(?:ed)?|at|by|contact(?:ed)?|from)\s+us\b(?!\.)", re.I
)
# How the user heard of the job: a referral source the user answers the same
# everywhere (taught "Company website" once), unless it asks who.
_HOW_HEARD = re.compile(
    r"\bhow did you (?:hear|find|learn|come across)\b|\bhear(?:d)? (?:about|of)\b|"
    r"\bwhere did you (?:hear|find|see|learn)\b|\breferral source\b|"
    r"\b(?:source|how) of (?:your )?(?:application|referral)\b",
    re.I,
)
_ASKS_WHO = re.compile(r"\bwho\b|\bname\b|\bemail\b", re.I)
# Days in the office, on site or hybrid: the user's own (a card at most, 090
# FR-104), never tied to the job that first asked.
_OFFICE_DAYS = re.compile(
    r"\b(?:days?|times?)\b[^?]{0,60}\b(?:office|on[- ]?site|in[- ]person|hybrid)\b|"
    r"\b(?:office|on[- ]?site|in[- ]person|hybrid)\b[^?]{0,60}\bdays?\b",
    re.I,
)
# 091 climb 2: coming in to a workplace, asked without a day count or in
# other words ("work in a hybrid capacity from our Chicago office", "work
# from our Foster City HQ 3 days per week", "commute into Downtown Denver 5
# times a week ... in office"). The same question as the one above: still
# only ever offered.
_OFFICE_COME_IN = re.compile(
    r"\b(?:hq|headquarters)\b[^?]{0,60}\b(?:days?|times?)\b|"
    r"\b(?:days?|times?)\b[^?]{0,60}\b(?:hq|headquarters)\b|"
    r"\bcommut(?:e|ing|able)\b[^?]{0,160}"
    r"\b(?:office|hq|headquarters|on[- ]?site|in[- ]person|days?|times?)\b|"
    r"\b(?:hybrid|on[- ]?site|in[- ]office|in[- ]person)\b[^?]{0,80}"
    r"\b(?:office|hq|headquarters)\b",
    re.I,
)
# Never a choice of office, a count to type, a preference or a move.
_NOT_COME_IN = re.compile(
    r"\bwhich\b|\bhow (?:many|often|far|long)\b|\bprefer|\brelocat|\bremote\b|"
    r"\bwhere\b|\bwhat\b|\bclosest\b|\bnearest\b",
    re.I,
)
_PLACEHOLDER = "<company>"


def how_heard(text: str | None) -> bool:
    """A "how did you hear about us?" question (not "who referred you")."""
    t = str(text or "")
    return bool(_HOW_HEARD.search(t)) and not _ASKS_WHO.search(t)


def office_days(text: str | None) -> bool:
    """How many days in the office / on site (090 FR-104)."""
    t = str(text or "")
    if _OFFICE_DAYS.search(t):
        return True
    return bool(_OFFICE_COME_IN.search(t)) and not _NOT_COME_IN.search(t)


def job_relative(text: str | None, company_names: Iterable[str] = ()) -> bool:
    """Is the question about this company or this job ("why us", "who
    referred you", "have you worked here before")? How the user heard of a
    job and their office days are their own answers (090 FR-102)."""
    t = str(text or "")
    if not t:
        return False
    if how_heard(t) or office_days(t):
        return False
    if _HERE.search(t) or _US.search(t) or _PLACEHOLDER in t.lower():
        return True
    low = t.lower()
    for name in company_names:
        n = " ".join(str(name or "").lower().split())
        if len(n) >= 3 and re.search(
            rf"\b(?:with|at|for|to|by|of)\s+{re.escape(n)}\b", low
        ):
            return True
    return False


def names_company(text: str | None, company_names: Iterable[str] = ()) -> bool:
    """Does the text name one of these companies (or job titles) at all?"""
    low = " ".join(str(text or "").lower().split())
    return any(
        len(n) >= 3 and re.search(rf"(?<!\w){re.escape(n)}(?!\w)", low)
        for n in (" ".join(str(x or "").lower().split()) for x in company_names)
    )


# ── negation (R2) ─────────────────────────────────────────────────────────
_NEGATION = re.compile(
    r"\b(?:not|never|no|without|unable|unwilling|neither|nor)\b|n't\b|n’t\b|"
    r"\bun(?:willing|able|available|comfortable|authori[sz]ed|employed|"
    r"interested|qualified|restricted|limited|licensed|certified)\b|"
    r"\bnon[- ]?\w{3,}",
    re.I,
)


def negated(text: str | None) -> bool:
    return bool(text) and bool(_NEGATION.search(str(text)))


# ── who is asked about (R3) ───────────────────────────────────────────────
_OTHERS = {
    "spouse": "spouse",
    "husband": "spouse",
    "wife": "spouse",
    "partner": "partner",
    "relative": "relative",
    "relatives": "relative",
    "family": "relative",
    "related": "relative",
    "friend": "friend",
    "friends": "friend",
    "parent": "parent",
    "parents": "parent",
    "mother": "parent",
    "father": "parent",
    "sibling": "relative",
    "brother": "relative",
    "sister": "relative",
    "child": "relative",
    "children": "relative",
    "household": "relative",
    "acquaintance": "friend",
}
_WORD = re.compile(r"[a-z]+")


# Words that name the user's own details, not another person (087 T109):
# "Family Name" is the user's last name, "family leave" their own.
_OWN_PHRASES = re.compile(
    r"\bfamily[\s-]+name|\bfamily[\s-]+(?:leave|status)\b|\bparent[\s-]+company",
    re.I,
)


def subject(text: str | None) -> frozenset[str]:
    """Who else the question is about (empty: the user)."""
    t = _OWN_PHRASES.sub(" ", str(text or ""))
    return frozenset(_OTHERS[w] for w in _WORD.findall(t.lower()) if w in _OTHERS)


# ── what tells two alike wordings apart (R3) ──────────────────────────────
_NUMBER_WORDS = {
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
    "ten": "10",
}
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_CURRENCY = re.compile(
    r"[$€£¥₹]|\b(?:usd|eur|gbp|cad|aud|inr|jpy|chf|mxn|dollars?|euros?|pounds?|rupees?)\b",
    re.I,
)
_ZONES = {
    "pacific": "pacific",
    "pst": "pacific",
    "pdt": "pacific",
    "pt": "pacific",
    "eastern": "eastern",
    "est": "eastern",
    "edt": "eastern",
    "et": "eastern",
    "central": "central",
    "cst": "central",
    "cdt": "central",
    "ct": "central",
    "mountain": "mountain",
    "mst": "mountain",
    "mdt": "mountain",
    "mt": "mountain",
    "utc": "utc",
    "gmt": "utc",
    "bst": "uk",
    "cet": "cet",
    "cest": "cet",
    "ist": "ist",
    "aest": "aest",
    "hst": "hawaii",
    "akst": "alaska",
}
_STATES = [
    "alabama",
    "alaska",
    "arizona",
    "arkansas",
    "california",
    "colorado",
    "connecticut",
    "delaware",
    "florida",
    "georgia",
    "hawaii",
    "idaho",
    "illinois",
    "indiana",
    "iowa",
    "kansas",
    "kentucky",
    "louisiana",
    "maine",
    "maryland",
    "massachusetts",
    "michigan",
    "minnesota",
    "mississippi",
    "missouri",
    "montana",
    "nebraska",
    "nevada",
    "ohio",
    "oklahoma",
    "oregon",
    "pennsylvania",
    "tennessee",
    "texas",
    "utah",
    "vermont",
    "virginia",
    "washington",
    "wisconsin",
    "wyoming",
] + [
    "new hampshire",
    "new jersey",
    "new mexico",
    "new york",
    "north carolina",
    "north dakota",
    "rhode island",
    "south carolina",
    "south dakota",
    "west virginia",
    "district of columbia",
]
_COUNTRIES = [
    "canada",
    "mexico",
    "brazil",
    "argentina",
    "chile",
    "colombia",
    "peru",
    "germany",
    "france",
    "spain",
    "italy",
    "portugal",
    "ireland",
    "netherlands",
    "belgium",
    "switzerland",
    "austria",
    "sweden",
    "norway",
    "denmark",
    "finland",
    "poland",
    "india",
    "china",
    "japan",
    "korea",
    "singapore",
    "philippines",
    "vietnam",
    "thailand",
    "indonesia",
    "malaysia",
    "australia",
    "zealand",
    "israel",
    "egypt",
    "nigeria",
    "kenya",
    "africa",
    "uk",
    "britain",
    "england",
    "scotland",
    "wales",
    "usa",
    "america",
    "europe",
    "asia",
    "emea",
    "apac",
    "latam",
]
_CITIES = [
    "new york city",
    "nyc",
    "san francisco",
    "bay area",
    "los angeles",
    "seattle",
    "portland",
    "boston",
    "chicago",
    "austin",
    "dallas",
    "houston",
    "denver",
    "atlanta",
    "miami",
    "phoenix",
    "san diego",
    "san jose",
    "philadelphia",
    "toronto",
    "vancouver",
    "montreal",
    "london",
    "berlin",
    "paris",
    "dublin",
    "amsterdam",
    "sydney",
    "melbourne",
    "bangalore",
    "tokyo",
    "remote us",
]
_VERBS = {
    "relocate": "relocate",
    "relocation": "relocate",
    "relocating": "relocate",
    "move": "relocate",
    "moving": "relocate",
    "travel": "travel",
    "traveling": "travel",
    "travelling": "travel",
    "commute": "commute",
    "commuting": "commute",
    "onsite": "onsite",
    "on-site": "onsite",
    "on site": "onsite",
    "in office": "onsite",
    "in-office": "onsite",
    "in person": "onsite",
    "in-person": "onsite",
    "remote": "remote",
    "remotely": "remote",
    "hybrid": "hybrid",
    "lift": "lift",
    "lifting": "lift",
    "drive": "drive",
    "driving": "drive",
    "driver": "drive",
    "overtime": "overtime",
    "night": "nights",
    "nights": "nights",
    "overnight": "nights",
    "weekend": "weekends",
    "weekends": "weekends",
    "saturday": "weekends",
    "sunday": "weekends",
    "saturdays": "weekends",
    "sundays": "weekends",
}
_TOOLS = [
    "python",
    "java",
    "javascript",
    "typescript",
    "c++",
    "c#",
    "go",
    "golang",
    "rust",
    "ruby",
    "php",
    "swift",
    "kotlin",
    "scala",
    "sql",
    "nosql",
    "excel",
    "word",
    "powerpoint",
    "outlook",
    "tableau",
    "looker",
    "salesforce",
    "hubspot",
    "sap",
    "oracle",
    "workday",
    "quickbooks",
    "netsuite",
    "aws",
    "azure",
    "gcp",
    "docker",
    "kubernetes",
    "terraform",
    "linux",
    "windows",
    "macos",
    "react",
    "angular",
    "vue",
    "node",
    "django",
    "flask",
    "spring",
    "figma",
    "photoshop",
    "illustrator",
    "autocad",
    "solidworks",
    "jira",
    "git",
    "spanish",
    "french",
    "german",
    "mandarin",
    "chinese",
    "japanese",
    "portuguese",
    "arabic",
    "hindi",
    "korean",
    "italian",
    "russian",
    "cpa",
    "cfa",
    "pmp",
    "cdl",
    "cna",
    "rn",
    "lpn",
    "forklift",
    "osha",
    "hipaa",
    "series",
]


_NOT_TERM = re.compile(r"[^a-z0-9+#.\- ]")


def _phrases(text: str, vocab: Iterable[str]) -> frozenset[str]:
    words = " ".join(_NOT_TERM.sub(" ", text.lower()).split())
    # A full stop ends a sentence, not a term ("Python." is "python").
    low = " " + re.sub(r"\.(?=\s|$)", "", words) + " "
    return frozenset(v for v in vocab if f" {v} " in low)


@lru_cache(maxsize=1)
def _skills() -> tuple[str, ...]:
    terms: set[str] = set(_TOOLS)
    try:
        from app.services.field_data import lookup

        terms.update(t for t in lookup.all_terms() if t and len(t) >= 2)
    except Exception:  # noqa: BLE001 — the field data is optional here
        pass
    return tuple(sorted(terms))


def numbers(text: str | None) -> frozenset[str]:
    t = str(text or "").lower()
    found = set(_NUMBER.findall(t))
    found.update(_NUMBER_WORDS[w] for w in _WORD.findall(t) if w in _NUMBER_WORDS)
    return frozenset(found)


def zones(text: str | None) -> frozenset[str]:
    return frozenset(
        _ZONES[w] for w in _WORD.findall(str(text or "").lower()) if w in _ZONES
    )


def places(text: str | None) -> frozenset[str]:
    return _phrases(str(text or ""), [*_STATES, *_COUNTRIES, *_CITIES])


def skills(text: str | None) -> frozenset[str]:
    return _phrases(str(text or ""), _skills())


def verbs(text: str | None) -> frozenset[str]:
    t = str(text or "")
    return frozenset(_VERBS[v] for v in _phrases(t, _VERBS))


def currency(text: str | None) -> frozenset[str]:
    return frozenset(m.lower() for m in _CURRENCY.findall(str(text or "")))


# A degree or a kind of job: "Bachelor's" is not "Master's", "full-time" is
# not "part-time", whatever else the two wordings share.
_LEVELS = {
    "bachelor": "bachelor",
    "bachelors": "bachelor",
    "undergraduate": "bachelor",
    "master": "master",
    "masters": "master",
    "mba": "mba",
    "phd": "doctorate",
    "ph.d": "doctorate",
    "doctorate": "doctorate",
    "doctoral": "doctorate",
    "associate degree": "associate",
    "associates degree": "associate",
    "high school": "high_school",
    "ged": "high_school",
    "full-time": "full_time",
    "full time": "full_time",
    "fulltime": "full_time",
    "part-time": "part_time",
    "part time": "part_time",
    "parttime": "part_time",
    "contract": "contract",
    "contractor": "contract",
    "temporary": "temporary",
    "temp": "temporary",
    "seasonal": "seasonal",
    "internship": "internship",
    "intern": "internship",
    "permanent": "permanent",
    "freelance": "freelance",
}


def levels(text: str | None) -> frozenset[str]:
    return frozenset(_LEVELS[v] for v in _phrases(str(text or ""), _LEVELS))


# A name the short lists don't know ("Snowflake" vs "Databricks", "React
# Native" vs "React"): a capitalised word inside a sentence, or a word with
# a digit, "+" or "#" in it. Words the other readers already compare (time
# zones, places), and a few that are capitalised without naming anything,
# are left out. A Title Case label ("Willing To Relocate") tells nothing
# this way and is skipped.
_NAME_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9+#.'’\-]*")
_NOT_NAMES = frozenset(
    {
        "i",
        "i'm",
        "i’m",
        "time",
        "hours",
        "standard",
        "daylight",
        "zone",
        "coast",
        "us",
        "u.s",
        "u.s.",
        "united",
        "states",
        "yes",
        "no",
    }
)
_SMALL = frozenset({"a", "an", "the", "of", "to", "in", "on", "at", "for", "and", "or"})


def _name_words(sentence: str) -> list[str]:
    return [m.group(0).rstrip(".'’-") for m in _NAME_TOKEN.finditer(sentence)]


def names(text: str | None) -> frozenset[str] | None:
    """The named things in a wording, lowercased; None for a Title Case
    label (most words capitalised), where case says nothing."""
    t = str(text or "")
    known = set(_ZONES) | {
        w for v in (*_STATES, *_COUNTRIES, *_CITIES) for w in v.split()
    }
    found: set[str] = set()
    inner = 0
    capital = 0
    for sentence in re.split(r"[.?!:;\n]+(?:\s|$)", t):
        words = _name_words(sentence)
        for n, w in enumerate(words):
            low = w.lower()
            if low.endswith(("'s", "’s")):
                low = low[:-2]
            odd = any(c.isdigit() for c in w) and any(c.isalpha() for c in w)
            odd = odd or "+" in w or "#" in w
            cap = n > 0 and w[:1].isupper()
            if n > 0 and low not in _SMALL:
                inner += 1
                capital += cap
            if (cap or odd) and low not in _NOT_NAMES and low not in known:
                found.add(low)
    if inner and capital * 2 > inner:
        return None  # Title Case: case names nothing here
    return frozenset(found)


def _names_differ(a: str | None, b: str | None) -> bool:
    na, nb = names(a), names(b)
    if na is None or nb is None:
        return False
    return na != nb


def discriminators(a: str | None, b: str | None) -> list[str]:
    """Why two wordings may be two questions (empty: nothing tells them
    apart). ``subject`` is in the list too; the caller drops such a pair
    entirely."""
    out = []
    for name, read in (
        ("number", numbers),
        ("currency", currency),
        ("time_zone", zones),
        ("place", places),
        ("skill", skills),
        ("subject", subject),
        ("verb", verbs),
    ):
        if read(a) != read(b):
            out.append(name)
    if levels(a) != levels(b):
        out.append("level")
    if _names_differ(a, b):
        out.append("name")
    return out


# ── answers that go stale (R9) ────────────────────────────────────────────
_STALE = re.compile(
    r"\bstart|\bavailab|\bnotice\b|\bcurrent(?:ly)?\b|right now|\byears?\b|"
    r"\bpresently\b|\bstill\b",
    re.I,
)
STALE_DAYS = 60


def stale_topic(text: str | None) -> bool:
    return bool(text) and bool(_STALE.search(str(text)))


def stale(
    texts: Iterable[str | None],
    answered_at: datetime | None,
    now: datetime | None = None,
) -> bool:
    """A time-bound question (start date, notice, "currently", years of)
    answered more than 60 days ago."""
    if answered_at is None or not any(stale_topic(t) for t in texts):
        return False
    at = answered_at if answered_at.tzinfo else answered_at.replace(tzinfo=UTC)
    return ((now or datetime.now(UTC)) - at).days > STALE_DAYS


# ── a lone tick box that states something about the person (R14) ─────────
def statement(text: str | None) -> bool:
    """A label that says something rather than asks it ("I am a U.S.
    citizen"): the answer is in the wording itself."""
    t = " ".join(str(text or "").split())
    return bool(t) and not t.rstrip().endswith("?")
