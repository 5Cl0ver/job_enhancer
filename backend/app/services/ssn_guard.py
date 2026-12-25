"""A Social Security number is never kept, handed out, sent or logged
(spec 092, hardened by spec 093).

A site labelled a box "Identification Number"; the number typed into it was
learned as an ordinary saved answer, because every rule before this one
looked only at the QUESTION's words (``secret_answers``). This module looks
at the ANSWER too. It is a safety guard: always on, with no switch.

ONE rule, used by every write path, every read path, every call to the AI
and every log line. Job Catcher keeps the same rule, pattern for pattern, in
``extension/src/autofill/classify/ssn.js``; the two are held to the same
cases (``backend/tests/data/ssn_cases.json``), and so is the database's own
copy (the SQL functions of alembic o093a1b2c3d4, written by ``pg_functions``
below).

BY NUMBER (whatever the box is called). An answer is one when:

1. it holds three digits, two digits, four digits with a separator between
   the groups (a dash of any kind, a dot, a bullet, spaces; brackets around
   a group allowed), not as part of a longer run of digits. An ITIN (9xx)
   has the same shape. A number with more groups hanging on it by a dash
   ("1-123-45-6789") or after a "+" ("+31 612 34 5678") is a phone or a
   part number and is left alone inside text;
2. it holds a masked one ("XXX-XX-1234", "123-45-XXXX", "XXXXX1234", five
   dots then four digits);
3. it holds the words for one ("SSN", "social", "tax id"...) with nine
   digits near them, whatever marks sit between the digits, or with a
   masked number or "last 4: 1234" near them;
4. the WHOLE answer is exactly nine digits (marks between them allowed;
   never the 5-4 of a ZIP+4) UNLESS the box clearly asks for something
   else: a phone, a ZIP or postal code, pay, or an employee, requisition or
   order style number. A blank or unknown label means refused (093: the
   rule used to be the other way round, and a box called "Number" got
   through);
5. the WHOLE answer is three digits, two, four with any marks between
   ("123/45/6789"), a mask and four digits, or digits written as words.

BY NAME. ``id_box_words`` / ``strong_id_words`` / ``id_number_words`` say
when a box's words name a Social Security number or an ID number, in
English, Spanish, French, Portuguese and German, with the usual
abbreviations and typos. Under such words nothing with four or more digits
is ever an answer.

Before anything is matched the text is FOLDED: characters that cannot be
seen go, every kind of dash reads as "-", every digit script reads as 0-9,
full-width letters and marks read as plain ones. A scrub replaces the number
alone: every other character of the text stays exactly as it was.

Never: a phone number (3-3-4), a ZIP+4 (5-4), a date, pay, a year, or an
employee or requisition number in an ordinary question.

Pure (no I/O, no database): unit-tested in tests/test_ssn_guard_092.py and
tests/test_ssn_guard_093.py.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from typing import Any

REMOVED = "[removed]"
_F = re.ASCII
# Words: letters with an accent match in either case (as they do in ssn.js).
_FI = re.IGNORECASE

# ══ 092: what the first database rule reads (alembic n092a1b2c3d4) ════════
# Kept exactly as it was written, so that migration never changes meaning.
_WS92 = r"[ \t\r\n\u00a0]"
_SP92 = r"[ \t\u00a0]"
_HARD92 = r"[-.\u00b7\u00ad\u2010-\u2015\u2212]"
_HSEP92 = rf"{_WS92}*{_HARD92}{_WS92}*"
_SSEP92 = rf"{_WS92}+"
PG_SSN_SHAPE = (
    r"(?<![0-9])(?<![0-9][-.])(?<![+])"
    rf"(?:[0-9]{{3}}{_HSEP92}[0-9]{{2}}(?:{_HSEP92}|{_SSEP92})[0-9]{{4}}"
    rf"|[0-9]{{3}}{_SSEP92}[0-9]{{2}}{_HSEP92}[0-9]{{4}}"
    rf"|(?<![0-9]{_SP92})(?<![+]{_SP92})"
    rf"[0-9]{{3}}{_SSEP92}[0-9]{{2}}{_SSEP92}[0-9]{{4}}(?!{_SP92}[0-9]))"
    r"(?![0-9])(?![-.][0-9])"
)
ZERO_WIDTH = "\u200b\u200c\u200d\u2060\ufeff"
PG_ZERO_WIDTH = r"[\u200b-\u200d\u2060\ufeff]"

# ══ The fold ══════════════════════════════════════════════════════════════
# Characters that cannot be seen (formats, controls, combining marks,
# variation selectors): taken out before anything is matched. The same list
# in ssn.js and in the database's fold.
INVISIBLE: tuple[tuple[int, int], ...] = (
    (0x00, 0x08),
    (0x0E, 0x1B),
    (0x7F, 0x84),
    (0x86, 0x9F),
    (0xAD, 0xAD),
    (0x0300, 0x036F),
    (0x0483, 0x0489),
    (0x061C, 0x061C),
    (0x115F, 0x1160),
    (0x17B4, 0x17B5),
    (0x180B, 0x180F),
    (0x200B, 0x200F),
    (0x202A, 0x202E),
    (0x2060, 0x206F),
    (0x20D0, 0x20FF),
    (0x3164, 0x3164),
    (0xFE00, 0xFE0F),
    (0xFE20, 0xFE2F),
    (0xFEFF, 0xFEFF),
    (0xFFA0, 0xFFA0),
    (0xFFF9, 0xFFFB),
    (0x1BCA0, 0x1BCA3),
    (0x1D173, 0x1D17A),
    (0xE0000, 0xE0FFF),
)
SOFT_HYPHEN = "\u00ad"
# One character read as another (the same table in ssn.js).
FOLD_TO: dict[str, str] = {
    # every kind of dash, and the marks drawn like one
    "-": (
        "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u2e3a\u2e3b\u2e17\u2e1a\u2e40"
        "\u3030\u30a0\u30fc\ufe31\ufe32\ufe58\ufe63\uff0d\u058a\u05be\u1400"
        "\u1806\u2043\u2500\u2501\u02d7\u2796\u207b\u208b\u00af"
    ),
    ".": "\u2024\uff0e\ufe52\u3002\uff61",
    # dots and bullets: a separator, and what sites draw over a hidden digit
    "\u2022": (
        "\u00b7\u2219\u22c5\u30fb\uff65\u25cf\u25cb\u25e6\u25a1\u25a0\u25aa\u25ab"
        "\u2591\u2592\u2593\u2588\u2027\u2b24\u26ab\u25c9\u25c6\u25c7\u2981\u2023"
        "\u0387\u2e31\u2b1b\u2b1c"
    ),
    "*": "\u2217\u2731\u204e\uff0a\u2732\u2733\u066d\u2055\u229b",
    "x": "\u0445\u03c7\u00d7\u2715\u2716\u2573\uff58",
    "X": "\u0425\u03a7\uff38",
    "#": "\uff03\ufe5f",
    " ": (
        "\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009"
        "\u200a\u202f\u205f\u3000\u2800\x0b\x0c\x1c\x1d\x1e\x1f\x85"
    ),
    "~": "\u2053\u223c\u301c",
    "|": "\u2016\u2223",
    ",": "\u3001\u060c",
    "\n": "\u2028\u2029",
    "/": "\u2044\u2215\uff0f",
    "_": "\uff3f",
    "(": "\uff08\u2768\u276a\ufe59",
    ")": "\uff09\u2769\u276b\ufe5a",
}
# Where each script's digits start (zero to nine follow in order): every
# decimal digit Unicode 14 knows. ssn.js holds the same list; the shared
# cases file checks both.
DIGIT_ZEROS: tuple[int, ...] = (
    0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6,
    0x0C66, 0x0CE6, 0x0D66, 0x0DE6, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x1090,
    0x17E0, 0x1810, 0x1946, 0x19D0, 0x1A80, 0x1A90, 0x1B50, 0x1BB0, 0x1C40,
    0x1C50, 0xA620, 0xA8D0, 0xA900, 0xA9D0, 0xA9F0, 0xAA50, 0xABF0, 0xFF10,
    0x104A0, 0x10D30, 0x11066, 0x110F0, 0x11136, 0x111D0, 0x112F0, 0x11450,
    0x114D0, 0x11650, 0x116C0, 0x11730, 0x118E0, 0x11950, 0x11C50, 0x11D50,
    0x11DA0, 0x16A60, 0x16AC0, 0x16B50, 0x1D7CE, 0x1D7D8, 0x1D7E2, 0x1D7EC,
    0x1D7F6, 0x1E140, 0x1E2F0, 0x1E950, 0x1FBF0,
)  # fmt: skip
# Digits drawn inside a mark (one to nine in order; the zero by itself).
DIGIT_ONES: tuple[int, ...] = (0x2474, 0x2488, 0x2776, 0x2780, 0x278A, 0x24F5)
DIGIT_OTHER: dict[int, str] = {0x24FF: "0", 0x24EA: "0", 0x3007: "0"}

_FOLD: dict[int, str | None] = {}


def _fold_table() -> dict[int, str | None]:
    """One character for one (or for none). Built once."""
    if not _FOLD:
        table: dict[int, str | None] = {}
        for cp in range(0x80, 0x30000):
            ch = chr(cp)
            n = unicodedata.normalize("NFKC", ch)
            if len(n) == 1 and n != ch and n.isascii():
                table[cp] = n
        for zero in DIGIT_ZEROS:
            for d in range(10):
                table[zero + d] = str(d)
        for one in DIGIT_ONES:
            for d in range(9):
                table[one + d] = str(d + 1)
        table.update(DIGIT_OTHER)
        for to, chars in FOLD_TO.items():
            for ch in chars:
                table[ord(ch)] = to
        for lo, hi in INVISIBLE:
            for cp in range(lo, hi + 1):
                table[cp] = None
        _FOLD.update(table)
    return _FOLD


_PLAIN_TEXT = re.compile(r"[\t\n\r\x20-\x7e]*\Z")

# ── The shape (the same strings in ssn.js; the database reads SSN_SHAPE
# and SSN_MASKED as they are) ──────────────────────────────────────────────
# After the fold: white space is " \t\r\n", a dash is "-", a bullet "•".
_WS = r"[ \t\r\n]"
_SP = r"[ \t]"
_HARD = r"[-.\u2022]"
_HSEP = rf"{_WS}*{_HARD}{_WS}*"
_SSEP = rf"{_WS}+"
_ANY = rf"(?:{_HSEP}|{_SSEP})"
_G3 = r"[(\[]?[0-9]{3}[)\]]?"
_G2 = r"[(\[]?[0-9]{2}[)\]]?"
_G4 = r"[(\[]?[0-9]{4}[)\]]?"
# With a real separator: only a digit, "+", or another group joined by the
# same kind of mark ("1-123-45-6789") says it is something else.
# With spaces alone: only a "+" and a country code before it does ("+31 612
# 34 5678"). Any other number beside it changes nothing (093).
SSN_SHAPE = (
    r"(?<![0-9])(?<![0-9][-.])(?<![+])"
    rf"(?:{_G3}{_HSEP}{_G2}{_ANY}{_G4}"
    rf"|{_G3}{_SSEP}{_G2}{_HSEP}{_G4}"
    rf"|[(\[][0-9]{{3}}[)\]]{_G2}{_ANY}{_G4}"
    rf"|(?<![+]{_SP})(?<![+][0-9]{_SP})(?<![+][0-9]{{2}}{_SP})(?<![+][0-9]{{3}}{_SP})"
    rf"{_G3}{_SSEP}{_G2}{_SSEP}{_G4})"
    r"(?![0-9])(?![-.][0-9])"
)
# The same three groups with no way out: what a short answer is held to when
# its box is not clearly a phone or an order number ("123-45-6789-1").
SSN_SHAPE_BARE = rf"(?<![0-9]){_G3}{_HSEP}{_G2}{_HSEP}{_G4}(?![0-9])"
# A masked one. M: what hides a digit; P: a digit or a mask.
_M = r"[xX*#\u2022_?nN]"
_MB = r"[xX*#\u2022]"
_P = r"[0-9xX*#\u2022_?nN]"
_S1 = rf"(?:{_SP}*[-./_\u2022]{_SP}*|{_SP}+)"
_EDGE_A = r"(?<![0-9A-Za-z_*#\u2022])"
_EDGE_Z = r"(?![0-9A-Za-z_*#\u2022])"
# Three groups, one of them all masks ("XXX-XX-1234", "123-45-XXXX",
# "1XX-XX-6789"). The database reads this one as it is.
SSN_MASKED = (
    rf"{_EDGE_A}(?:{_M}{{3}}{_S1}{_P}{{2}}{_S1}{_P}{{4}}"
    rf"|{_P}{{3}}{_S1}{_M}{{2}}{_S1}{_P}{{4}}"
    rf"|{_P}{{3}}{_S1}{_P}{{2}}{_S1}{_M}{{4}}"
    rf"|{_M}{{3}}{_S1}{_M}{{2}}[0-9]{{4}}){_EDGE_Z}"
)
# Nine places with no separator, some of them masked ("XXXXX1234",
# "****56789"). Words for a card or an account right before keep it.
SSN_MASK_RUN = (
    rf"{_EDGE_A}(?:{_MB}{{3}}[0-9xX*#\u2022]{{2}}[0-9]{{4}}"
    rf"|[0-9]{{3}}{_MB}{{2}}[0-9]{{4}}"
    rf"|[0-9]{{5}}{_MB}{{4}}){_EDGE_Z}"
)
# Masks, then the last four ("•••••6789", "*****-6789", "XXX 6789"). Three
# stars or any "#" before a space are how a heading or bold text is written
# ("### 2026 goals"), so those need four marks and no space.
SSN_MASK_TAIL = (
    rf"{_EDGE_A}(?:[xX\u2022]{{3,}}[-. _/]?|\*{{4,}}[-. _/]?|#{{4,}}[-._/]?)"
    rf"[0-9]{{4}}{_EDGE_Z}(?![-./][0-9])"
)
# The whole answer is a mask and four digits ("***6789", "???-??-6789").
SSN_MASK_WHOLE = (
    rf"^[^0-9A-Za-z]{{0,3}}{_M}{{3,}}[^0-9A-Za-z]{{0,3}}[0-9]{{4}}[^0-9A-Za-z]{{0,3}}$"
)
# Any marks between the groups of a WHOLE answer.
_LSEP = r"[ \t\r\n\-./_:,;~|*+=()\[\]\u2022\\'\"&@%^!?#<>{}`$]"
# Exactly nine digits, marks allowed between them ("123456789", "123 456
# 789", "123-456789"). Never 5-4: "97201-1234" is a ZIP+4.
SSN_NINE = rf"^[^0-9A-Za-z]{{0,3}}(?:[0-9]{_LSEP}{{0,3}}){{8}}[0-9][^0-9A-Za-z]{{0,3}}$"
SSN_ZIP4 = r"^[^0-9A-Za-z]{0,3}[0-9]{5}[-. ][0-9]{4}[^0-9A-Za-z]{0,3}$"
# The whole answer is 3-2-4 with any marks between ("123/45/6789").
SSN_LOOSE = (
    rf"^[^0-9A-Za-z]{{0,3}}[0-9]{{3}}{_LSEP}{{1,3}}[0-9]{{2}}{_LSEP}{{1,3}}[0-9]{{4}}"
    r"[^0-9A-Za-z]{0,3}$"
)
# Nine digits standing by themselves in text (for what goes OUT: the AI, a
# log, a report, a saved page). Never inside a link, an id or a longer run.
SSN_BARE_NINE = r"(?<![0-9A-Za-z/=#_.%&?:-])[0-9]{9}(?![0-9A-Za-z_]|[-./,][0-9])"
# Exactly nine digits in a row with only marks around them, never a letter
# (a short answer only): "ID:123456789", "123456789.00". "A123456789" is an
# ID of some other kind, and "wren.123456789" is a handle.
SSN_GLUED_NINE = r"(?<![0-9A-Za-z._-])[0-9]{9}(?![0-9A-Za-z])"
# A link or an e-mail address: its own digits are never read as a number.
SSN_LINKISH = r"[/@]|www\.|\.[A-Za-z]{2,}(?![A-Za-z])"
# Longer than this, an answer is text that MENTIONS a number (an essay, a
# long fact): a scrub replaces the number inside it and keeps the rest.
LONG_TEXT = 40

# ── The words for one, inside text ────────────────────────────────────────
# "_", "-" and "." between the parts read as spaces ("social_security",
# "S.S.N."); a digit may follow at once ("ssn123456789").
_J = r"[ \t._/-]*"
SSN_NAMED = (
    rf"(?:(?<![a-z])s{_J}s{_J}ns?(?![a-z])"
    rf"|(?<![a-z])s{_J}s{_J}(?:#|numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z]))"
    rf"|(?<![a-z])soc(?:ial)?{_J}sec(?:urity|(?![a-z]))"
    rf"|(?<![a-z])s[ocial]{{3,6}}{_J}sec(?=[a-z]*u)[a-z]{{2,6}}ty(?![a-z])"
    rf"|(?<![a-z])s[ocial]{{3,6}}{_J}se[curity]{{4,8}}(?![a-z])"
    rf"|(?<![a-z])social{_J}(?:numbers?(?![a-z])|no(?![a-z])|#|id(?![a-z])|insurance)"
    rf"|(?<![a-z])social(?={_SP}*(?:is(?![a-z])|[:=#]|[0-9]))"
    rf"|(?<![a-z])soc{_J}(?:#|no(?![a-z])|num(?![a-z]))"
    r"|seguro[ _-]+social|seguridad[ _-]+social|seguran[c\u00e7]a[ _-]+social"
    r"|s[e\u00e9]curit[e\u00e9][ _-]+sociale|assurance[ _-]+sociale"
    r"|sozialversicherung|(?<![a-z])sv[ -]?nummer"
    rf"|(?<![a-z])itin(?![a-z])|(?<![a-z])tin(?=(?:{_SP}*(?:numbers?|no|#|is))?{_SP}*[:=#]?{_SP}*[0-9])"
    rf"|(?<![a-z])tax{_J}payer{_J}(?:id|identification|numbers?)"
    rf"|(?<![a-z])tax{_J}(?:id(?![a-z])|identification|numbers?(?![a-z])|no(?![a-z]))"
    rf"|(?<![a-z])(?:national|government|gov|govt){_J}(?:id(?![a-z])|identification|insurance)"
    rf"|(?<![a-z])identification{_J}(?:numbers?|no)(?![a-z])"
    rf"|(?<![a-z])id{_J}(?:numbers?|no)(?![a-z])(?={_SP}*[:=#]?{_SP}*[0-9]))"
)
_NAMED = re.compile(SSN_NAMED, _FI)
# How far from its words a number may stand (a line break allowed).
NAMED_REACH = 80
NAMED_BACK = 20
# A run of digits with marks between them ("1-123-45-6789", "123 456 789").
_CLUSTER = re.compile(r"(?<![0-9])[0-9](?:[^0-9A-Za-z\n]{0,3}[0-9])*", _F)
_GROUP = re.compile(r"[0-9]+", _F)
# Beside the words: masks then four digits; "ending in 6789"; "last 4: 6789".
_NAMED_TAIL = re.compile(
    rf"{_M}{{2,}}[^0-9A-Za-z\n]{{0,3}}([0-9]{{4}})(?![0-9])"
    r"|(?:ending|ends)[ \t]+(?:in|with)[ \t:]*([0-9]{4})(?![0-9])"
    r"|(?:last|final)[ \t]+(?:4|four)(?:[ \t]+digits?)?(?:[ \t]+of[^0-9\n]{0,30}?)?"
    r"[ \t:=#-]*(?:is[ \t]+|are[ \t]+)?([0-9]{4})(?![0-9])",
    _FI,
)
# Right before a number: it is that, never a Social Security number.
_KEEPS = re.compile(
    r"(?:phone|(?<![a-z])tel(?![a-z])|t[e\u00e9]l[e\u00e9]|mobile|m[o\u00f3]vil|celular|"
    r"(?<![a-z])cell(?![a-z])|(?<![a-z])call(?![a-z])|fax|whats ?app|zip|postal|postcode|"
    r"employee|requisition|(?<![a-z])req(?![a-z])|order|invoice|tracking|"
    r"reference|(?<![a-z])ref(?![a-z])|ticket|confirmation|member|"
    r"job|badge|student|customer|(?<![a-z])ext(?![a-z])|"
    r"extension|serial|model|(?<![a-z])part|sku)[a-z]*[^0-9A-Za-z]{0,3}"
    r"(?:(?:no|num|nbr|number|id|#|code|is)[^0-9A-Za-z]{0,3}){0,3}\Z",
    _FI,
)
# Before a mask and four digits: a card's or an account's ending.
_KEEPS_MASK = re.compile(
    r"(?:card|acc(?:oun)?t|member(?:ship)?|order|invoice|phone|policy|loan)[a-z]*"
    r"[^0-9A-Za-z]{0,3}(?:(?:no|num|nbr|number|id|#|ending|ends|in|with)[^0-9A-Za-z]{0,3}){0,3}\Z",
    _FI,
)
_KEEP_REACH = 32

_SHAPE = re.compile(SSN_SHAPE, _F)
_SHAPE_BARE = re.compile(SSN_SHAPE_BARE, _F)
_MASKED = re.compile(SSN_MASKED, _F)
_MASK_TAIL = re.compile(SSN_MASK_TAIL, _F)
_MASK_RUN = re.compile(SSN_MASK_RUN, _F)
# Pay written out ("$1,234,567.89"): never nine digits of anything else.
SSN_MONEY = r"^[^0-9A-Za-z]{0,3}[0-9]{1,3}(?:,[0-9]{3})+\.[0-9]{2}[^0-9A-Za-z]{0,3}$"
_MONEY = re.compile(SSN_MONEY, _F)
_MASK_WHOLE = re.compile(SSN_MASK_WHOLE, _F)
_NINE = re.compile(SSN_NINE, _F)
_ZIP4 = re.compile(SSN_ZIP4, _F)
_LOOSE = re.compile(SSN_LOOSE, _F)
_BARE_NINE = re.compile(SSN_BARE_NINE, _F)
_GLUED_NINE = re.compile(SSN_GLUED_NINE, _F)
_LINKISH = re.compile(SSN_LINKISH, _F)
# A letter typed for a digit inside a number ("l23-45-6789", "123-45-67O9").
_LOOKALIKE = re.compile(
    r"(?<![0-9A-Za-z])(?:[0-9oOlI]{3}[-. ][0-9oOlI]{2}[-. ][0-9oOlI]{4}|[0-9oOlI]{9})"
    r"(?![0-9A-Za-z])",
    _F,
)
_LOOK_TO = str.maketrans("oOlI", "0011")
# Text written in a code: "%2D", "&#45;", "&ndash;", "-", "\-".
_ENCODED = re.compile(
    r"%[0-9A-Fa-f]{2}|&#[0-9]{1,7};|&#[xX][0-9A-Fa-f]{1,6};|&[A-Za-z][A-Za-z0-9]{1,10};"
    r"|\\u[0-9A-Fa-f]{4}|\\[-.]",
    _F,
)
_DIGIT_WORDS = {
    "zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
}  # fmt: skip
_DIGIT_WORD = re.compile(r"(?<![a-z])(?:" + "|".join(_DIGIT_WORDS) + r")(?![a-z])", _FI)

# ── The words on a box ────────────────────────────────────────────────────
# A number that belongs to something else ("Employee ID", "Requisition ID",
# "Student ID number") is taken out first.
_BENIGN = (
    r"employee|employer|employment|requisition|req|job|posting|position|"
    r"vacancy|student|school|member(?:ship)?|order|reference|ref|"
    r"application|badge|staff|personnel|vendor|supplier|customer|"
    r"client|account|user|login|case|ticket|confirmation|tracking|"
    r"licen[cs]e|certificate|certification|registration|npi|dea|linked ?in|"
    r"git ?hub|skype|caller|device|transaction|invoice|project|product|"
    r"record|document|form|event|session|team|company|business|store|"
    r"location|office|site|payroll|clock|operator|agent|email|e ?mail|"
    r"apple|google|microsoft|facebook|discord|slack|zoom|orcid|referral|"
    r"recruiter|agency|booking|reservation|interview|meeting|vehicle|provider|"
    r"opening|source|role|listing|workday|opportunity|campus|university|alumni|union"
)
_ID_WORD = (
    r"(?:identification|identificaci[o\u00f3]n|identity|identifier|i d(?![a-z])|id)"
)
_NUMBER_WORD = (
    r"(?:numbers?(?![a-z])|num(?![a-z])|nbr(?![a-z])|no(?![a-z])|nr(?![a-z])|#)"
)
_BENIGN_ID = re.compile(
    rf"(?<![a-z])(?:{_BENIGN})s?(?:['\u2019]s)?[ ]+{_ID_WORD}(?![a-z])", _FI
)
# "Candidate ID" and "Applicant ID" are the site's own; "Candidate
# Identification Number" asks for a number of the person's.
_BENIGN_PERSON = re.compile(
    rf"(?<![a-z])(?:candidate|applicant)s?(?:['\u2019]s)?[ ]+{_ID_WORD}(?![a-z])"
    rf"(?![ ]*{_NUMBER_WORD})",
    _FI,
)
# A sentence about a number the employer gave ("Enter your ID number if you
# previously worked here"): never the person's own ID.
_THEIRS = re.compile(
    r"(?<![a-z])(?:employee|employer|worked|work(?:ing)? (?:here|for|with)|previous(?:ly)?|"
    r"former(?:ly)?|rehire|alumni|student|applied|badge|requisition|referr[a-z]+)(?![a-z])",
    _FI,
)
# Asked for by name, in a label or a sentence ("What is your ID number?").
_ID_NUMBER = re.compile(
    rf"(?<![a-z]){_ID_WORD}[ ]*{_NUMBER_WORD}"
    r"|(?<![a-z])(?:n[u\u00fa]mero|num[e\u00e9]ro|no|n[\u00b0\u00ba]|num) d[e ' \u2019]{1,2} ?identifica(?:ci[o\u00f3]n|tion|[c\u00e7][a\u00e3]o)"
    r"|identifikationsnummer|ausweisnummer"
    rf"|(?<![a-z])personal[ ]+{_NUMBER_WORD}(?![ ]*\(?(?:mobile|cell|phone|tel))"
    rf"|(?<![a-z])passport[ ]*{_NUMBER_WORD}"
    rf"|(?<![a-z])(?:document|alien|uscis)[ ]+{_NUMBER_WORD}|(?<![a-z])alien registration",
    _FI,
)
# Only as a short label ("Government ID", "National ID", "Taxpayer").
_ID_LABEL = re.compile(
    rf"(?<![a-z])government(?:[ ]+issued)?(?:[ ]+photo)?[ ]+(?:{_ID_WORD}(?![a-z])|{_NUMBER_WORD})|"
    # "National identity" by itself is about the person ("Citizenship /
    # national identity"): it needs a number word.
    rf"(?<![a-z])national[ ]+(?:identity[ ]*{_NUMBER_WORD}|(?!identity){_ID_WORD}(?![a-z])|{_NUMBER_WORD})|"
    rf"(?<![a-z])(?:federal|fed|govt|gov|gov t|state|legal|citizen|personal|unique|other|confirm|civil|voter|emirates)[ ]+{_ID_WORD}(?![a-z])|"
    rf"(?<![a-z])(?:{_ID_WORD})[ ]+card(?![a-z])|"
    rf"(?<![a-z])tax ?payer(?![a-z])|(?<![a-z])(?:tin|sin)[ ]*{_NUMBER_WORD}|"
    r"(?<![a-z])c[e\u00e9]dula(?![a-z])|(?<![a-z])cpf(?![a-z])|(?<![a-z])nif(?![a-z])|(?<![a-z])aadhaa?r(?![a-z])|"
    r"documento (?:nacional )?de identidad|n[u\u00fa]mero de documento|rentenversicherungsnummer|(?<![a-z])svnr(?![a-z])|(?<![a-z])ahv(?![a-z])|burgerservicenummer|(?<![a-z])cpr nummer|f[o\u00f8]dselsnummer|henkil[o\u00f6]tunnus|rijksregisternummer|resident registration|(?<![a-z])iqama(?![a-z])|carte d['\u2019 ]?identit[e\u00e9]|identificatienummer|(?<![a-z])(?:health )?insurance (?:number|no(?![a-z])|#)|(?<![a-z])i 94(?![0-9])|(?<![a-z])(?:visa|work permit|residence permit|permit|birth certificate|selective service|twic|known traveler|global entry|redress|citizen|federal|fiscal|vat) (?:number|no(?![a-z])|#|id(?![a-z])|code)|(?<![a-z])(?:military|dod) id|(?<![a-z])tax (?:identifier|reference)|(?<![a-z])personal code|n[\u00b0\u00ba] s[e\u00e9]cu|num[e\u00e9]ro de s[e\u00e9]cu|(?<![a-z])nuss(?![a-z])|(?<![a-z])fein(?![a-z])|(?<![a-z])uidai|(?<![a-z])ird number|(?<![a-z])n i (?:number|no(?![a-z]))|"
    r"(?<![a-z])(?:tax ?id|national ?id|gov(?:ernment)? ?id|id ?number|ident(?: no)?)(?![a-z])|"
    r"codice fiscale|personnummer|(?<![a-z])(?:nhs|medicare|pan)[ ]+(?:number|no|#)",
    _FI,
)
# In capitals in a short label, or as the whole label.
_CAPS = re.compile(
    r"(?<![A-Za-z])(?:TIN|SIN|ITIN|NINO|NSS|NISS|NAS|NIR|EIN|TFN|UTR|CURP|RFC|DNI|"
    r"NIE|CUIL|CUIT|RUT|PESEL|BSN|NRIC|HKID|SSAN|SSA|PAN|FEIN|NUSS|SVNR|AHV|CNH|S I N|T I N|I T I N)(?![A-Za-z])",
    _F,
)
_WHOLE = re.compile(
    rf"^[^0-9A-Za-z]*(?:(?:please )?(?:enter|provide|type) )?(?:your )?"
    rf"(?:tin|sin|ss|social|{_ID_WORD})[^0-9A-Za-z]*$",
    _FI,
)
_ASKING = re.compile(
    r"^[^0-9A-Za-z]*(do|does|did|have|has|are|is|can|could|will|would|how many|how much|"
    r"how long|describe|what|which|experience)(?![a-z])",
    _FI,
)
_LABEL_WORDS = 7
# "Social" standing for the number: never "social media", "social work".
_SOCIAL = r"social(?: security)?(?: (?:number|no(?![a-z])|#))?(?! +[a-z])"
_LAST4 = r"(?:last|final) (?:4|four)(?: digits?)?"
# Strong: an SSN or a tax number by name, wherever the words stand.
_STRONG_ID = re.compile(
    r"(?<![a-z])(?:applicant|candidate|user|full|partial|masked|emp(?:loyee)?|confirm|verify|re)? ?s ?s ?ns?(?![a-z])|"
    r"(?<![a-z])ssn ?(?:last|first|no|num|number|digits?|field|input|value|confirm|masked|full)|"
    r"(?<![a-z])s ?s ?(?:#|numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z])|id(?![a-z]))|"
    r"(?<![a-z])ssan(?![a-z])|(?<![a-z])ssa (?:number|no(?![a-z])|#)|"
    r"(?<![a-z])soc(?:ial)? ?sec(?:urity|(?![a-z]))|"
    r"(?<![a-z])s[ocial]{3,6} ?sec(?=[a-z]*u)[a-z]{2,6}ty(?![a-z])|"
    r"(?<![a-z])s[ocial]{3,6} ?se[curity]{4,8}(?![a-z])|"
    r"(?<![a-z])social insurance(?![a-z])|"
    r"(?<![a-z])social (?:numbers?(?![a-z])|no(?![a-z])|#|id(?![a-z])|nbr(?![a-z])|num(?![a-z]))|"
    r"(?<![a-z])(?:full|us|u s|my|your|9 digit|nine digit) social(?! +[a-z])|"
    r"(?<![a-z])soc ?(?:#|no(?![a-z])|num(?![a-z])|numbers?(?![a-z])|nbr(?![a-z]))|"
    r"seguro social|seguridad social|seguran[c\u00e7]a social|"
    r"s[e\u00e9]curit[e\u00e9] sociale|assurance sociale|sozialversicherung|"
    r"(?<![a-z])sv ?nummer(?![a-z])|steuer ?id(?![a-z])|steuer(?:identifikations)?nummer|"
    r"num[e\u00e9]ro fiscal|n[u\u00fa]mero (?:fiscal|de contribuinte|tributario)|"
    rf"(?<![a-z]){_LAST4}(?: of)?(?: (?:your|the|my))? (?:{_SOCIAL}|ssn(?![a-z])|s ?s(?![a-z])|ss ?#|id(?![a-z])|identification|tax)|"
    rf"^[^0-9A-Za-z]*(?:the |your )?{_LAST4}[^0-9A-Za-z]*$|"
    r"(?<![a-z])first (?:5|five)(?: digits?)? of (?:your |the |my )?(?:social|ssn|ss(?![a-z]))|"
    r"(?<![a-z])(?:social security|ssn|ss ?#)[^.?!]{0,40}(?<![a-z])(?:last|final) (?:4|four)(?![a-z])|"
    r"(?<![a-z])(?:last|final) (?:4|four)[^.?!]{0,40}(?<![a-z])(?:social(?! +[a-z])|ssn(?![a-z]))|"
    r"(?<![a-z])verification digits(?![a-z])|4 derniers chiffres|"
    r"[u\u00fa]ltimos (?:4|cuatro|quatro) d[i\u00ed]gitos|letzten (?:4|vier) ziffern|"
    r"(?<![a-z])i ?tin(?![a-z])|(?<![a-z])tax ?payer (?:id|identification|number|no(?![a-z]))|"
    r"(?<![a-z])tax (?:id(?![a-z])|identification|numbers?(?![a-z])|no(?![a-z])|#|file number)|"
    r"(?<![a-z])national (?:id|identification|identity|insurance) "
    r"(?:number|no(?![a-z])|#|card)|(?<![a-z])national insurance(?![a-z])|(?<![a-z])nino(?![a-z])|(?<![a-z])ni (?:number|no(?![a-z]))",
    _FI,
)
# A yes/no question ("Do you have a government-issued ID?") asks about the
# person, never for the number itself.
_YES_NO = re.compile(
    r"^[^0-9A-Za-z]*(do|does|did|have|has|are|is|can|could|will|would|should|may)(?![a-z])",
    _FI,
)
_CAMEL = re.compile(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])")
_JOINERS = re.compile(r"[_\-./\\|]+")
_SPACES = re.compile(r"\s+")
# ── When nine plain digits may stay (spec 093, second round) ──────────────
# Only the box's OWN label or question can say "this is something else", and
# only in one of these ways:
#
# - it names a phone, or a ZIP or postal code (``_PHONE``, ``_ZIP``; read by
#   the word's stem, so "Telefonnummer", "Telemóvel" and "Numéro de
#   portable" are phones too);
# - it names pay, and asks for no "number" (``_PAY``);
# - an ordinary word stands RIGHT BEFORE "ID", "number", "no", "#" or "code"
#   in one line of at most twelve words ("Employee ID", "Order number",
#   "What is your requisition number?"). The word by itself, in a sentence
#   or between brackets, says nothing ("Number (for payroll)", "Number
#   required for this job").
#
# Never when the same words hold "social", "background check", "federal" or
# "tax" (``_NEVER_BESIDE``), and never when they name an ID.
#
# A section, a legend, a group, an HTML name, an id or a test id can never
# say it: those only ever add a reason to refuse. The one thing a name, an
# id or an autocomplete hint may say is a whole phone or ZIP token
# (``NAME_OK``: "phone", "tel", "zip", "postal-code"). type="tel" proves
# nothing: many sites use it for any number box, a Social Security number's
# included.
_PHONE = (
    r"phone|(?<![a-z])t[eé]l(?![a-z])|(?<![a-z])tel[eé]fo+n[a-z]*"
    r"|(?<![a-z])telem[oó]vel|(?<![a-z])tlf(?![a-z])"
    r"|(?<![a-z])mobil(?!it)[a-z]*|(?<![a-z])mob(?![a-z])|(?<![a-z])m[oó]vil(?![a-z])"
    r"|(?<![a-z])cell(?:ular|ulare|phone)?(?![a-z])|(?<![a-z])celular(?![a-z])"
    r"|(?<![a-z])handy(?:nummer)?(?![a-z])|(?<![a-z])rufnummer|(?<![a-z])portable(?![a-z])"
    r"|(?<![a-z])puhelin[a-z]*|(?<![a-z])gsm(?![a-z])|(?<![a-z])fax(?![a-z])|whats ?app"
    # "Contact number", "Emergency contact no.": a phone by another name.
    r"|(?<![a-z])contact ?(?:numbers?(?![a-z])|no(?![a-z])|num(?![a-z])|nbr(?![a-z])|#)"
)
_ZIP = (
    r"(?<![a-z])zip(?: ?code)?(?![a-z])"
    r"|(?<![a-z])post(?:al)? ?(?:code|leitzahl)(?![a-z])|(?<![a-z])postal(?![a-z])"
    r"|(?<![a-z])plz(?![a-z])|c[oó]digo postal|code postal"
)
_PAY = (
    r"(?<![a-z])(?:salary|salario|salaire|sueldo|gehalt|wages?|compensation|"
    r"income|earnings|bonus|budget|revenue|quota|pay|rate|amount)(?![a-z])"
)
_ORDINARY = (
    r"(?:employee|emp|employer|requisition|req|job|posting|position|"
    r"vacancy|student|school|membership|member|order|reference|ref|application|"
    r"badge|staff|personnel|vendor|supplier|customer|client|ticket|"
    r"confirmation|tracking|npi|linked ?in|git ?hub|invoice|transaction|"
    r"payroll|clock|purchase|part|serial|model|sku|extension)"
)
_PHONE_ZIP_RE = re.compile(f"{_PHONE}|{_ZIP}", _FI)
_PAY_RE = re.compile(_PAY, _FI)
_ORDINARY_RE = re.compile(
    rf"(?<![a-z]){_ORDINARY}s?(?:['’]s)?"
    rf"(?:[ ]+(?:{_ID_WORD}(?![a-z])|numbers?(?![a-z])|num(?![a-z])|nbr(?![a-z])"
    r"|no(?![a-z])|nr(?![a-z])|code(?![a-z]))|[ ]*#)",
    _FI,
)
_ASKS_A_NUMBER = re.compile(rf"{_NUMBER_WORD}|(?<![a-z])digits?(?![a-z])", _FI)
_NEVER_BESIDE = re.compile(
    r"(?<![a-z])(?:social|ssn|background ?checks?|federal|tax(?:es|payer)?)(?![a-z])",
    _FI,
)
ORDINARY_WORDS = 12
# From a box's HTML name, id, test id or autocomplete hint: only these whole
# words say the box is a phone or a ZIP box.
NAME_OK = frozenset(
    {
        "phone", "telephone", "tel", "mobile", "cell", "cellphone", "fax",
        "zip", "zipcode", "postal", "postcode", "postalcode", "phonenumber",
    }
)  # fmt: skip
# What the database lets through (never narrower than the app's rule: a
# substring of every word the app accepts).
PG_NINE_OK = (
    "(phone|tel|t.l|tlf|mobil|mob|m.vil|cel|handy|rufnummer|portable|puhelin|gsm|fax|"
    "whats|contact|zip|post|plz|sala|sueldo|gehalt|wage|compensation|income|"
    "earnings|bonus|budget|revenue|quota|pay|rate|amount|emp|requisition|req|"
    "job|posting|position|vacancy|student|school|member|order|ref|application|"
    "badge|staff|personnel|vendor|supplier|customer|client|ticket|confirmation|"
    "tracking|npi|linked|git|invoice|transaction|payroll|clock|purchase|part|"
    "serial|model|sku|extension)"
)


def _plain(text: Any) -> str:
    return str(text if text is not None else "")


def _digits(text: str) -> str:
    return "".join(c for c in text if "0" <= c <= "9")


def _fold_text(text: str, *, soft: str | None = None) -> str:
    """The text as the rule reads it (one character for one, or for none)."""
    if _PLAIN_TEXT.match(text):
        return text
    table = _fold_table()
    if soft is not None:
        table = {**table, 0xAD: soft}
    return text.translate(table)


def _norm(text: str) -> str:
    """Folded, with a letter typed for a digit read as the digit."""
    return _look(_fold_text(text))


def _look(folded: str) -> str:
    def fix(m: re.Match[str]) -> str:
        t = m.group(0)
        return t.translate(_LOOK_TO) if len(_digits(t)) >= 6 else t

    return _LOOKALIKE.sub(fix, folded) if _LOOKALIKE.search(folded) else folded


def _label(text: Any) -> str:
    """A box's words, ready to read: "nationalId", "national_id" and
    "national-id" all say "national id"; full-width letters read as plain
    ones; characters that cannot be seen go; a stored key loses its "@"."""
    t = _plain(text).strip().lstrip("@")
    if not t:
        return ""
    if not t.isascii():
        t = unicodedata.normalize("NFKC", t).translate(_fold_table())
    t = _CAMEL.sub(" ", t)
    t = _JOINERS.sub(" ", t)
    return _SPACES.sub(" ", t).strip()


# ── Readings: the text, and the text with its codes undone ────────────────
_ENTITIES = {
    "ndash": 0x2013, "mdash": 0x2014, "minus": 0x2212, "hyphen": 0x2010, "dash": 0x2010,
    "nbsp": 0xA0, "ensp": 0x2002, "emsp": 0x2003, "thinsp": 0x2009, "middot": 0xB7,
    "bull": 0x2022, "period": 0x2E, "sol": 0x2F, "lowbar": 0x5F, "num": 0x23,
    "ast": 0x2A, "colon": 0x3A, "comma": 0x2C, "lpar": 0x28, "rpar": 0x29,
    "plus": 0x2B, "equals": 0x3D, "amp": 0x26, "quot": 0x22, "apos": 0x27,
    "lt": 0x3C, "gt": 0x3E, "shy": 0xAD, "zwnj": 0x200C, "zwj": 0x200D,
    "lrm": 0x200E, "rlm": 0x200F,
}  # fmt: skip


def _decode_one(tok: str) -> str:
    try:
        if tok[0] == "%":
            return chr(int(tok[1:], 16))
        if tok[0] == "\\":
            return chr(int(tok[2:], 16)) if tok[1] == "u" else tok[1]
        if tok[1] == "#":
            n = int(tok[3:-1], 16) if tok[2] in "xX" else int(tok[2:-1])
            return chr(n) if 0 < n < 0x110000 and not 0xD800 <= n < 0xE000 else tok
        if tok[1:-1] in _ENTITIES:
            return chr(_ENTITIES[tok[1:-1]])
    except (ValueError, IndexError):
        return tok
    return tok


def _decoded(text: str) -> tuple[str, list[int], list[int]] | None:
    """``text`` with "%2D", "&#45;", "\\u002d" read as what they stand for,
    and where each character of the reading starts and ends in ``text``.
    None when it holds none."""
    if not _ENCODED.search(text):
        return None
    out: list[str] = []
    starts: list[int] = []
    ends: list[int] = []
    last = 0
    for m in _ENCODED.finditer(text):
        for i in range(last, m.start()):
            out.append(text[i])
            starts.append(i)
            ends.append(i + 1)
        got = _decode_one(m.group(0))
        if len(got) == 1:
            out.append(got)
            starts.append(m.start())
            ends.append(m.end())
        else:
            for i in range(m.start(), m.end()):
                out.append(text[i])
                starts.append(i)
                ends.append(i + 1)
        last = m.end()
    for i in range(last, len(text)):
        out.append(text[i])
        starts.append(i)
        ends.append(i + 1)
    return "".join(out), starts, ends


def _folded(
    text: str, starts: list[int] | None, ends: list[int] | None, soft: str | None
) -> tuple[str, list[int] | None, list[int] | None]:
    """One reading, folded, with each character's place in the first text."""
    if _PLAIN_TEXT.match(text):
        return _look(text), starts, ends
    table = _fold_table()
    if soft is not None:
        table = {**table, 0xAD: soft}
    quick = text.translate(table)
    if len(quick) == len(text):
        return _look(quick), starts, ends  # nothing was taken out
    out: list[str] = []
    s2: list[int] = []
    e2: list[int] = []
    for i, ch in enumerate(text):
        f = table.get(ord(ch), ch)
        if f is None:
            continue
        out.append(f)
        s2.append(starts[i] if starts else i)
        e2.append(ends[i] if ends else i + 1)
    return _look("".join(out)), s2, e2


def _readings(text: str) -> Iterable[tuple[str, list[int] | None, list[int] | None]]:
    yield _folded(text, None, None, None)
    if SOFT_HYPHEN in text:
        # A soft hyphen between the groups reads as a dash too.
        yield _folded(text, None, None, "-")
    dec = _decoded(text)
    if dec:
        yield _folded(dec[0], dec[1], dec[2], None)


def _kept_by_context(folded: str, start: int) -> bool:
    """Right before the number stand the words for something else ("phone
    612 345 678", "Card ending *****1234")."""
    return bool(_KEEPS.search(folded[max(0, start - _KEEP_REACH) : start]))


def valid_ssn_digits(digits: str) -> bool:
    """Could these nine digits be one at all? Area 000 and 666, group 00 and
    serial 0000 are never given out ("100000000" is a round number)."""
    return (
        len(digits) == 9
        and digits[:3] not in {"000", "666"}
        and digits[3:5] != "00"
        and digits[5:] != "0000"
    )


# How nine digits near the words are written when they are one number.
_NINE_WAYS = {
    (9,),
    (3, 2, 4),
    (3, 3, 3),
    (3, 6),
    (6, 3),
    (5, 4),
    (4, 5),
    (2, 7),
    (7, 2),
    (1,) * 9,
}


def _cluster_spans(m: re.Match[str]) -> list[tuple[int, int]]:
    """Inside one run of digits near the words: the nine digits themselves,
    or the three-two-four groups in it. Never a date with a digit beside it
    ("12/24/2026 (3 days ago)")."""
    groups = list(_GROUP.finditer(m.group(0)))
    base = m.start()
    lens = tuple(len(g.group(0)) for g in groups)
    if sum(lens) == 9 and lens in _NINE_WAYS:
        return [(m.start(), m.end())]
    out: list[tuple[int, int]] = []
    for i, g in enumerate(groups):
        if lens[i] == 9:
            out.append((base + g.start(), base + g.end()))
        if lens[i : i + 3] == (3, 2, 4):
            out.append((base + g.start(), base + groups[i + 2].end()))
    return out


def _named_spans(folded: str) -> list[tuple[int, int]]:
    """Numbers that stand near the words for a Social Security number."""
    names = [m.span() for m in _NAMED.finditer(folded)]
    if not names:
        return []
    out: list[tuple[int, int]] = []
    for c in _CLUSTER.finditer(folded):
        if len(_digits(c.group(0))) < 9:
            continue
        for ns, ne in names:
            after = ne <= c.start() <= ne + NAMED_REACH
            before = (
                c.end() <= ns <= c.end() + NAMED_BACK
                and "\n\n" not in folded[c.end() : ns]
            )
            if not (after or before):
                continue
            # The words for something else between them, or right before.
            if after and _KEEPS.search(folded[ne : c.start()]):
                continue
            if before and _kept_by_context(folded, c.start()):
                continue
            out += _cluster_spans(c)
            break
    tails = list(_NAMED_TAIL.finditer(folded))
    for ns, ne in names:
        lo, hi = max(0, ns - 40), min(len(folded), ne + NAMED_REACH)
        for t in tails:
            if t.start() < lo or t.end() > hi:
                continue
            out.append(
                (t.start(), t.end())
                if t.group(1) is not None
                else (t.end() - 4, t.end())
            )
    return out


def _spans_in(folded: str, *, out: bool = False) -> list[tuple[int, int]]:
    """Where the numbers are, in one folded reading."""
    found = [m.span() for m in _SHAPE.finditer(folded)]
    found += [m.span() for m in _MASKED.finditer(folded)]
    found += [
        m.span()
        for rule in (_MASK_TAIL, _MASK_RUN)
        for m in rule.finditer(folded)
        if not _KEEPS_MASK.search(folded[max(0, m.start() - _KEEP_REACH) : m.start()])
    ]
    found += _named_spans(folded)
    if out:
        found += [
            m.span()
            for m in _BARE_NINE.finditer(folded)
            if valid_ssn_digits(m.group(0)) and not _kept_by_context(folded, m.start())
        ]
    return found


def _spans(text: str, *, out: bool = False) -> list[tuple[int, int]]:
    """Where the numbers are in ``text`` (merged, in order)."""
    found: list[tuple[int, int]] = []
    for folded, starts, ends in _readings(text):
        for s, e in _spans_in(folded, out=out):
            if e <= s:
                continue
            found.append(
                (starts[s], ends[e - 1])
                if starts is not None and ends is not None
                else (s, e)
            )
    merged: list[tuple[int, int]] = []
    for s, e in sorted(found):
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(e, merged[-1][1]))
        else:
            merged.append((s, e))
    return merged


_MAYBE = re.compile(
    r"[0-9]|[^\x00-\x7f]|[xX*#_?]{2}|(?:zero|one|two|three|four|five|six|seven|eight|nine)",
    re.I,
)


def is_long_text(value: Any) -> bool:
    """Text long enough to be prose that mentions a number, not a number."""
    return isinstance(value, str) and len(value.strip()) > LONG_TEXT


def has_ssn_shape(text: Any) -> bool:
    """Does this text hold ###-##-#### (any dash, a dot, spaces), a masked
    one, or a number beside the words for one?"""
    t = _plain(text)
    if not t or not _MAYBE.search(t):
        return False
    return bool(_spans(t))


def _without_benign(words: str) -> str:
    return _BENIGN_ID.sub(" ", _BENIGN_PERSON.sub(" ", words))


def _short(text: str) -> bool:
    return not _ASKING.search(text) and len(text.split()) <= _LABEL_WORDS


# "Are you receiving Social Security?", "Social Security benefits": the
# programme, never the number (no word for a number anywhere in it).
_BENEFITS = re.compile(
    r"(?<![a-z])social security (?:benefits?|income|disability|administration|payments?|retirement)(?![a-z])",
    _FI,
)
_A_NUMBER = re.compile(
    r"numbers?(?![a-z])|(?<![a-z])(?:no|num|nbr|nr|digits?|ssn|itin|tin|tax|card|id)(?![a-z])|#|(?:last|final) (?:4|four)",
    _FI,
)


# About the ID, never its number ("Government ID type", "ID expiry date").
_NOT_ITS_NUMBER = re.compile(
    r"(?<![a-z])(?:id|identification|identity|passport|licen[cs]e)[ ]+"
    r"(?:type|expir[a-z]*|issu[a-z]*|state|country|name|photo|upload|document)(?![a-z])",
    _FI,
)
_HAS_NUMBER_WORD = re.compile(_NUMBER_WORD, _FI)
# About the subject, never the person's own number ("Describe your
# experience with SSN verification systems").
_TOPIC = re.compile(
    r"(?<![a-z])(?:experience|experienced|familiar|familiarity|knowledge|describe|"
    r"explain|how (?:many|much|long)|benefits?|receiving|received|claims?)(?![a-z])",
    _FI,
)
_ASKS_FOR_IT = re.compile(
    r"(?<![a-z])(?:last|final|first) (?:4|four|5|five)(?![a-z])|"
    r"(?<![a-z])(?:enter|provide|type|give|share|what is|what s)(?![a-z])[^.?!]{0,30}"
    r"(?<![a-z])(?:ssn|social|numbers?|tin|itin|id)(?![a-z])",
    _FI,
)


def _about_it(t: str) -> bool:
    """The words are ABOUT an ID (its type, its expiry, the subject), and
    never ask for the number itself."""
    if _NOT_ITS_NUMBER.search(t) and not _HAS_NUMBER_WORD.search(t):
        return True
    return bool(_TOPIC.search(t)) and not _ASKS_FOR_IT.search(t)


def strong_id_words(text: Any) -> bool:
    """An SSN or a tax number named outright ("Last 4 of your social")."""
    t = _label(text)
    if not _STRONG_ID.search(t) or _about_it(t):
        return False
    if _A_NUMBER.search(t):
        return True
    if _BENEFITS.search(t):
        return bool(_STRONG_ID.search(_BENEFITS.sub(" ", t)))
    return not _YES_NO.search(t)


def id_number_words(text: Any) -> bool:
    """Words that ask for an ID number itself ("Identification Number", "ID
    No.", "Government ID", "Taxpayer"): the box is private whatever is typed.
    Never "Employee ID number", never a yes/no question about having an ID,
    never a sentence about a number the employer gave."""
    t = _label(text)
    if not t or _YES_NO.search(t) or _about_it(t):
        return False
    short = _short(t)
    if not short and _THEIRS.search(t):
        return False
    rest = _without_benign(t)
    if _ID_NUMBER.search(rest):
        return True
    return short and bool(_ID_LABEL.search(rest) or _CAPS.search(rest))


def id_box_words(*words: Any) -> bool:
    """Do a box's words (its label, its question, its stored key, its name
    or id) say it is an ID box? "Employee ID" is not one; neither is a name
    like "id_zip"."""
    for w in _flat(words):
        t = _label(w)
        if not t:
            continue
        if strong_id_words(t) or id_number_words(t):
            return True
        if _WHOLE.match(_without_benign(t)):
            return True
    return False


# What a box's HTML name or id says, written as one word ("applicantssn",
# "taxid", "tin"). Only ever asked of a name or an id, never of a label.
_NAME_IDS = frozenset(
    (
        "ssn", "ssan", "tin", "itin", "sin", "nino", "cpf", "curp", "dni", "nie",
        "nif", "pesel", "bsn", "nric", "tfn", "utr", "nss", "niss",
    )
)  # fmt: skip
_NAME_PARTS = (
    "socialsec",
    "taxid",
    "taxpayer",
    "nationalid",
    "govid",
    "govtid",
    "socialinsurance",
)


def id_name_words(*names: Any) -> bool:
    """Does a box's HTML name or id say it is an ID box ("ssn4",
    "applicantssn", "tax_id", "socialSecurityNumber", "tin")?"""
    for w in _flat(names):
        t = _label(w)
        if not t:
            continue
        if strong_id_words(t) or id_number_words(t):
            return True
        for tok in t.lower().split():
            if tok in _NAME_IDS or tok.startswith("ssn") or tok.endswith("ssn"):
                return True
            if any(p in tok for p in _NAME_PARTS):
                return True
    return False


def _flat(words: Iterable[Any]) -> Iterable[Any]:
    for w in words:
        if isinstance(w, list | tuple | set | frozenset):
            yield from _flat(w)
        elif isinstance(w, dict):
            yield from _flat(w.values())
        elif w is not None and not isinstance(w, bool):
            yield w


def _says_other(t: str) -> bool:
    """One line of a box's own words (already read by ``_label``): does it
    clearly ask for a phone, a ZIP, pay, or an employee or order style
    number?"""
    if _PHONE_ZIP_RE.search(t):
        return True
    if _PAY_RE.search(t) and not _ASKS_A_NUMBER.search(t):
        return True
    return len(t.split()) <= ORDINARY_WORDS and bool(_ORDINARY_RE.search(t))


def nine_ok_words(*words: Any) -> bool:
    """Do the box's OWN words clearly ask for something else that can be
    nine digits long: a phone, a ZIP or postal code, pay, an employee,
    requisition or order style number? Never when they also name an ID, and
    never beside "social", "background check", "federal" or "tax"."""
    ok = False
    for w in _flat(words):
        t = _label(w)
        if not t:
            continue
        if _NEVER_BESIDE.search(t):
            return False
        if _says_other(t):
            ok = True
    return ok and not id_box_words(*words)


def names_ok(*names: Any) -> bool:
    """Does a box's HTML name, id, test id or autocomplete hint say, as a
    whole word, that it is a phone or a ZIP box ("phone", "home_tel",
    "postal-code", "tel-national")? Nothing else in a name says anything
    ("job_application[answers]", "emp_field")."""
    for w in _flat(names):
        if isinstance(w, str) and any(
            tok in NAME_OK for tok in _label(w).lower().split()
        ):
            return True
    return False


def _number_text(value: int | float) -> str:
    """A number as its digits (123456789.0 reads as 123456789)."""
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e17:
        return str(int(value))
    return str(value)


def _strings(value: Any, depth: int = 0) -> Iterable[str]:
    """Every string in a stored value (a JSON value: text, a list, a dict)."""
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, str):
        yield value
    elif isinstance(value, int | float):
        yield _number_text(value)
    elif isinstance(value, dict) and depth < 6:
        for k, v in value.items():
            yield str(k)
            yield from _strings(v, depth + 1)
    elif isinstance(value, list | tuple | set | frozenset) and depth < 6:
        for v in value:
            yield from _strings(v, depth + 1)
    else:
        yield _as_stored(value)


def _leaves(value: Any, depth: int = 0) -> Iterable[str]:
    """The values alone (never a dict's keys), in order."""
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, str):
        yield value
    elif isinstance(value, int | float):
        yield _number_text(value)
    elif isinstance(value, dict) and depth < 6:
        for v in value.values():
            yield from _leaves(v, depth + 1)
    elif isinstance(value, list | tuple | set | frozenset) and depth < 6:
        for v in value:
            yield from _leaves(v, depth + 1)


def _as_stored(value: Any) -> str:
    """The text the database's CHECK reads for a JSON column holding a list
    or a dict (``jsonb #>> '{}'``), so this rule is never looser than it."""
    try:
        return json.dumps(value, default=str, ensure_ascii=False, separators=(",", ":"))
    except (TypeError, ValueError):
        return str(value)


def _spoken(text: str) -> str:
    """Digits written as words read as digits ("one two three...")."""
    if len(_DIGIT_WORD.findall(text)) < 4:
        return text
    return _DIGIT_WORD.sub(lambda m: _DIGIT_WORDS[m.group(0).lower()], text)


def _whole_is_one(text: str, ok: bool, named: bool) -> bool:
    """One whole answer, by the rules that need the WHOLE answer."""
    t = _spoken(_norm(text).strip())
    if not t:
        return False
    if t == REMOVED or _LOOSE.match(t) or _MASK_WHOLE.match(t):
        return True
    if " " in t or "	" in t:
        # "X X X - X X - 6 7 8 9": the same answer with its spaces out.
        tight = t.replace(" ", "").replace("	", "")
        if (
            _MASK_WHOLE.match(tight)
            or _MASKED.fullmatch(tight)
            or _MASK_RUN.fullmatch(tight)
        ):
            return True
    if named and len(_digits(t)) >= 4:
        return True  # under an ID box's words: the last four are never kept
    if ok:
        return False
    if _NINE.match(t) and not _ZIP4.match(t) and not _MONEY.match(t):
        return valid_ssn_digits(_digits(t))
    if len(t) > LONG_TEXT:
        return False
    # A short answer with the three groups in it and something hanging on,
    # or with nine digits standing by themselves ("my number is 123456789").
    if _SHAPE_BARE.search(t):
        return True
    if any(
        valid_ssn_digits(m.group(0)) and not _kept_by_context(t, m.start())
        for m in _BARE_NINE.finditer(t)
    ):
        return True
    # ...or with nine digits glued to a mark ("ID:123456789", "#123456789",
    # "123456789.00"). Never inside a link or an address.
    if _LINKISH.search(t):
        return False
    return any(
        valid_ssn_digits(m.group(0)) and not _kept_by_context(t, m.start())
        for m in _GLUED_NINE.finditer(t)
    )


def is_ssn_value(
    value: Any,
    *words: Any,
    kind: Any = None,
    names: Any = None,
    around: Any = None,
) -> bool:
    """Is this answer a Social Security number? ``words``: what the box
    ITSELF said (its label, its question, its stored key). With no words at
    all, nine plain digits ARE one: only a box whose own words clearly ask
    for a phone, a ZIP, pay or an order style number may hold them.

    ``kind``: the app's OWN name for what the box is (a profile field's key,
    "contact.phone"; a column's name): read by the same rule as a label,
    never as an ID box's words. ``names``: the box's HTML name, id, test id
    and autocomplete hint: they can name an ID, and can say "phone" or "zip"
    as a whole word, nothing else. ``around``: its section, legend or group:
    those can name an ID and can never let anything through."""
    if value is None or value == "" or isinstance(value, bool):
        return False
    texts = list(_strings(value))
    if any(has_ssn_shape(t) for t in texts):
        return True
    if not isinstance(value, str | int | float):
        # The pieces of a number split over a list ("123", "45", "6789").
        pieces = list(_leaves(value))
        joined = [_as_stored(value), "".join(pieces), "-".join(pieces)]
        if any(has_ssn_shape(t) for t in joined):
            return True
        if _key_names_one(value):
            return True
    named = (
        id_box_words(*words)
        or (around is not None and id_box_words(around))
        or (names is not None and id_name_words(names))
    )
    ok = not named and (
        nine_ok_words(*words)
        or _kind_ok(kind)
        or (names is not None and names_ok(names))
    )
    if ok and any(_NEVER_BESIDE.search(_label(w)) for w in _flat(words)):
        ok = False
    if not isinstance(value, str | int | float):
        # A list of numbers, as the database reads it ("[1, 2, 3, ...]").
        texts.append(json.dumps(value, default=str, ensure_ascii=False))
    return any(_whole_is_one(t, ok, named) for t in texts)


def _kind_ok(kind: Any) -> bool:
    if kind is None:
        return False
    return any(_says_other(_label(w)) for w in _flat([kind]))


# The fields of an entry that say what was asked, and the ones that hold
# what was answered (an answer on its way somewhere, a line of a report).
LABEL_KEYS = ("question_text", "question", "q", "label", "wording", "name", "key", "id", "field", "question_key")  # fmt: skip
VALUE_KEYS = ("answer", "a", "value", "val", "now", "text", "shown_value", "filled", "earlier", "new_value", "old_value", "v")  # fmt: skip
# Asked-and-answered pairs: the whole nine-digit rule applies to these.
_PAIR_LABELS = ("question_text", "question", "q", "wording", "label")
_PAIR_VALUES = ("answer", "a", "value", "now", "val", "shown_value", "filled")


# A taught box's fingerprint (Job Catcher's fingerprint.js): its own words,
# what its HTML calls it, its autocomplete hint and the section it sits in.
# A hint is only ever a reason to refuse ("cc-number", "one-time-code"): in
# a fingerprint it is one more thing the sender says, so "tel" there never
# lets nine digits through.
FP_OWN = ("label", "placeholder", "aria")
FP_NAMES = ("name", "id", "testid")
FP_HINTS = ("autocomplete",)
FP_AROUND = ("section",)


def _labels_of(entry: dict, keys: tuple[str, ...]) -> list[str]:
    """What an entry says was asked, in the box's own words (a taught box
    keeps them in its fingerprint: its label, placeholder and aria-label)."""
    out = [entry[k] for k in keys if isinstance(entry.get(k), str)]
    out += _fp_of(entry, FP_OWN)
    return out


def _fp_of(entry: dict, keys: tuple[str, ...]) -> list[str]:
    fp = entry.get("fingerprint")
    if not isinstance(fp, dict):
        return []
    return [fp[k] for k in keys if isinstance(fp.get(k), str) and fp[k]]


def _entry_named(entry: dict, labels: list[str]) -> bool:
    """Do an entry's words, its box's HTML names or its section name an ID?"""
    return (
        id_box_words(*labels)
        or id_box_words(_fp_of(entry, FP_AROUND))
        or id_name_words(_fp_of(entry, FP_NAMES + FP_HINTS))
    )


# A field NAME that says its value is an ID. Short on purpose: a name like
# "other_id" or "unique_id" is a row's own id, never a person's.
_KEY_IDS = frozenset(
    {
        "national id",
        "government id",
        "gov id",
        "govt id",
        "id number",
        "identification number",
        "passport number",
        "tax id",
        "taxpayer id",
    }
)


def _key_is_id(key: Any) -> bool:
    """A field NAME that says the value is one ("ssn", "tax_id",
    "national_id"). Never a bare "id" or "other_id": that is a row's own."""
    if not isinstance(key, str) or not key:
        return False
    t = _label(key).lower()
    if strong_id_words(key) or t in _KEY_IDS:
        return True
    joined = t.replace(" ", "")
    return any(tok in _NAME_IDS for tok in t.split()) or any(
        p in joined for p in _NAME_PARTS
    )


def _key_names_one(value: Any, depth: int = 0) -> bool:
    """Does a dict (or a list of them) hold digits under a key that names an
    ID, or beside a label that does ({"label": "SSN", "value": "..."})?"""
    if depth > 6:
        return False
    if isinstance(value, dict):
        labels = _labels_of(value, LABEL_KEYS)
        named = _entry_named(value, labels)
        for k, v in value.items():
            if isinstance(v, str | int | float) and not isinstance(v, bool):
                plain = _number_text(v) if not isinstance(v, str) else v
                has4 = len(plain) <= LONG_TEXT and len(_digits(_norm(plain))) >= 4
                if has4 and (_key_is_id(k) or (named and k in VALUE_KEYS)):
                    return True
            elif _key_names_one(v, depth + 1):
                return True
        return False
    if isinstance(value, list | tuple):
        # ["SSN", "123456789"]: a label and then its value.
        for a, b in zip(value, value[1:], strict=False):
            if (
                isinstance(a, str)
                and isinstance(b, str | int | float)
                and not isinstance(b, bool)
                and id_box_words(a)
                and len(
                    _digits(_norm(_number_text(b) if not isinstance(b, str) else b))
                )
                >= 4
            ):
                return True
        return any(_key_names_one(v, depth + 1) for v in value)
    return False


def _replace(text: str, spans: list[tuple[int, int]], mark: str) -> str:
    if not spans:
        return text
    out: list[str] = []
    last = 0
    for s, e in spans:
        out += (text[last:s], mark)
        last = e
    out.append(text[last:])
    return "".join(out)


def scrub_ssn(text: Any, mark: str = REMOVED) -> str:
    """``text`` with every SSN-shaped run replaced by ``mark`` (what is
    stored, and what is sent back). The same text when there is none."""
    t = _plain(text)
    if not t or not _MAYBE.search(t):
        return t
    return _replace(t, _spans(t), mark)


def scrub_out(text: Any, mark: str = REMOVED) -> str:
    """``scrub_ssn`` and, on top of it, any nine digits standing by
    themselves: for what goes OUT (the AI, a log line, a bug report, a saved
    page). A phone or ZIP word right before the digits keeps them."""
    t = _plain(text)
    if not t or not _MAYBE.search(t):
        return t
    return _replace(t, _spans(t, out=True), mark)


# Field names whose value is never nine stand-alone digits of a person's.
_PLAIN_KEY = re.compile(
    r"(?:^|_)(?:id|ids|uuid|url|uri|href|link|links|src|path|slug|host|phone|"
    r"tel|mobile|zip|postal|postal_code|salary|pay|amount|count|total|size|"
    r"bytes|ms|ts|time|timestamp|at|version|external_id|ref|hash|token|key)$",
    re.I,
)


def scrub_deep(
    value: Any, mark: str = REMOVED, depth: int = 0, *, out: bool = False
) -> Any:
    """A JSON value with every string scrubbed (lists and dicts walked, to
    any depth). A value that sits under a key naming an ID ({"ssn": ...}),
    beside a label that does ({"label": "SSN", "value": ...}), or that is the
    answer of an asked-and-answered pair whose answer is one, is replaced
    whole. ``out``: also nine digits standing by themselves (``scrub_out``)."""
    text = scrub_out if out else scrub_ssn
    if isinstance(value, str):
        return text(value, mark)
    if depth >= 40:
        # Deeper than anything the app makes: as text, scrubbed.
        return text(_as_stored(value), mark) if value is not None else value
    if isinstance(value, dict):
        labels = _labels_of(value, LABEL_KEYS)
        named = _entry_named(value, labels)
        pair = _labels_of(value, _PAIR_LABELS)
        fp_names = _fp_of(value, FP_NAMES) or None
        fp_around = _fp_of(value, FP_AROUND) or None
        res: dict[Any, Any] = {}
        # Its own words say a phone or an order number, or its box's HTML
        # name says a phone or a ZIP.
        said_ok = (bool(labels) and nine_ok_words(*labels)) or (
            not named and bool(fp_names) and names_ok(fp_names)
        )
        for k, v in value.items():
            key = scrub_ssn(k, mark) if isinstance(k, str) else k
            if isinstance(v, str | int | float) and not isinstance(v, bool):
                plain = _number_text(v) if not isinstance(v, str) else v
                has4 = len(plain) <= LONG_TEXT and len(_digits(_norm(plain))) >= 4
                if has4 and (_key_is_id(k) or (named and k in VALUE_KEYS)):
                    res[key] = mark
                    continue
                if (
                    pair
                    and k in _PAIR_VALUES
                    and is_ssn_value(v, *pair, names=fp_names, around=fp_around)
                ):
                    res[key] = mark
                    continue
                if isinstance(v, str):
                    precise = said_ok or (
                        isinstance(k, str)
                        and (bool(_PLAIN_KEY.search(k)) or nine_ok_words(k))
                    )
                    res[key] = scrub_ssn(v, mark) if precise else text(v, mark)
                else:
                    res[key] = v
                continue
            res[key] = scrub_deep(v, mark, depth + 1, out=out)
        return res
    if isinstance(value, list | tuple):
        items = list(value)
        res_list: list[Any] = []
        for i, v in enumerate(items):
            prev = items[i - 1] if i else None
            if (
                isinstance(prev, str)
                and isinstance(v, str | int | float)
                and not isinstance(v, bool)
                and id_box_words(prev)
                and len(
                    _digits(_norm(_number_text(v) if not isinstance(v, str) else v))
                )
                >= 4
            ):
                res_list.append(mark)
            else:
                res_list.append(scrub_deep(v, mark, depth + 1, out=out))
        return tuple(res_list) if isinstance(value, tuple) else res_list
    return value


def holds_ssn(value: Any) -> bool:
    """Does anything in this JSON value hold one (as ``scrub_deep`` sees it)?"""
    try:
        return scrub_deep(value) != value
    except RecursionError:
        return True


# ── HTML (a saved page) ───────────────────────────────────────────────────
_TAG = re.compile(r"<[^>]{0,2000}>")
_INPUT_VALUE = re.compile(
    r"(<(?:input|textarea)\b[^>]{0,2000}?\svalue\s*=\s*)(\"[^\"]*\"|'[^']*'|[^\s>]+)",
    re.I,
)
# What a box's HTML calls it. Never its type: type="tel" proves nothing.
_TAG_NAMES = re.compile(
    r"\s(?:name|id|autocomplete|data-testid|data-automation-id)\s*=\s*"
    r"(\"[^\"]*\"|'[^']*'|[^\s>]+)",
    re.I,
)


def scrub_html(page: Any, mark: str = REMOVED) -> str:
    """A saved page with no number in it: the page as it is written (the
    exact scrub, so the page's own ids and links stay whole), a box's typed
    value (nine digits, unless the box's name says a phone or an order
    number; anything at all when its name says "ssn"), and the page as it
    READS with its tags taken out (a number split over three tags, a label
    and its value in two cells, nine digits standing alone in the text)."""
    t = scrub_ssn(page, mark)
    if "<" not in t or not re.search(r"[0-9]", t):
        return scrub_out(t, mark)

    def value(m: re.Match[str]) -> str:
        raw = m.group(2)
        q = raw[0] if raw[:1] in "\"'" else ""
        inner = raw[1:-1] if q else raw
        inner = (_decoded(inner) or (inner,))[0]
        if not inner or inner == mark:
            return m.group(0)
        end = m.string.find(">", m.end())
        tag = m.string[m.start() : end if end != -1 else m.end()]
        names = [n.strip("\"'") for n in _TAG_NAMES.findall(tag)]
        if id_name_words(names) or is_ssn_value(inner, names=names or None):
            return f'{m.group(1)}"{mark}"'
        return m.group(0)

    t = _INPUT_VALUE.sub(value, t)
    # The page as it reads: each tag is one blank, so places stay the same.
    flat = _TAG.sub(lambda m: " " * len(m.group(0)), t)
    if flat == t:
        return t
    spans = []
    for s, e in _spans(flat, out=True):
        # Never cut a tag in two: the digits go, the tags between them stay.
        piece = t[s:e]
        if "<" not in piece:
            spans.append((s, e))
            continue
        at = s
        for tag in _TAG.finditer(piece):
            if tag.start():
                spans.append((at, s + tag.start()))
            at = s + tag.end()
        if at < e:
            spans.append((at, e))
    spans = [(s, e) for s, e in spans if e > s and t[s:e].strip()]
    return _replace(t, spans, mark)


# ══ The database's own copy ═══════════════════════════════════════════════
# What jsonb refuses though json holds it: the escape for a NUL, HALF of a
# surrogate pair (an emoji cut in two by a length limit), a number too large
# for numeric. A whole pair (an emoji) goes through jsonb like any text.
_HI = r"\\u[dD][89abAB][0-9a-fA-F]{2}"
_LO = r"\\u[dD][c-fC-F][0-9a-fA-F]{2}"
PG_NOT_JSONB = rf"(\\u0000|{_HI}(?!{_LO})|(?<!{_HI}){_LO}|[0-9][eE][+-]?[0-9]{{4,}})"
# Full-width digits read as plain ones by the 092 rule (written as a Unicode
# escape string, so the SQL itself stays plain ASCII).
_PG_WIDE = "U&'" + "".join(rf"\FF1{d}" for d in range(10)) + "'"


def pg_json(column: str, *, whole: bool) -> str:
    """The SQL that reads a JSON column as text (Postgres), through jsonb,
    which undoes its ``\\uXXXX`` escapes (a hard space before the number
    would otherwise hide it behind the escape's own digits). ``whole``: the
    whole JSON text (to replace in); else a text value by itself.

    jsonb cannot hold everything json can (``PG_NOT_JSONB``); such a value
    is read as its plain JSON text instead, with every escape read as a
    space (093: an escape's own digits can no longer join a date into the
    shape, or hide a separator), so no row can ever make the scrub or a
    CHECK fail."""
    raw = f"CAST({column} AS text)"
    through = (
        f"CAST(CAST({column} AS jsonb) AS text)"
        if whole
        else f"(CAST({column} AS jsonb) #>> '{{}}')"
    )
    plain = rf"regexp_replace({raw}, '\\u[0-9a-fA-F]{{4}}', ' ', 'g')"
    return f"(CASE WHEN {raw} ~ '{PG_NOT_JSONB}' THEN {plain} ELSE {through} END)"


def pg_text(column: str, *, is_json: bool, whole: bool = False) -> str:
    """The SQL that reads a column as the text the 092 CHECK looks at."""
    src = pg_json(column, whole=whole) if is_json else column
    src = f"regexp_replace({src}, '{PG_ZERO_WIDTH}', '', 'g')"
    return f"translate({src}, {_PG_WIDE}, '0123456789')"


def _pg_u(text: str) -> str:
    """A string as a Postgres Unicode escape literal (plain ASCII SQL)."""
    out = []
    for ch in text:
        cp = ord(ch)
        if ch == "\\":
            out.append("\\\\")
        elif ch == "'":
            out.append("''")
        elif 0x20 <= cp < 0x7F:
            out.append(ch)
        elif cp <= 0xFFFF:
            out.append(f"\\{cp:04X}")
        else:
            out.append(f"\\+{cp:06X}")
    return "U&'" + "".join(out) + "'"


def _pg_class(ranges: Iterable[tuple[int, int]]) -> str:
    def esc(cp: int) -> str:
        return f"\\u{cp:04x}" if cp <= 0xFFFF else f"\\U{cp:08x}"

    return (
        "["
        + "".join(esc(a) if a == b else f"{esc(a)}-{esc(b)}" for a, b in ranges)
        + "]"
    )


def _pg_re(pattern: str) -> str:
    """A pattern of this module as a Postgres one (in a '...' literal): the
    bullet as an escape, a quote doubled."""
    return pattern.replace("\u2022", r"\u2022").replace("'", "''")


# Text the database's fold has to walk: a character that is not plain ASCII,
# or a control character (the only ASCII the fold changes).
PG_NOT_PLAIN = r"[^[:ascii:]]|[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]"


def pg_shape(*, shape: bool = True, masked: bool = True) -> str:
    """The shape and a masked one, as a Postgres pattern for text that is
    already folded (what ``je_has_ssn`` looks for)."""
    parts = [p for on, p in ((shape, SSN_SHAPE), (masked, SSN_MASKED)) if on]
    return "|".join(f"({_pg_re(p)})" for p in parts)


PG_FUNCTIONS = (
    "je_ssn_fold",
    "je_has_ssn",
    "je_ssn_answer",
    "je_ssn_json",
)


def pg_functions() -> list[str]:
    """The database's own copy of the rule, as SQL functions (alembic
    o093a1b2c3d4 makes them; CHECK constraints and the scrub at start call
    them). Narrower than the app's rule on purpose: whatever the database
    refuses, the app refuses too, so a CHECK is never the first to say no.

    The database only FINDS a number; it never rewrites text. Its fold reads
    a long dash as "-" and an accented letter as a plain one, so a rewrite
    done with it would change every such character of a note, not only the
    number. Text is rewritten by ``scrub_ssn`` (Python), which keeps every
    other character as it was.

    - ``je_ssn_fold(text)``: the fold (digits of every script, dashes,
      spaces, marks; characters that cannot be seen out);
    - ``je_has_ssn(text)``: the shape or a masked one, anywhere in it;
    - ``je_ssn_answer(answer, words)``: a whole ANSWER that is one: the
      above, or nine digits unless ``words`` say phone, ZIP, pay, employee;
    - ``je_ssn_json(json)``: a JSON value read as text for the above.
    """
    # The fold, character for character as the app reads it (``_fold_table``:
    # every digit script, every dash and mark, and every character Unicode
    # itself says is a plain one drawn another way: circled and subscript
    # digits, full-width letters), so the database reads a number wherever
    # the app does.
    src, dst = [], []
    for cp, to in sorted(_fold_table().items()):
        if to is not None:
            src.append(chr(cp))
            dst.append(to)
    invisible = _pg_class(
        r for r in INVISIBLE if r != (0x00, 0x08) and r != (0xAD, 0xAD)
    )
    invisible = invisible.replace("[", r"[\u0001-\u0008", 1)
    # Plain text (nothing but printable ASCII, tabs and line breaks) folds
    # to itself: the long character table is only walked for text that
    # holds something else, so reading megabytes of ordinary rows stays
    # quick.
    fold = (
        f"CASE WHEN t ~ '{PG_NOT_PLAIN}' THEN "
        f"translate(regexp_replace(t, '{invisible}', '', 'g'), "
        f"{_pg_u(''.join(src))}, {_pg_u(''.join(dst))}) ELSE t END"
    )
    shape, masked = _pg_re(SSN_SHAPE), _pg_re(SSN_MASKED)
    loose, nine, zip4 = _pg_re(SSN_LOOSE), _pg_re(SSN_NINE), _pg_re(SSN_ZIP4)
    mask_whole = _pg_re(SSN_MASK_WHOLE)
    head = "LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public"
    return [
        f"CREATE OR REPLACE FUNCTION je_ssn_fold(t text) RETURNS text {head} AS $je$ SELECT {fold} $je$",
        # Two readings: a soft hyphen taken out, and read as a dash.
        "CREATE OR REPLACE FUNCTION je_has_ssn(t text) RETURNS boolean "
        f"{head} AS $je$ SELECT t IS NOT NULL AND t ~ '[0-9xX*#_?]|[^[:ascii:]]' AND ("
        f"je_ssn_fold(replace(t, U&'\\00AD', '')) ~ '({shape})|({masked})'"
        f" OR (position(U&'\\00AD' in t) > 0 AND je_ssn_fold(replace(t, U&'\\00AD', '-')) ~ '({shape})|({masked})')"
        ") $je$",
        "CREATE OR REPLACE FUNCTION je_ssn_answer(answer text, words text) RETURNS boolean "
        f"{head} AS $je$ SELECT answer IS NOT NULL AND answer <> '' AND (je_has_ssn(answer) OR ("
        "SELECT f ~ '" + loose + "' OR f ~ '" + mask_whole + "' OR ("
        "f ~ '"
        + nine
        + "' AND f !~ '"
        + zip4
        + "' AND f !~ '"
        + _pg_re(SSN_MONEY)
        + "'"
        " AND d !~ '^(000|666)' AND d !~ '^...00' AND d !~ '0000$'"
        f" AND lower(coalesce(words, '')) !~ '{PG_NINE_OK}')"
        " FROM (SELECT btrim(je_ssn_fold(replace(answer, U&'\\00AD', ''))) AS f,"
        " regexp_replace(je_ssn_fold(answer), '[^0-9]', '', 'g') AS d) AS x"
        ")) $je$",
        "CREATE OR REPLACE FUNCTION je_ssn_json(j json, whole boolean) RETURNS text "
        f"{head} AS $je$ SELECT CASE WHEN j IS NULL THEN NULL"
        f" WHEN CAST(j AS text) ~ '{PG_NOT_JSONB}'"
        r" THEN regexp_replace(CAST(j AS text), '\\u[0-9a-fA-F]{4}', ' ', 'g')"
        " WHEN whole THEN CAST(CAST(j AS jsonb) AS text)"
        " ELSE CAST(j AS jsonb) #>> '{}' END $je$",
    ]
