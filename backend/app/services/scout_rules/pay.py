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
_MULT = re.compile(r"^\s?(k|lpa|lakhs?|lacs?|l|crores?|cr)(?![a-z])", re.IGNORECASE)
_SUFFIX = re.compile(rf"^\s?(?:{_CUR})(?![a-z])", re.IGNORECASE)
_RANGE_GAP = re.compile(
    rf"^\s*(?:{_CUR})?\s*(?:-|–|—|~|to|bis|à|a|au|hasta|and|und|et|y)\s*(?:{_CUR})?\s*$",
    re.IGNORECASE,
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
)
_NOT_PAY = re.compile(rf"\b(?:{_NOT_PAY_WORDS})\b", re.IGNORECASE)
# The same words right after an amount ("$5,000 sign-on bonus"), at most one
# word between; "plus bonus" or "and equity" is about the pay before it.
_NOT_PAY_AFTER = re.compile(
    rf"^\s*(?!(?:plus|and|with|und|et|y|or|oder|ou)\b)(?:[\w-]+\s+)?(?:{_NOT_PAY_WORDS})\b",
    re.IGNORECASE,
)
_PAY_WORDS = re.compile(
    r"\b(?:salary|pay|paid|compensation|wages?|rate|earn\w*|ote|ctc|gehalt"
    r"|vergütung|verguetung|lohn|stundenlohn|salaire|rémunération|remuneration"
    r"|salario|sueldo|retribución|base)\b",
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
        prefix = _PREFIX.search(text[max(0, start - 8) : start])
        if prefix:
            currency = _currency(prefix.group().strip(), default)
            start -= len(prefix.group())
        mult = _MULT.match(text[end : end + 8])
        if mult:
            end += len(mult.group())
        suffix = _SUFFIX.match(text[end : end + 10])
        if suffix:
            currency = currency or _currency(suffix.group().strip(), default)
            end += len(suffix.group())
        if currency is None and mult is None and _NOT_AMOUNT.match(text[end:]):
            continue
        token = mult.group(1).lower() if mult else None
        out.append(_Amount(value * _multiplier(token), start, end, currency, token))
    return out


def _period_in(window: str, last: bool = False) -> str | None:
    found = [
        (m.start(), p) for p, rx in _PERIOD_RES.items() if (m := rx.search(window))
    ]
    if not found:
        return None
    return (max if last else min)(found)[1]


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
        written = a.currency or last.currency
        period = _period_in(after)
        if period is None and (a.mult == "lpa" or last.mult == "lpa"):
            period = "year"
        if period is None:
            period = _period_in(before, last=True)
        # "Pay: 52,000" names neither, but says it's pay: the search's currency.
        if written is None and _lakhs(a.mult):
            written = "INR"  # lakhs are Indian rupees
        labeled = bool(_PAY_WORDS.search(before))
        if written is None and not (field and period) and not (labeled and default):
            # Free text: an amount with no currency counts only next to a pay
            # word ("40 per week" is hours). A pay field is pay already.
            continue
        currency = written or default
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
    if not text or not any(ch.isdigit() for ch in text):
        return None
    found = _candidates(text, default_currency, field)
    if not found:
        return None
    best = max(score for score, _ in found)
    return next(pay for score, pay in found if score == best)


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
