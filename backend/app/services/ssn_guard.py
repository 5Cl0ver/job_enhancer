"""A Social Security number is never kept, handed out, sent or logged (spec 092).

A site labelled a box "Identification Number"; the number typed into it was
learned as an ordinary saved answer, because every rule before this one
looked only at the QUESTION's words (``secret_answers``). This module looks
at the ANSWER too. It is a safety guard: always on, with no switch.

ONE rule, used by every write path, every read path, every call to the AI
and every log line. Job Catcher keeps the same rule, pattern for pattern, in
``extension/src/autofill/classify/ssn.js``; the two are held to the same
cases (``backend/tests/data/ssn_cases.json``), and so is the database's own
copy (``PG_SSN_SHAPE``, used by the CHECK constraints of alembic
n092a1b2c3d4).

A value is a Social Security number when:

1. it holds three digits, two digits, four digits with a separator between
   the groups (a dash, a dot, spaces, a typographic dash, a hard space;
   spaces around a separator allowed), not as part of a
   longer run of digits. An ITIN (9xx) has the same shape. A number with
   more groups hanging on it ("+31 612 34 5678", "1-123-45-6789") is a
   phone or a part number and is left alone;
2. it holds a masked one ("XXX-XX-1234", "***-**-1234");
3. it holds nine digits in a row right next to the words for one ("my SSN
   is 123456789"); or
4. it is exactly nine digits (spaces or marks between them allowed; never
   the 5-4 of a ZIP+4) AND the box's words look like an ID box ("National
   ID", "Identification Number", "Tax ID"...); or
5. the WHOLE answer is three digits, two, four with any marks between the
   groups ("123/45/6789", "123_45_6789", "123:45:6789"). Only a whole
   answer: inside longer text a slash or an underscore is a link's or a
   part number's ("jobs/123/45/6789"), which is left alone.

Digits of any script and full-width marks read as plain ones; characters
with no width are skipped. A scrub replaces the number alone: every other
character of the text stays exactly as it was.

Never: a phone number (3-3-4), a ZIP+4 (5-4), a date, pay, a year, or an
employee or requisition number in an ordinary question.

Pure (no I/O, no database): unit-tested in tests/test_ssn_guard_092.py.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from typing import Any

REMOVED = "[removed]"

# ── The shape (the same three strings in ssn.js) ──────────────────────────
# White space between the groups, and the "hard" separators: - . a middle
# dot, a soft hyphen, a typographic dash (U+2010 to U+2015, U+2212). Never
# "/" or "_": in running text those belong to links and part numbers (a
# whole answer written with them is caught by SSN_LOOSE below).
_WS = r"[ \t\r\n\u00a0]"
_SP = r"[ \t\u00a0]"
_HARD = r"[-.\u00b7\u00ad\u2010-\u2015\u2212]"
_HSEP = rf"{_WS}*{_HARD}{_WS}*"
_SSEP = rf"{_WS}+"
_ANY = rf"(?:{_HSEP}|{_SSEP})"
# With a real separator: only a digit, "+", or another group joined by the
# same kind of mark ("1-123-45-6789") says it is something else.
# With spaces alone: any other group of digits beside it does ("+31 612 34
# 5678", "ext 2 123 45 6789").
SSN_SHAPE = (
    r"(?<![0-9])(?<![0-9][-.])(?<![+])"
    rf"(?:[0-9]{{3}}{_HSEP}[0-9]{{2}}{_ANY}[0-9]{{4}}"
    rf"|[0-9]{{3}}{_SSEP}[0-9]{{2}}{_HSEP}[0-9]{{4}}"
    rf"|(?<![0-9]{_SP})(?<![+]{_SP})"
    rf"[0-9]{{3}}{_SSEP}[0-9]{{2}}{_SSEP}[0-9]{{4}}(?!{_SP}[0-9]))"
    r"(?![0-9])(?![-.][0-9])"
)
# The database reads the very same pattern (Postgres regular expressions
# know look-behind, and the same escapes).
PG_SSN_SHAPE = SSN_SHAPE
# Characters with no width, taken out before anything is matched.
ZERO_WIDTH = "\u200b\u200c\u200d\u2060\ufeff"
PG_ZERO_WIDTH = r"[\u200b-\u200d\u2060\ufeff]"

_SHAPE = re.compile(SSN_SHAPE)
# A masked one: "XXX-XX-1234", "***-**-1234", "XXX-XX-XXXX", "XXXXX1234".
_M = r"[xX*#\u2022\u25cf]"
SSN_MASKED = (
    rf"(?<![\w*#])(?:{_M}{{3}}{_HSEP}{_M}{{2}}{_HSEP}(?:[0-9]{{4}}|{_M}{{4}})"
    rf"|{_M}{{3}}{_SSEP}{_M}{{2}}{_SSEP}[0-9]{{4}}"
    r"|(?:[xX]{5}|\*{5}|#{5})[0-9]{4})(?![0-9\w*#])"
)
_MASKED = re.compile(SSN_MASKED)
# Any marks between the groups of a WHOLE answer.
_LSEP = r"[\s\-./_:,;~|*\u00b7\u00ad\u2010-\u2015\u2212]"
# Exactly nine digits, marks allowed between them ("123456789", "123 456
# 789", "123-456789"), under an ID box's words. Never 5-4: "97201-1234" is
# a ZIP+4.
SSN_NINE = rf"^[^0-9A-Za-z]{{0,3}}(?:[0-9]{_LSEP}{{0,3}}){{8}}[0-9][^0-9A-Za-z]{{0,3}}$"
SSN_ZIP4 = r"^[^0-9A-Za-z]{0,3}[0-9]{5}[-.][0-9]{4}[^0-9A-Za-z]{0,3}$"
_NINE = re.compile(SSN_NINE)
_ZIP4 = re.compile(SSN_ZIP4)
# The whole answer is 3-2-4 with any marks between ("123/45/6789").
SSN_LOOSE = (
    rf"^[^0-9A-Za-z]{{0,3}}[0-9]{{3}}{_LSEP}{{1,3}}[0-9]{{2}}{_LSEP}{{1,3}}[0-9]{{4}}"
    r"[^0-9A-Za-z]{0,3}$"
)
_LOOSE = re.compile(SSN_LOOSE)
# Longer than this, an answer is text that MENTIONS a number (an essay, a
# long fact): a scrub replaces the number inside it and keeps the rest.
LONG_TEXT = 40
# Nine digits in a row beside the words for one.
SSN_NAMED = (
    r"(?:(?<![a-z])s\.?s\.?n\b|\bss\s?#|\bsocial\s+security|\bsocial\s+(?:number|no\b|#)"
    r"|\bseguro\s+social|\bitin\b|\btax\s?payer\s+(?:id|identification|number)"
    r"|\btax\s+id\b)"
)
SSN_NINE_AFTER = rf"({SSN_NAMED}[^0-9\n]{{0,40}})[0-9]{{9}}(?![0-9])"
SSN_NINE_BEFORE = rf"(?<![0-9])[0-9]{{9}}(?=[^0-9\n]{{0,20}}{SSN_NAMED})"
_NINE_AFTER = re.compile(SSN_NINE_AFTER, re.I)
_NINE_BEFORE = re.compile(SSN_NINE_BEFORE, re.I)

# ── The words ─────────────────────────────────────────────────────────────
# A number that belongs to something else ("Employee ID", "Requisition ID",
# "Student ID number") is taken out first.
_BENIGN = (
    r"employee|employer|employment|requisition|req|job|posting|position|"
    r"vacancy|student|school|member(?:ship)?|order|reference|ref|"
    r"application|badge|staff|personnel|vendor|supplier|customer|"
    r"client|account|user|login|case|ticket|confirmation|tracking|"
    r"licen[cs]e|certificate|certification|registration|npi|dea|linked\s?in|"
    r"git\s?hub|skype|caller|device|transaction|invoice|project|product|"
    r"record|document|form|event|session|team|company|business|store|"
    r"location|office|site|payroll|clock|operator|agent|email|e-mail|"
    r"apple|google|microsoft|facebook|discord|slack|zoom|orcid|referral|"
    r"recruiter|agency|booking|reservation|interview|meeting"
)
_ID_WORD = r"(?:identification|identificaci[oó]n|identity|identifier|i\.d\.|id)"
_NUMBER_WORD = r"(?:numbers?\b|num\b|nbr\b|no\b|nr\b|#)"
_BENIGN_ID = re.compile(rf"\b(?:{_BENIGN})s?(?:['’]s)?[\s-]+{_ID_WORD}(?![a-z])", re.I)
# "Candidate ID" and "Applicant ID" are the site's own; "Candidate
# Identification Number" asks for a number of the person's.
_BENIGN_PERSON = re.compile(
    rf"\b(?:candidate|applicant)s?(?:['’]s)?[\s-]+{_ID_WORD}(?![a-z])"
    rf"(?!\s*{_NUMBER_WORD})",
    re.I,
)
# A sentence about a number the employer gave ("Enter your ID number if you
# previously worked here"): never the person's own ID.
_THEIRS = re.compile(
    r"\b(?:employee|employer|worked|work(?:ing)?\s+(?:here|for|with)|previous(?:ly)?|"
    r"former(?:ly)?|rehire|alumni|student|applied|badge|requisition|referr\w+)\b",
    re.I,
)
# Asked for by name, in a label or a sentence ("What is your ID number?").
_ID_NUMBER = re.compile(
    rf"\b{_ID_WORD}\s*{_NUMBER_WORD}|\bn[uú]mero\s+de\s+identificaci[oó]n|"
    rf"\bpassport\s*{_NUMBER_WORD}|\bpersonal\s+{_NUMBER_WORD}",
    re.I,
)
# Only as a short label ("Government ID", "National ID", "Taxpayer").
_ID_LABEL = re.compile(
    rf"\bgovernment(?:[\s-]+issued)?(?:[\s-]+photo)?[\s-]+(?:{_ID_WORD}(?![a-z])|{_NUMBER_WORD})|"
    # "National identity" by itself is about the person ("Citizenship /
    # national identity"): it needs a number word.
    rf"\bnational[\s-]+(?:identity\s*{_NUMBER_WORD}|(?!identity){_ID_WORD}(?![a-z]))|"
    rf"\b(?:federal|fed|govt|gov|state|legal|citizen|personal)\.?[\s-]+{_ID_WORD}(?![a-z])|"
    rf"\btax\s?payer\b|\b(?:tin|sin)\s*{_NUMBER_WORD}|"
    r"\bc[eé]dula\b|\bcpf\b|\bnif\b|\baadhaa?r\b",
    re.I,
)
# "TIN" and "SIN" in capitals in a short label, or as the whole label; a
# label that is only "Social", "ID" or "Identification".
_CAPS = re.compile(r"\b(?:TIN|SIN|ITIN|NINO)\b")
_WHOLE = re.compile(
    rf"^\W*(?:(?:please\s+)?(?:enter|provide|type)\s+)?(?:your\s+)?"
    rf"(?:tin|sin|social|{_ID_WORD})\W*$",
    re.I,
)
_ASKING = re.compile(
    r"^\W*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|"
    r"how long|describe|what|which|experience)\b",
    re.I,
)
_LABEL_WORDS = 7
# "Social" standing for the number: never "social media", "social work".
_SOCIAL = r"social(?:\s+security)?(?:\s+(?:number|no\b|#))?(?!\s+[a-z])"
# Strong: an SSN or a tax number by name, wherever the words stand.
_STRONG_ID = re.compile(
    r"(?<![a-z])s\.?s\.?n(?![a-z])|\bss\s?(?:#|number\b|no\b|num\b)|"
    r"\bsoc(?:ial)?\.?\s+sec(?:urity)?\b|\bsocial\s+insurance\b|"
    r"\bsocial\s+(?:number|no\b|#)|\bseguro\s+social\b|"
    rf"\blast\s+(?:4|four)(?:\s+digits)?(?:\s+of)?(?:\s+(?:your|the|my))?\s+(?:{_SOCIAL}|ssn\b|ss\s?#)|"
    r"\b(?:social\s+security|ssn|ss\s?#)[^.?!]{0,40}\blast\s+(?:4|four)\b|"
    r"\bitin\b|\btax\s?payer\s+(?:id|identification|number|no\b)|"
    r"\btax[\s-]+(?:id\b|identification|number\b|no\b|#|file\s+number)|"
    r"\bnational[\s-]+(?:id|identification|identity|insurance)\s+"
    r"(?:number|no\b|#|card)|\bnino\b|\bni\s+number\b",
    re.I,
)
# A yes/no question ("Do you have a government-issued ID?") asks about the
# person, never for the number itself.
_YES_NO = re.compile(
    r"^\W*(do|does|did|have|has|are|is|can|could|will|would|should|may)\b", re.I
)
_CAMEL = re.compile(r"(?<=[a-z])(?=[A-Z])")
_ZW = re.compile(f"[{ZERO_WIDTH}]")


def _plain(text: Any) -> str:
    return str(text if text is not None else "")


_FOLD: dict[int, str | None] = {}


def _fold_table() -> dict[int, str | None]:
    """One character for one: a digit of any script reads as 0-9, a
    full-width or typographic mark as its plain one. Characters with no
    width go. Built once, on the first text that is not plain ASCII."""
    if not _FOLD:
        table: dict[int, str | None] = {}
        for cp in range(0x80, 0x20000):
            ch = chr(cp)
            if unicodedata.category(ch) == "Nd":
                table[cp] = str(unicodedata.digit(ch))
                continue
            n = unicodedata.normalize("NFKC", ch)
            if len(n) == 1 and n != ch and n.isascii():
                table[cp] = n
        table.update(dict.fromkeys(map(ord, ZERO_WIDTH)))
        _FOLD.update(table)
    return _FOLD


def _norm(text: str) -> str:
    """The text as the rule reads it: zero-width characters out; digits of
    any script, full-width digits and marks read as plain ones. One
    character for one otherwise, so a place in it is a place in ``text``."""
    if text.isascii():
        return text
    return text.translate(_fold_table())


def _label(text: Any) -> str:
    """A box's words, ready to read: "nationalId" and "national_id" say
    "national Id" / "national id"; a stored key loses its "@"."""
    t = _plain(text).strip().lstrip("@")
    return _CAMEL.sub(" ", t).replace("_", " ")


_MAYBE = re.compile(r"[\dxX*#\u2022\u25cf\uff38\uff58\uff0a\uff03]")


def _spans(folded: str) -> list[tuple[int, int]]:
    """Where the numbers are, in the folded text (merged, in order)."""
    found = [m.span() for m in _SHAPE.finditer(folded)]
    found += [m.span() for m in _MASKED.finditer(folded)]
    found += [(m.end(1), m.end()) for m in _NINE_AFTER.finditer(folded)]
    found += [m.span() for m in _NINE_BEFORE.finditer(folded)]
    out: list[tuple[int, int]] = []
    for s, e in sorted(found):
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(e, out[-1][1]))
        else:
            out.append((s, e))
    return out


def is_long_text(value: Any) -> bool:
    """Text long enough to be prose that mentions a number, not a number."""
    return isinstance(value, str) and len(value.strip()) > LONG_TEXT


def has_ssn_shape(text: Any) -> bool:
    """Does this text hold ###-##-#### (a dash, a dot, spaces), a masked
    one, or nine digits beside the words for one?"""
    t = _plain(text)
    if not t or not _MAYBE.search(t):
        return False
    t = _norm(t)
    return bool(
        _SHAPE.search(t)
        or _MASKED.search(t)
        or _NINE_AFTER.search(t)
        or _NINE_BEFORE.search(t)
    )


def _without_benign(words: str) -> str:
    return _BENIGN_ID.sub(" ", _BENIGN_PERSON.sub(" ", words))


def _short(text: str) -> bool:
    return not _ASKING.search(text) and len(text.split()) <= _LABEL_WORDS


def strong_id_words(text: Any) -> bool:
    """An SSN or a tax number named outright ("Last 4 of your social")."""
    return bool(_STRONG_ID.search(_label(text)))


def id_number_words(text: Any) -> bool:
    """Words that ask for an ID number itself ("Identification Number", "ID
    No.", "Government ID", "Taxpayer"): the box is private whatever is typed.
    Never "Employee ID number", never a yes/no question about having an ID,
    never a sentence about a number the employer gave."""
    t = _label(text)
    if not t or _YES_NO.search(t):
        return False
    short = _short(t)
    if not short and _THEIRS.search(t):
        return False
    rest = _without_benign(t)
    if _ID_NUMBER.search(rest):
        return True
    return short and bool(_ID_LABEL.search(rest) or _CAPS.search(rest))


def id_box_words(*words: Any) -> bool:
    """Do a box's words (its label, its question, its stored key) look like
    an ID box, for the nine-digit rule? "Employee ID" is not one; neither is
    a name like "id_zip"."""
    for w in words:
        t = _label(w)
        if not t:
            continue
        if strong_id_words(t) or id_number_words(t):
            return True
        if _WHOLE.match(_without_benign(t)):
            return True
    return False


def _strings(value: Any, depth: int = 0) -> Iterable[str]:
    """Every string in a stored value (a JSON value: text, a list, a dict)."""
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, str):
        yield value
    elif isinstance(value, int | float):
        yield str(value)
    elif isinstance(value, dict) and depth < 6:
        for k, v in value.items():
            yield str(k)
            yield from _strings(v, depth + 1)
    elif isinstance(value, list | tuple | set | frozenset) and depth < 6:
        for v in value:
            yield from _strings(v, depth + 1)
    else:
        yield str(value)


def _as_stored(value: Any) -> str:
    """The text the database's CHECK reads for a JSON column holding a list
    or a dict (``jsonb #>> '{}'``), so this rule is never looser than it."""
    try:
        return json.dumps(value, default=str, ensure_ascii=False)
    except (TypeError, ValueError):
        return str(value)


def is_ssn_value(value: Any, *words: Any) -> bool:
    """Is this answer a Social Security number? ``words``: what the box said
    (its label, its question, its stored key), for the nine-digit rule."""
    if value is None or value == "" or isinstance(value, bool):
        return False
    texts = list(_strings(value))
    if any(has_ssn_shape(t) for t in texts):
        return True
    if not isinstance(value, str | int | float) and has_ssn_shape(_as_stored(value)):
        return True
    whole = [_norm(t).strip() for t in texts]
    # What a scrub leaves behind is never an answer either.
    if any(t == REMOVED or _LOOSE.match(t) for t in whole):
        return True
    if any(_NINE.match(t) and not _ZIP4.match(t) for t in whole):
        return id_box_words(*words)
    return False


def scrub_ssn(text: Any, mark: str = REMOVED) -> str:
    """``text`` with every SSN-shaped run replaced by ``mark`` (what goes to
    the AI, into a log line, into a bug report). The same text when there is
    none."""
    t = _plain(text)
    if not t or not _MAYBE.search(t):
        return t
    folded = _norm(t)
    spans = _spans(folded)
    if not spans:
        return t
    if len(folded) != len(t):
        # Zero-width characters were skipped: back to places in ``t``.
        at = [i for i, c in enumerate(t) if c not in ZERO_WIDTH]
        spans = [(at[s], at[e - 1] + 1) for s, e in spans]
    out: list[str] = []
    last = 0
    for s, e in spans:
        out += (t[last:s], mark)
        last = e
    out.append(t[last:])
    return "".join(out)


def scrub_deep(value: Any, mark: str = REMOVED, depth: int = 0) -> Any:
    """A JSON value with every string scrubbed (lists and dicts walked)."""
    if isinstance(value, str):
        return scrub_ssn(value, mark)
    if isinstance(value, dict) and depth < 12:
        return {
            (scrub_ssn(k, mark) if isinstance(k, str) else k): scrub_deep(
                v, mark, depth + 1
            )
            for k, v in value.items()
        }
    if isinstance(value, list) and depth < 12:
        return [scrub_deep(v, mark, depth + 1) for v in value]
    if isinstance(value, tuple) and depth < 12:
        return tuple(scrub_deep(v, mark, depth + 1) for v in value)
    return value


# What jsonb refuses though json holds it: the escape for a NUL, the escape
# for half of a surrogate pair (an emoji cut in two by a length limit), a
# number too large for numeric. ANY surrogate escape counts (a whole pair
# is harmless to read raw; half of one would stop a cast).
PG_NOT_JSONB = r"(\\u(0000|[dD][89a-fA-F][0-9a-fA-F]{2})|[0-9][eE][+-]?[0-9]{4,})"
# Full-width digits read as plain ones by the database too (written as a
# Unicode escape string, so the SQL itself stays plain ASCII).
_PG_WIDE = "U&'" + "".join(rf"\FF1{d}" for d in range(10)) + "'"


def pg_json(column: str, *, whole: bool) -> str:
    """The SQL that reads a JSON column as text (Postgres), through jsonb,
    which undoes its ``\\uXXXX`` escapes (a hard space before the number
    would otherwise hide it behind the escape's own digits). ``whole``: the
    whole JSON text (to replace in); else a text value by itself.

    jsonb cannot hold everything json can (``PG_NOT_JSONB``); such a value
    is read as its plain JSON text instead, with the escape for a hard
    space read as a space (CASE fixes the order), so no row can ever make
    the scrub or a CHECK fail."""
    raw = f"CAST({column} AS text)"
    through = (
        f"CAST(CAST({column} AS jsonb) AS text)"
        if whole
        else f"(CAST({column} AS jsonb) #>> '{{}}')"
    )
    plain = rf"regexp_replace({raw}, '\\u00[aA]0', ' ', 'g')"
    return f"(CASE WHEN {raw} ~ '{PG_NOT_JSONB}' THEN {plain} ELSE {through} END)"


def pg_text(column: str, *, is_json: bool, whole: bool = False) -> str:
    """The SQL that reads a column as the text to check (Postgres), with
    zero-width characters taken out and full-width digits read as plain."""
    src = pg_json(column, whole=whole) if is_json else column
    src = f"regexp_replace({src}, '{PG_ZERO_WIDTH}', '', 'g')"
    return f"translate({src}, {_PG_WIDE}, '0123456789')"
