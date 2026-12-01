"""Pay in any currency and period (spec 046, research R4).

``parse_pay`` reads "$25–35/hr", "45.000 – 55.000 € brutto/Jahr",
"£30k-£35k pa", "₹6,00,000 per annum", "12 LPA", "28 000 € par an",
"desde 1.500 € al mes". It skips amounts next to bonus, budget, revenue,
tuition and the like, and only counts an amount that names a currency or a
period. With no period, it guesses only when the size makes it clear (22 is
hourly, 52,000 is yearly) and only for currencies where that holds.

``under_minimum`` compares the top of the range, made yearly, with the
user's yearly minimum, and only in the same currency. Anything unclear gives
None: the caller keeps the job.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# Yearly = amount × this (research R4: 2080 hours, 260 days, 52 weeks).
PER_YEAR = {"hour": 2080, "day": 260, "week": 52, "month": 12, "year": 1}

_SYMBOLS = (
    ("US$", "USD"),
    ("CA$", "CAD"),
    ("C$", "CAD"),
    ("AU$", "AUD"),
    ("A$", "AUD"),
    ("NZ$", "NZD"),
    ("S$", "SGD"),
    ("R$", "BRL"),
    ("MX$", "MXN"),
    ("£", "GBP"),
    ("€", "EUR"),
    ("₹", "INR"),
    ("¥", "JPY"),
    ("zł", "PLN"),
    ("$", "$"),
)
_CODES = [
    "USD",
    "EUR",
    "GBP",
    "CAD",
    "AUD",
    "NZD",
    "INR",
    "CHF",
    "SGD",
    "JPY",
    "MXN",
    "BRL",
    "ZAR",
    "PLN",
    "SEK",
    "NOK",
    "DKK",
    "HKD",
    "AED",
]
_WORDS = {
    "dollar": "$",
    "dollars": "$",
    "euro": "EUR",
    "euros": "EUR",
    "pound": "GBP",
    "pounds": "GBP",
    "rupee": "INR",
    "rupees": "INR",
    "rs": "INR",
    "inr": "INR",
}
# Currencies written with "$": a bare "$" is the search country's when it's one
# of these, else US dollars.
DOLLARS = frozenset({"USD", "CAD", "AUD", "NZD", "SGD", "MXN", "HKD"})
# Where an amount's size alone tells the period (22 → hourly, 52,000 → yearly).
_SIZE_GUESS = frozenset({"USD", "CAD", "AUD", "NZD", "GBP", "EUR", "CHF", "SGD"})

_CUR = (
    "|".join(re.escape(s) for s, _ in _SYMBOLS)
    + "|"
    + "|".join(_CODES)
    + r"|rs\.?|rupees?|dollars?|euros?|pounds?"
)
_NUM = re.compile(
    r"(?<![\d.,])(?:\d{1,2}(?:,\d{2})+,\d{3}"  # Indian grouping 6,00,000
    r"|\d{1,3}(?:[.,'   ]\d{3})+(?:[.,]\d{1,2})?"
    r"|\d+(?:[.,]\d{1,2})?)(?![\d])"
)
_PREFIX = re.compile(rf"(?<![A-Za-z])(?:{_CUR})\s?$", re.IGNORECASE)
_MULT = re.compile(
    r"^\s?(k|lpa|lakhs?|lacs?|l|crores?|cr|m|mm|mn|mio|millions?|billions?|bn|mrd)"
    r"(?![a-z])",
    re.IGNORECASE,
)
# "$20M company", "€2 Mio. Umsatz": millions are never a salary.
_MILLIONS = frozenset(
    ["m", "mm", "mn", "mio", "million", "millions", "billion", "billions", "bn", "mrd"]
)
_SUFFIX = re.compile(rf"^\s?(?:{_CUR})(?![a-z])", re.IGNORECASE)
# A period may sit after each end of a range: "$17/hr - $22/hr",
# "$17 an hour to $22 an hour".
_GAP_PERIOD = (
    r"(?:/\s*|per\s+|an?\s+|pro\s+|par\s+|por\s+)"
    r"(?:hours?|hrs?|h|std|stunde|heure|hora|days?|weeks?|wk|months?|mo|years?|yr)"
    r"|ph|p/h|pa|p\.a\.|hourly|annually|monthly|weekly"
)
_RANGE_GAP = re.compile(
    rf"^\s*(?:{_GAP_PERIOD})?\s*(?:{_CUR})?\s*"
    rf"(?:-|–|—|~|to|bis|à|a|au|hasta|and|und|et|y)\s*(?:{_CUR})?\s*$",
    re.IGNORECASE,
)
# "$15 per delivery", "$0.50 per mile": paid per something that isn't time.
_PER_UNIT = re.compile(
    r"^\s*(?:/\s*|(?:per|an?|each|every|par|pro|por|je)\s+)([^\W\d_]+)", re.IGNORECASE
)
_TIME_WORDS = frozenset(
    [
        "hour",
        "hours",
        "hr",
        "hrs",
        "h",
        "day",
        "days",
        "d",
        "week",
        "weeks",
        "wk",
        "wks",
        "w",
        "month",
        "months",
        "mo",
        "mos",
        "mth",
        "m",
        "year",
        "years",
        "yr",
        "yrs",
        "y",
        "a",
        "annum",
        "an",
        "std",
        "stunde",
        "stunden",
        "heure",
        "heures",
        "hora",
        "horas",
        "tag",
        "tage",
        "jour",
        "jours",
        "dia",
        "día",
        "dias",
        "días",
        "woche",
        "wochen",
        "semaine",
        "semaines",
        "semana",
        "semanas",
        "monat",
        "monate",
        "mois",
        "mes",
        "meses",
        "jahr",
        "jahre",
        "año",
        "años",
        "ano",
        "anos",
    ]
)
_FROM = re.compile(
    rf"(?:from|starting at|starting from|starts at|ab|à partir de|a partir de|desde"
    rf"|minimum|min\.?|at least|mindestens)\s*:?\s*(?:{_CUR})?\s*$",
    re.IGNORECASE,
)
_UP_TO = re.compile(
    rf"(?:up to|bis zu|jusqu'à|jusqu’à|hasta|maximum|max\.?)\s*:?\s*(?:{_CUR})?\s*$",
    re.IGNORECASE,
)
# Amounts that aren't the job's pay: a bonus, a budget, a company's revenue.
_NOT_PAY_WORDS = (
    r"bonus(?:es)?|sign[- ]?on|signing|budgets?|revenues?|turnover|tuition"
    r"|reimburse\w*|relocation|referral|stipend|allowance|401\s?\(?k\)?|funding"
    r"|raised|valuation|equity|per diem|umsatz|prämie|praemie|prime|bono"
    r"|chiffre d.affaires|presupuesto|facturación|in sales|sales of"
    r"|overtime|differential|discount|gas card"
    r"|parking|uniform|insurance|costs?|premiums?|fees?|deductible|match"
)
_NOT_PAY = re.compile(rf"\b(?:{_NOT_PAY_WORDS})\b", re.IGNORECASE)
# The same words right after an amount ("$5,000 sign-on bonus"), at most one
# word between; "plus bonus" or "and equity" is about the pay before it.
_NOT_PAY_AFTER = re.compile(
    rf"^\s*(?!(?:plus|and|with|und|et|y|or|oder|ou)\b)(?:[\w-]+\s+)?"
    rf"(?:{_NOT_PAY_WORDS}|tips?|gratuit\w*|commissions?)\b",
    re.IGNORECASE,
)
_PAY_WORDS = re.compile(
    r"\b(?:salary|pay|paid|compensation|wages?|rate|earn\w*|ote|ctc|gehalt"
    r"|vergütung|verguetung|lohn|stundenlohn|salaire|rémunération|remuneration"
    r"|salario|sueldo|retribución|base)\b",
    re.IGNORECASE,
)
# A period named before the amount: "Hourly rate: 22", "Annual salary 45k".
_LABEL_PERIODS = {
    "hour": r"\bhourly\b|\bper hour\b|\bstundenlohn\b|\btaux horaire\b",
    "day": r"\bdaily\b|\bday rate\b|\bper day\b|\btagessatz\b",
    "week": r"\bweekly\b|\bper week\b",
    "month": r"\bmonthly\b|\bper month\b|\bmonatlich\b|\bmonatsgehalt\b"
    r"|\bmensuel(?:le)?\b|\bmensual\b",
    "year": r"\bannual(?:ly)?\b|\byearly\b|\bper (?:year|annum)\b|\bjahresgehalt\b"
    r"|\bannuel(?:le)?\b|\banual\b",
}
_LABEL_PERIOD_RES = {
    p: re.compile(rx, re.IGNORECASE) for p, rx in _LABEL_PERIODS.items()
}
# A labeled pay line in a posting: "Salary: $55,000", "- Pay: $27 - $32 per
# hour", "Vergütung: 13 € pro Stunde", "Salary £29,000 a year".
_PAY_LINE = re.compile(
    r"(?:^|\n|[.;]\s+)[-*•\s]*(?:base\s+|estimated\s+)?"
    r"(?:pay(?:\s+range|\s+rate|\s+transparency)?|salary(?:\s+range)?|compensation"
    r"|wages?|hourly\s+rate|rate\s+of\s+pay|ote|ctc|gehalt|vergütung|verguetung"
    r"|lohn|stundenlohn|salaire|rémunération|remuneration|salario|sueldo"
    r"|retribución)\b[^:\n\d$€£₹]{0,25}:?\s*((?=[$€£₹\d]|[A-Z]{3}\s?\d)[^\n]*)",
    re.IGNORECASE,
)

# A number that counts something else: "40 hours per week", "3 years", "20%".
_NOT_AMOUNT = re.compile(
    r"^\s*\+?\s*(?:hours?|hrs?|h\b|stunden|std|heures?|horas?|days?|jours?|d[ií]as?"
    r"|tagen?|weeks?|wochen?|semaines?|semanas?|months?|monaten?|mois|meses|years?"
    r"|yrs?|ans|años|jahren?|%|percent|per ?cent|people|persons?|employees|miles"
    r"|mi\b|km|kg|lbs|sq|ft|shifts?|weekends?|positions?|openings?|x\b)",
    re.IGNORECASE,
)

_PERIODS = {
    "hour": (
        r"/\s*(?:hour|hr|h|std|stunde|heure|hora)\b"
        r"|\b(?:per|an|a|par|por|pro|la|de l')\s*(?:hour|hr|heure|hora|stunde)\b"
        r"|\bhourly\b|\bp/?h\b|\bstundenlohn\b|\bstündlich\b|\bhoraire\b|\bhr\b"
    ),
    "day": (
        r"/\s*(?:day|d|tag|jour|día|dia)\b"
        r"|\b(?:per|a|par|por|pro|al)\s*(?:day|tag|jour|día|dia)\b"
        r"|\bdaily\b|\bday rate\b|\btagessatz\b|\bjournalier\b"
    ),
    "week": (
        r"/\s*(?:week|wk|w|woche|semaine|semana)\b"
        r"|\b(?:per|a|par|por|pro|la|al)\s*(?:week|wk|woche|semaine|semana)\b"
        r"|\bweekly\b|\bp/?w\b|\bwöchentlich\b|\bhebdomadaire\b|\bsemanal\b"
    ),
    "month": (
        r"/\s*(?:month|mo|mth|m|monat|mois|mes)\b"
        r"|\b(?:per|a|par|por|pro|al|au|im)\s*(?:month|mo|monat|mois|mes)\b"
        r"|\bmonthly\b|\bpcm\b|\bmonatlich\b|\bmonatsgehalt\b|\bmensuel(?:le)?\b"
        r"|\bmensual\b|\bmtl\b"
    ),
    "year": (
        r"/\s*(?:year|yr|y|a|an|año|ano|jahr|annum)\b"
        r"|\b(?:per|a|par|por|pro|al|im)\s*(?:year|yr|annum|an|año|jahr)\b"
        r"|\byearly\b|\bannual(?:ly)?\b|\bp\.\s?a\.?|\bpa\b|\bjährlich\b"
        r"|\bjahresgehalt\b|\bannuel(?:le)?s?\b|\banual(?:es)?\b|\blpa\b|\bctc\b"
    ),
}
_PERIOD_RES = {p: re.compile(rx, re.IGNORECASE) for p, rx in _PERIODS.items()}


@dataclass(frozen=True)
class Pay:
    """Pay as listed: ``low``/``high`` in ``currency`` per ``period``
    (hour/day/week/month/year). ``high`` is None for "from 40,000";
    ``low`` is None for "up to 50,000"."""

    low: float | None
    high: float | None
    currency: str | None
    period: str | None
    text: str = ""

    @property
    def top(self) -> float | None:
        return self.high

    def yearly(self, amount: float | None) -> float | None:
        if amount is None or self.period not in PER_YEAR:
            return None
        return amount * PER_YEAR[self.period]

    @property
    def yearly_top(self) -> float | None:
        return self.yearly(self.top)

    @property
    def yearly_low(self) -> float | None:
        return self.yearly(self.low)


@dataclass
class _Amount:
    value: float
    start: int
    end: int
    currency: str | None
    mult: str | None
    # A bare "$" read as the search country's dollar: a code after it wins.
    guessed: bool = False
    # Two currencies on one amount ("C$45,000 USD"): unclear.
    clash: bool = False


def _number(raw: str) -> float | None:
    s = re.sub(r"['   ]", "", raw)
    if "," in s and "." in s:
        dec = "," if s.rfind(",") > s.rfind(".") else "."
        s = s.replace("." if dec == "," else ",", "").replace(dec, ".")
    elif "," in s:
        s = (
            s.replace(",", "")
            if re.fullmatch(r"\d+(?:,\d{2,3})*,\d{3}", s)
            else (s.replace(",", "."))
        )
    elif "." in s and re.fullmatch(r"\d{1,3}(?:\.\d{3})+", s):
        s = s.replace(".", "")
    try:
        return float(s)
    except ValueError:
        return None


def _currency(token: str | None, default: str | None) -> str | None:
    if not token:
        return None
    t = token.strip().rstrip(".")
    for symbol, code in _SYMBOLS:
        if t == symbol:
            return _dollar(default) if code == "$" else code
    upper = t.upper()
    if upper in _CODES:
        return upper
    code = _WORDS.get(t.lower())
    if code == "$":
        return _dollar(default)
    return code


def _dollar(default: str | None) -> str:
    return default if default in DOLLARS else "USD"


def _multiplier(token: str | None) -> float:
    t = (token or "").lower()
    if t.startswith(("lakh", "lac")) or t in ("l", "lpa"):
        return 100_000
    if t.startswith(("crore", "cr")):
        return 10_000_000
    return 1_000 if t == "k" else 1


def _lakhs(mult: str | None) -> bool:
    return _multiplier(mult) >= 100_000


def _amounts(text: str, default: str | None) -> list[_Amount]:
    out: list[_Amount] = []
    for m in _NUM.finditer(text):
        value = _number(m.group())
        if value is None:
            continue
        start, end = m.start(), m.end()
        currency = None
        guessed = clash = False
        prefix = _PREFIX.search(text[max(0, start - 8) : start])
        if prefix:
            currency = _currency(prefix.group().strip(), default)
            guessed = prefix.group().strip() == "$"
            start -= len(prefix.group())
        mult = _MULT.match(text[end : end + 8])
        if mult:
            end += len(mult.group())
        suffix = _SUFFIX.match(text[end : end + 10])
        if suffix:
            named = _currency(suffix.group().strip(), default)
            if currency is None or (
                guessed and named and suffix.group().strip() != "$"
            ):
                currency, guessed = named, False
            elif named and named != currency:
                clash = True
            end += len(suffix.group())
        if currency is None and mult is None and _NOT_AMOUNT.match(text[end:]):
            continue
        token = mult.group(1).lower() if mult else None
        if token in _MILLIONS:
            continue
        out.append(
            _Amount(
                value * _multiplier(token), start, end, currency, token, guessed, clash
            )
        )
    return out


def _period_in(window: str, last: bool = False) -> str | None:
    found = [
        (m.start(), p) for p, rx in _PERIOD_RES.items() if (m := rx.search(window))
    ]
    if not found:
        return None
    return (max if last else min)(found)[1]


def _label_period(window: str) -> str | None:
    found = [
        (m.start(), p)
        for p, rx in _LABEL_PERIOD_RES.items()
        if (m := rx.search(window))
    ]
    return max(found)[1] if found else None


def _clause(window: str) -> str:
    """The words since the last comma, plus sign or "plus"."""
    return re.split(r",|\+|\bplus\b|\bthen\b|\band\b", window, flags=re.I)[-1]


def _clause_before(text: str, start: int, floor: int) -> str:
    window = text[max(floor, start - 40) : start]
    cut = max(window.rfind(c) for c in ".;\n•|")
    return window[cut + 1 :] if cut >= 0 else window


def _not_pay(before: str, after: str) -> bool:
    """A bonus, budget or revenue amount: the word sits right after it, or
    before it with no pay word in between."""
    if _NOT_PAY_AFTER.match(after):
        return True
    hits = list(_NOT_PAY.finditer(before))
    if not hits:
        return False
    return not _PAY_WORDS.search(before[hits[-1].end() :])


def _guess_period(value: float | None, currency: str | None) -> str | None:
    if value is None:
        return None
    if currency in _SIZE_GUESS:
        if 5 <= value <= 150:
            return "hour"
        if 15_000 <= value <= 1_000_000:
            return "year"
    if currency == "INR" and 200_000 <= value <= 50_000_000:
        return "year"
    return None


def _candidates(text: str, default: str | None, field: bool) -> list[tuple[int, Pay]]:
    amounts = _amounts(text, default)
    found: list[tuple[int, Pay]] = []
    i = 0
    while i < len(amounts):
        a = amounts[i]
        b = amounts[i + 1] if i + 1 < len(amounts) else None
        if b is not None and not _RANGE_GAP.match(text[a.end : b.start]):
            b = None
        last = b or a
        nxt = i + (2 if b else 1)
        floor = amounts[i - 1].end if i else 0
        ceiling = amounts[nxt].start if nxt < len(amounts) else len(text)
        i = nxt
        # "45-55k", "8–10 LPA": the second amount's size applies to both.
        if b is not None and b.mult and not a.mult:
            scaled = a.value * _multiplier(b.mult)
            if scaled <= b.value * 1.5:
                a.value, a.mult = scaled, b.mult
        before = _clause_before(text, a.start, floor)
        after = text[last.end : min(ceiling, last.end + 30)]
        if _not_pay(before, after):
            continue
        unit = _PER_UNIT.match(after)
        if unit and unit.group(1).lower() not in _TIME_WORDS:
            continue
        # A currency written out ("USD") wins over a bare "$" read as local.
        sure = [x.currency for x in (a, last) if x.currency and not x.guessed]
        written = (sure or [a.currency or last.currency])[0]
        clash = a.clash or last.clash or len(set(sure)) > 1
        period = _period_in(after)
        if period is None and (a.mult == "lpa" or last.mult == "lpa"):
            period = "year"
        if period is None:
            # Only a label in the same clause ("Hourly rate:"); never a
            # period that belongs to another amount ("$12/hr plus …, OTE $70k").
            period = _label_period(_clause(before))
        # "Pay: 52,000" names neither, but says it's pay: the search's currency.
        if written is None and _lakhs(a.mult):
            written = "INR"  # lakhs are Indian rupees
        labeled = bool(_PAY_WORDS.search(before))
        if written is None and not (field and period) and not (labeled and default):
            # Free text: an amount with no currency counts only next to a pay
            # word ("40 per week" is hours). A pay field is pay already.
            continue
        currency = None if clash else (written or default)
        low, high = a.value, last.value
        if b is None:
            if _FROM.search(before):
                high = None
            elif _UP_TO.search(before):
                low = None
        if low is not None and high is not None and low > high:
            low, high = high, low
        if period is None:
            period = _guess_period(high if high is not None else low, currency)
        score = 2 * (period is not None) + (written is not None)
        score += 2 * bool(_PAY_WORDS.search(before))
        found.append(
            (score, Pay(low, high, currency, period, text[a.start : last.end]))
        )
    return found


def parse_pay(
    text: str | None, default_currency: str | None = None, *, field: bool = False
) -> Pay | None:
    """The pay a text lists, or None when it lists none clearly.
    ``default_currency`` is the search country's (used for a bare "$" and for
    amounts with no currency). ``field``: the text is a row's pay field, so
    an amount with a period counts even with no currency ("22 an hour")."""
    found = parse_pays(text, default_currency, field=field)
    if not found:
        return None
    # Several amounts ("$15/hr in training, then $25/hr"): the highest pay.
    timed = [p for p in found if p.yearly_top is not None]
    if timed:
        return max(timed, key=lambda p: p.yearly_top or 0)
    return found[0]


def parse_pays(
    text: str | None, default_currency: str | None = None, *, field: bool = False
) -> list[Pay]:
    """Every pay a text lists, most likely first."""
    if not text or not any(ch.isdigit() for ch in text):
        return []
    found = _candidates(text, default_currency, field)
    return [pay for _, pay in sorted(found, key=lambda f: -f[0])]


def pay_lines(text: str | None) -> str:
    """The labeled pay lines of a posting ("Salary: $55,000"), joined. Only
    these may drop a job: pay mentioned anywhere else in the text is too
    easily an overtime rate, a bonus or a discount."""
    if not text:
        return ""
    values = [re.split(r"\.\s", m.group(1))[0] for m in _PAY_LINE.finditer(text)]
    return " ; ".join(v.strip() for v in values if v.strip())


def all_under_minimum(
    pays: list[Pay], minimum: float | None, currency: str | None
) -> Pay | None:
    """The highest of several pays when every one with a period is clearly
    under the minimum, in the minimum's currency; None when any meets it,
    is in another currency, or none can be judged."""
    timed = [p for p in pays if p.yearly_top is not None]
    if not timed or not all(under_minimum(p, minimum, currency) for p in timed):
        return None
    return max(timed, key=lambda p: p.yearly_top or 0)


def under_minimum(
    pay: Pay | None,
    minimum: float | None,
    currency: str | None,
    period: str = "year",
) -> bool | None:
    """True when the top of the pay is clearly under the minimum, False when
    it meets it, None when it can't be told (no pay, no top, no period, or a
    different currency)."""
    if pay is None or not minimum or not currency or pay.currency != currency:
        return None
    top = pay.yearly_top
    if top is None or period not in PER_YEAR:
        return None
    return top < minimum * PER_YEAR[period]


def money(amount: float, currency: str | None) -> str:
    """ "$60,000", "€45,000", "INR 600,000" for reasons."""
    sign = {"USD": "$", "EUR": "€", "GBP": "£", "INR": "₹"}.get(currency or "")
    whole = (
        f"{amount:,.0f}" if amount >= 100 else f"{amount:,.2f}".rstrip("0").rstrip(".")
    )
    if sign:
        return f"{sign}{whole}"
    return f"{currency} {whole}" if currency else whole
