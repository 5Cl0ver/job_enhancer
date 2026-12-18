"""The carry guard (spec 087 FR-15, PR 3): vetoes on 084 (Path M) fills.

The rules matcher names one catalog field for many wordings, and the answer
kept for that field then lands in every one of them. Some of those wordings
ask something else: an hourly rate is not a yearly salary, a commercial
licence is not a driver's licence, "most recent employer" is not "current
company". The 087 research measured 127 such wrong fills; this module names
each family and says, for one box and the field the matcher gave it, why the
field's answer must not go in.

Each guarded field has one meaning (its catalog meaning). A box whose words
ask a different thing never takes the field's answer (``POST
/v1/profile/resolve``), and an answer typed into such a box is never kept as
that field's (``write.settled_field``), so the wrong value can't reach the
field from either side.

``check`` returns the reason (a family name) or None. A veto is "nothing at
all": the box is left as the matcher's fallback. It reads the wording with
087's slot reader (``answer_anywhere.read``); without that reader it fails
closed: ``NO_READER``, and every fill becomes a card (``ask``).

Nothing here sends anything anywhere, and no value is logged.
"""

from __future__ import annotations

import re
from typing import Any

NO_READER = "no_reader"

# ── words ────────────────────────────────────────────────────────────────
_PERIODS = (
    (
        "hour",
        re.compile(
            r"\bhourly\b|\bper hour\b|\ban hour\b|\bby the hour\b|"
            r"/\s?(?:hr|hour|h)\b|\bhour(?:ly)? rate\b|\bper hr\b|\bp/hr?\b|"
            r"\(\s*hrs?\.?\s*\)|,\s*hrs?\b",
            re.I,
        ),
    ),
    ("day", re.compile(r"\bdaily\b|\bper day\b|\ba day\b|\bday rate\b", re.I)),
    ("week", re.compile(r"\bweekly\b|\bper week\b|\ba week\b", re.I)),
    (
        "month",
        re.compile(
            r"\bmonthly\b|\bper month\b|\ba month\b|/\s?mo\b|\bper mo?th?\b", re.I
        ),
    ),
    (
        "year",
        re.compile(
            r"\bannual(?:ly)?\b|\byearly\b|\bper (?:year|annum)\b|\ba year\b|"
            r"\bp\.?a\.?\b|/\s?(?:yr|year)\b|\bper yr\b|\(\s*yr\.?\s*\)",
            re.I,
        ),
    ),
)
# Pay that is more than the base figure: bonus, equity, commission on top.
_TOTAL_PAY = re.compile(
    r"\btotal (?:comp|compensation|pay|package|cash|rewards?|earnings)\b|"
    r"\bon[- ]target\b|\bOTE\b|"
    r"\bbase\s*(?:\+|plus|and)\s*(?:bonus|equity|commission|variable)|"
    r"(?<!not )\b(?:incl(?:uding|\.)?|plus|with)\s+"
    r"(?:bonus|bonuses|equity|commission|stock|variable)\b|"
    r"\bbonus\s*(?:\+|and|&)\s*equity\b",
    re.I,
)
# Pay you earn or earned, not pay you want (085 named pay.expected for it).
_EARNED = re.compile(
    r"\b(?:current(?:ly)?|present|previous(?:ly)?|prior|last|most recent|former|"
    r"past)\b|\bearn(?:s|ed|ing)?\b|\bmaking\b",
    re.I,
)
# Someone else's details (a reference's, a manager's), not the user's own.
_SOMEONE_ELSE = re.compile(
    r"\breferen(?:ce|ces)\b|\breferee\b|\breferr(?:er|al|ed)\b|\bmanager'?s?\b|"
    r"\bsupervisor'?s?\b|\bemergency\b|\bspouse\b|\bnext of kin\b",
    re.I,
)
# The name of something else (a security question's pet, school, street;
# a company's or a mother's maiden name), not the person's own name.
_NOT_YOUR_NAME = re.compile(
    r"\bpets?\b|\bmaiden\b|\bmascot\b|\bstreet\b|\bschool\b|\bteacher\b|"
    r"\bfriend\b|\bhospital\b|\bchildhood\b|\bmother'?s?\b|\bfather'?s?\b|"
    r"\bsibling'?s?\b|\bbrother'?s?\b|\bsister'?s?\b|\bcar\b|\bbook\b|"
    r"\bmovie\b|\bsong\b|\bcompany\b|\bemployer\b|\bsecurity question\b",
    re.I,
)
_NAME_FIELDS = frozenset(
    {
        "contact.first_name",
        "contact.last_name",
        "contact.full_name",
        "contact.middle_name",
        "contact.preferred_name",
        "contact.preferred_last_name",
    }
)
# A detail of the employer or the job, not its name or title.
_COMPANY_DETAIL = re.compile(
    r"\bphone\b|\be-?mail\b|\bwebsite\b|\burl\b|\baddress\b|\bcity\b|\bstate\b|"
    r"\blocation\b|\bzip\b|\bpostal\b|\bdates?\b|\bstart(?:ed)?\b|\bend(?:ed)?\b|"
    r"\bsalary\b|\bpay\b|\bmanager\b|\bsupervisor\b|\breason\b|\bindustry\b|"
    r"\bsize\b|\bduties\b|\bresponsibilities\b",
    re.I,
)
# The job's place (or a place you'd like), not where you live.
_JOB_PLACE = re.compile(
    r"\bapplying\b|\bthis (?:job|role|position|opening)\b|\bjob\b|\brole\b|"
    r"\bposition\b|\boffice\b|\bstore\b|\bbranch\b|\bwork location\b|"
    r"\bwork in\b|\bwork from\b|\bprefer(?:red)?\b|\blike to\b|\brelocat",
    re.I,
)
_CLEARANCE_PAST = re.compile(
    r"\bhighest\b|\bever\b|\bpreviously\b|\bin the past\b|\bprior\b|\bformer(?:ly)?\b|"
    r"\b(?:have|has) (?:you )?held\b|\bheld in\b|\bexpired\b|\binactive\b",
    re.I,
)
_LEVEL_QUESTION = re.compile(
    r"\b(?:what|which)\b[^?]{0,40}\b(?:level|type|kind|clearance)\b|\blevel\b", re.I
)
_YESNO_QUESTION = re.compile(
    r"^\s*(?:do|does|are|is|have|has|will|would|can|could)\b", re.I
)
_WILLING = re.compile(
    r"\bwilling\b|\bopen to\b|\bwant to\b|\binterested\b|\bprepared to\b", re.I
)
_ABLE = re.compile(r"\beligib|\bable to\b|\bcan you\b|\bqualif", re.I)
_COMMERCIAL_LICENSE = re.compile(
    r"\bcommercial\b|\bCDL\b|\bclass [abc]\b|\bchauffeur|\bforklift\b|\bpilot\b|"
    r"\bdriving record\b|\bmotor vehicle record\b|\bMVR\b",
    re.I,
)
_LICENSE_AND_MORE = re.compile(
    r"\b(?:and|&|with|plus|also)\b[^?.]{0,40}\b(?:transportation|vehicle|car|automobile|insurance)\b|"
    r"\b(?:transportation|vehicle|car|automobile|insurance)\b[^?.]{0,40}\b(?:and|&)\b[^?.]{0,30}\blicen[cs]e",
    re.I,
)
_FUTURE = re.compile(
    r"\bfuture\b|\bat any (?:point|time)\b|\bwill you\b|\bwould you\b|\bever\b|"
    r"\bgoing forward\b|\blater\b|\bwill require\b|\bwill need\b",
    re.I,
)
_STAY_WHERE_YOU_ARE = re.compile(
    r"\bremain\b|\bstay\b|\bcurrent (?:location|country|residence)\b|"
    r"\bcountry of (?:residence|citizenship)\b|"
    r"\bwhere you (?:currently )?(?:live|reside)\b",
    re.I,
)
_US_PLACES = frozenset({"usa", "america"})
_MILITARY = re.compile(
    r"\bmilitary\b|\barmed forces\b|\bserved\b|\bservice ?member\b|\bnational guard\b|"
    r"\breserves?\b|\bactive duty\b",
    re.I,
)
_VETERAN = re.compile(r"\bveteran\b", re.I)
_FAMILY_OF = re.compile(r"\bspouse\b|\bdependent\b|\bfamily member\b|\bwidow", re.I)
_OTHER_PHONE = re.compile(
    r"\b(?:home|work|office|business|alternate|alternative|secondary|emergency|"
    r"landline|land line|fax)\b",
    re.I,
)
_NOT_NOW = re.compile(
    r"\bmost recent\b|\blast\b|\blatest\b|\bprevious(?:ly)?\b|\bprior\b|"
    r"\bformer\b|\bpast\b",
    re.I,
)
_LANGUAGES = re.compile(
    r"\b(?:english|spanish|french|german|italian|portuguese|chinese|mandarin|cantonese|"
    r"japanese|korean|hindi|arabic|russian|dutch|polish|vietnamese|tagalog|filipino|"
    r"turkish|hebrew|swedish|norwegian|danish|finnish|greek|ukrainian|bengali|urdu|"
    r"punjabi|tamil|telugu|thai|indonesian|malay|persian|farsi|swahili|czech|romanian|"
    r"hungarian|sign language|asl)\b",
    re.I,
)
_ONE_LANGUAGE_LEVEL = re.compile(
    r"\bproficien|\bfluen|\blevel\b|\bassess|\brate\b|\bhow well\b|\bnative\b", re.I
)
_DEGREE_NAMED = re.compile(
    r"\bB\.?S\.?c?\b|\bB\.?A\.?\b|\bM\.?S\.?c?\b|\bM\.?A\.?\b|\bM\.?Eng\b|\bJ\.?D\.?\b|"
    r"\bM\.?D\.?\b|\bdiploma\b|\bcertificate\b|\bfollowing level\b"
)
_DEGREE_LEVELS = frozenset(
    {"bachelor", "master", "mba", "doctorate", "associate", "high_school"}
)
_WHEN_YOU_START = re.compile(
    r"\bearliest\b|\bavailab|\b(?:can|could|would|able to|will) (?:you )?start\b|"
    r"\bwhen (?:can|could|would) you\b|\bdesired\b|\banticipated\b|\bexpected\b|"
    r"\bpreferred\b|\bsoonest\b|\bproposed\b|\bpossible\b|\byour start\b",
    re.I,
)
_TRAVEL_AMOUNT = re.compile(
    r"\bpercent|%|\bhow much\b|\bhow often\b|\bamount\b|\bdays\b|\bfrequency\b", re.I
)
_PASS_TEST = re.compile(
    r"\bpass\b|\bclean\b|\bfail(?:ed)?\b|\btested positive\b|\bnegative result\b",
    re.I,
)
_DRUG = re.compile(r"\bdrug|\bsubstance|\btox", re.I)
_MORE_CHECKS = re.compile(
    r"\bcredit\b|\bmotor vehicle\b|\bMVR\b|\bfingerprint|\breference check|"
    r"\bphysical\b",
    re.I,
)
_BACKGROUND = re.compile(r"\bbackground\b", re.I)
_YES_NO_WORDS = frozenset({"yes", "no", "y", "n", "true", "false"})


# ── the reader ───────────────────────────────────────────────────────────
def _reader():
    """087's slot reader, or None when it can't be loaded (fail closed)."""
    try:
        from app.profile.answer_anywhere import decide, read
    except ImportError:
        return None
    return read, decide


def reader_ready() -> bool:
    return _reader() is not None


# ── values ───────────────────────────────────────────────────────────────
def _yes_no(value: Any) -> bool | None:
    """True for a yes/no answer, False for anything else, None for none."""
    if value is None:
        return None
    if isinstance(value, bool):
        return True
    words = re.findall(r"[a-z]+", str(value).lower())
    return bool(words) and words[0] in _YES_NO_WORDS


def _money(value: Any) -> tuple[str, str]:
    """(period, currency) of a kept money answer, the store's defaults when
    missing (a plain number typed into a box is kept as USD a year)."""
    if isinstance(value, dict):
        return (
            str(value.get("period") or "year").lower(),
            str(value.get("currency") or "USD").lower(),
        )
    return "year", "usd"


def _periods(text: str) -> set[str]:
    return {p for p, rx in _PERIODS if rx.search(text)}


# ── one family per field ─────────────────────────────────────────────────
def _pay(field_key: str, text: str, raw: str, value: Any, read) -> str | None:
    """``raw`` is the whole wording: a "Note: hourly" after the question is
    dropped from ``text`` but still says what the box takes."""
    period, cur = _money(value)
    said = _periods(text) | _periods(raw)
    if said and said != {period}:
        return "pay_period"  # an hourly rate is not a yearly salary
    named = read.currency(text) | read.currency(raw)
    if named and named != {cur}:
        return "pay_currency"
    if _TOTAL_PAY.search(text) or _TOTAL_PAY.search(raw):
        return "pay_total"  # base pay is not base + bonus + equity
    if field_key == "pay.expected" and _EARNED.search(text):
        return "pay_earned"  # what you earn(ed) is not what you want
    if field_key == "pay.current" and _NOT_NOW.search(text):
        return "current_not_recent"  # a past job's pay is not today's
    return None


def _shape_of_box(text: str, kind: str, options: tuple[str, ...], read) -> str:
    s = read.shape(kind or "text", options)
    if s == "yesno":
        return "yesno"
    if s in ("choice", "multi"):
        return "level"
    if _LEVEL_QUESTION.search(text) and not _YESNO_QUESTION.search(text):
        return "level"
    if _YESNO_QUESTION.search(text):
        return "yesno"
    return "level" if _LEVEL_QUESTION.search(text) else ""


def _clearance(text, kind, options, value, read) -> str | None:
    if _CLEARANCE_PAST.search(text):
        return "clearance_past"  # the highest ever held is not what is held now
    if value is None:
        return None
    box = _shape_of_box(text, kind, options, read)
    yn = _yes_no(value)
    if (box == "level" and yn) or (box == "yesno" and yn is False):
        return "clearance_shape"  # "Do you hold one?" is not "Which level?"
    return None


def _clearance_eligible(text: str) -> str | None:
    if _WILLING.search(text) and not _ABLE.search(text):
        return "clearance_willing"  # willing to get one is not able to
    return None


def _license(text: str) -> str | None:
    if _COMMERCIAL_LICENSE.search(text):
        return "license_commercial"
    if _LICENSE_AND_MORE.search(text):
        return "license_and_car"
    return None


def _other_country(text: str, read) -> bool:
    from app.profile import answer_once_guard as guard

    countries = set(guard._COUNTRIES) - _US_PLACES
    return bool(guard.places(text) & countries)


def _sponsorship(text: str, read) -> str | None:
    if _STAY_WHERE_YOU_ARE.search(text):
        return "sponsorship_place"  # to stay where you live is not for this job
    if _other_country(text, read):
        return "sponsorship_country"
    if not _FUTURE.search(text):
        return "sponsorship_tense"  # now only is not now or in the future
    return None


def _authorized(text: str, read) -> str | None:
    if _other_country(text, read):
        return "authorized_country"
    if _STAY_WHERE_YOU_ARE.search(text):
        return "authorized_place"
    return None


def _veteran(text: str) -> str | None:
    if _FAMILY_OF.search(text):
        return "veteran_family"
    if _MILITARY.search(text) and not _VETERAN.search(text):
        return "veteran_military"  # any service is not protected veteran status
    return None


def _phone(text: str) -> str | None:
    return "phone_other_line" if _OTHER_PHONE.search(text) else None


def _current(text: str) -> str | None:
    if _NOT_NOW.search(text):
        return "current_not_recent"
    if _COMPANY_DETAIL.search(text):
        return "current_detail"  # the company's phone is not its name
    return None


def _languages(text: str) -> str | None:
    if _LANGUAGES.search(text) or _ONE_LANGUAGE_LEVEL.search(text):
        return "language_one"  # one language's level is not the list you speak
    return None


def _degree(text: str) -> str | None:
    from app.profile import answer_once_guard as guard

    if guard.levels(text) & _DEGREE_LEVELS or _DEGREE_NAMED.search(text):
        return "degree_level"
    return None


def _start(text: str) -> str | None:
    if not _WHEN_YOU_START.search(text):
        return "start_bare"  # a bare "Start date" may be a past job's
    return None


def _travel(text, kind, options, value, read) -> str | None:
    if value is None:
        return None
    amount = bool(_TRAVEL_AMOUNT.search(text)) or any(
        re.search(r"%|\d", o) for o in options
    )
    yn = _yes_no(value)
    if amount and yn:
        return "travel_shape"  # yes is not a share of the time
    yes_no_box = _shape_of_box(text, kind, options, read) == "yesno"
    if not amount and yn is False and yes_no_box:
        return "travel_shape"  # a share of the time is not yes
    return None


def _drug(text: str) -> str | None:
    if _PASS_TEST.search(text):
        return "drug_pass"  # willing to take one is not able to pass it
    if _BACKGROUND.search(text) or _MORE_CHECKS.search(text):
        return "checks_more"
    return None


def _background(text: str) -> str | None:
    if _DRUG.search(text) or _MORE_CHECKS.search(text):
        return "checks_more"  # a background check AND a drug screen is two
    return None


def _custom(text, kind, options, company, label, layer, scope, read, decide):
    """A field of the user's own: its label is the wording they answered."""
    b = read.reading(text, kind or "text", tuple(options), company or "")
    if b.scoped and scope != "job":
        return "company"  # a company's own question, answered for another
    if label and layer not in ("user_wording", "exact"):
        a = read.reading(label, kind or "text", tuple(options), company or "")
        why = decide.vetoes(a, b, same_company=True)
        if why or a.content != b.content:
            return "custom_" + (why[0] if why else "words")
    return None


# ── the check ────────────────────────────────────────────────────────────
def check(
    field_key: str | None,
    text: str,
    *,
    kind: str | None = None,
    options: tuple[str, ...] | list[str] = (),
    company: str | None = None,
    value: Any = None,
    label: str | None = None,
    layer: str | None = None,
    scope: str | None = None,
) -> str | None:
    """Why the box (``text``, ``kind``, ``options``) must not take
    ``field_key``'s answer (``value``, kept as ``scope``), or None.

    ``label`` and ``layer``: a custom field's label and the layer that named
    it. ``NO_READER`` when the slot reader can't be loaded.
    """
    if not field_key:
        return None
    r = _reader()
    if r is None:
        return NO_READER
    read, decide = r
    opts = tuple(str(o) for o in options or ())
    t = read.prep(text or "", company or "")
    if field_key.startswith("custom."):
        return _custom(t, kind, opts, company, label, layer, scope, read, decide)
    from app.profile import catalog

    f = catalog.field(field_key)
    if f is None:
        return None
    if f.type == "money":
        return _pay(field_key, t, text or "", value, read)
    if field_key.startswith("exp.current_"):
        return _current(t)
    if field_key.startswith(("contact.", "links.")) and _SOMEONE_ELSE.search(t):
        return "someone_else"  # a reference's LinkedIn is not yours
    if field_key in _NAME_FIELDS and _NOT_YOUR_NAME.search(t):
        return "not_your_name"  # your first pet's name is not your first name
    if (
        field_key.startswith("address.")
        and field_key != "address.based_in_country"
        and _JOB_PLACE.search(t)
    ):
        return "job_place"  # the job's city is not where you live
    rule = _RULES.get(field_key)
    if rule is None:
        return None
    kind_, fn = rule
    if kind_ == "text":
        return fn(t)
    if kind_ == "read":
        return fn(t, read)
    return fn(t, kind, opts, value, read)


_RULES = {
    "auth.clearance": ("box", _clearance),
    "auth.clearance_eligible": ("text", _clearance_eligible),
    "legal.drivers_license": ("text", _license),
    "auth.sponsorship": ("read", _sponsorship),
    "auth.authorized": ("read", _authorized),
    "selfid.veteran": ("text", _veteran),
    "contact.phone": ("text", _phone),
    "exp.languages": ("text", _languages),
    "exp.degree_completed": ("text", _degree),
    "avail.start_date": ("text", _start),
    "avail.travel": ("box", _travel),
    "legal.drug_test": ("text", _drug),
    "legal.background_check": ("text", _background),
}

# The families the guard names (tests/data/carry_guard_families.json).
FAMILIES = frozenset(
    {
        "pay_period",
        "pay_currency",
        "pay_total",
        "clearance_past",
        "clearance_shape",
        "clearance_willing",
        "license_commercial",
        "license_and_car",
        "sponsorship_place",
        "sponsorship_country",
        "sponsorship_tense",
        "authorized_country",
        "authorized_place",
        "veteran_family",
        "veteran_military",
        "phone_other_line",
        "current_not_recent",
        "current_detail",
        "pay_earned",
        "someone_else",
        "not_your_name",
        "job_place",
        "language_one",
        "degree_level",
        "start_bare",
        "travel_shape",
        "drug_pass",
        "checks_more",
        "company",
    }
)
