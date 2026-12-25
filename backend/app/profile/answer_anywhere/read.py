"""Reading one wording (spec 087 FR-1): concept tokens and slots.

``reading(text, kind, choices, company)`` turns an employer's wording into a
``Reading``: its words with every lexicon phrase replaced by ``#concept``
(``data/lexicon_087_en.json`` over 083's ``concepts_en.json``, read only),
stems, topics, the 084 field the rules read it as, and the slots that make
two wordings two questions (number, currency, time zone, place, skill, verb,
level, name, subject, polarity, qualifiers, time, sponsorship tense, company
intent, jurisdiction).

Readings are kept in a process-wide LRU (``MAX_READINGS``) keyed by the
employer's text, the box kind, its choices and the page's company only:
never a value, never a user id.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from app.profile import answer_once_guard as guard
from app.profile.clean import clean_question, question_text

DATA = Path(__file__).resolve().parent.parent / "data"
LEXICON_FILE = DATA / "lexicon_087_en.json"
IDF_FILE = DATA / "idf_087_en.json"
MAX_READINGS = 20_000

_NEG_WORDS = frozenset(
    {"not", "never", "no", "without", "unable", "unwilling", "neither", "nor"}
    | {"cannot", "dont", "cant", "wont", "non"}
)
YESNO = frozenset({"yes", "no", "y", "n", "true", "false"})
_NUMW = {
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
    "eighteen": "18",
    "twenty": "20",
}


@dataclass(frozen=True)
class Lexicon:
    concepts: dict[str, list[str]]
    qualifiers: frozenset[str]
    pay_qualifiers: frozenset[str]
    time_words: dict[str, str]
    whole: dict[str, str]
    aliases: tuple[tuple[re.Pattern, str], ...]
    us_country: re.Pattern
    flip: frozenset[str]
    stop: frozenset[str]
    frame: frozenset[str]
    topics: frozenset[str]
    version: str


@lru_cache(maxsize=1)
def lexicon() -> Lexicon:
    raw_bytes = LEXICON_FILE.read_bytes()
    raw = json.loads(raw_bytes.decode("utf-8"))
    return Lexicon(
        concepts={k: list(v) for k, v in raw["concepts"].items()},
        qualifiers=frozenset(raw["qualifiers"]),
        pay_qualifiers=frozenset(raw["pay_qualifiers"]),
        time_words=dict(raw["time_words"]),
        whole=dict(raw["whole_labels"]),
        aliases=tuple((re.compile(p, re.I), r) for p, r in raw["aliases"]),
        us_country=re.compile(raw["us_country"]),
        flip=frozenset(raw["flip"]),
        stop=frozenset(raw["stop"]),
        frame=frozenset(raw["frame"]),
        topics=frozenset(raw["topics"]),
        version=hashlib.sha256(raw_bytes.replace(b"\r\n", b"\n")).hexdigest()[:12],
    )


# ── words ────────────────────────────────────────────────────────────────
def fold(t: str) -> str:
    t = unicodedata.normalize("NFKD", unicodedata.normalize("NFKC", t).casefold())
    return "".join(c for c in t if not unicodedata.combining(c))


def words(t: str) -> list[str]:
    t = fold(t).replace("’", "'")
    t = re.sub(r"'s\b", "", t)
    t = t.replace("'", "")
    t = re.sub(r"\bu\.?\s?s\.?(?:\s?a\.?)?\b", " usa ", t)
    return re.findall(r"[a-z0-9+#]+", t)


@lru_cache(maxsize=1)
def phrases() -> tuple[tuple[tuple[str, ...], str], ...]:
    """Every phrase → its concept, longest first (083's concepts, then ours,
    which win on a clash)."""
    out: dict[tuple[str, ...], str] = {}
    con = json.loads((DATA / "concepts_en.json").read_text(encoding="utf-8"))
    for c, ps in con["concepts"].items():
        for p in ps:
            out.setdefault(tuple(words(p)), c)
    for c, ps in lexicon().concepts.items():
        for p in ps:
            out[tuple(words(p))] = c
    items = [(k, v) for k, v in out.items() if k]
    items.sort(key=lambda kv: -len(kv[0]))
    return tuple(items)


@lru_cache(maxsize=1)
def _by_first() -> dict[str, tuple[tuple[tuple[str, ...], str], ...]]:
    idx: dict[str, list] = {}
    for key, c in phrases():
        idx.setdefault(key[0], []).append((key, c))
    return {k: tuple(v) for k, v in idx.items()}


def stem(w: str) -> str:
    if w.startswith("#") or w.isdigit() or len(w) <= 3:
        return w
    for suf, rep in (
        ("ational", "ate"),
        ("ization", "ize"),
        ("isation", "ize"),
        ("ations", "ate"),
        ("ation", "ate"),
        ("iness", "y"),
        ("ies", "y"),
        ("ing", ""),
        ("edly", ""),
        ("ed", ""),
        ("ly", ""),
        ("es", ""),
        ("s", ""),
    ):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            if suf == "s" and w.endswith("ss"):
                return w
            return w[: -len(suf)] + rep
    return w


# Concepts whose phrases carry a number that is part of the name, not the
# question ("Address line 2"): their digits are not a number slot.
_NAMED_NUMBERS = frozenset({"street", "line2"})


def concept_tokens(ws: list[str], digits: set[str] | None = None) -> list[str]:
    """Words → tokens, each lexicon phrase replaced by ``#concept``. A
    number inside a phrase ("18 years or older") goes to ``digits``."""
    lx = lexicon()
    if len(ws) == 1 and ws[0] in lx.whole:
        return [lx.whole[ws[0]]]
    out, i = [], 0
    first = _by_first()
    while i < len(ws):
        for key, c in first.get(ws[i], ()):
            n = len(key)
            if tuple(ws[i : i + n]) == key:
                if digits is not None and c not in _NAMED_NUMBERS:
                    digits.update(w for w in key if w.isdigit())
                out.append("#" + c)
                i += n
                break
        else:
            out.append(ws[i])
            i += 1
    return out


def stems_of(text: str) -> list[str]:
    """The stems a wording is scored on (``build_idf_087`` uses this too)."""
    lx = lexicon()
    return [stem(t) for t in concept_tokens(words(prep(text))) if t not in lx.stop]


# ── the shape of a box ───────────────────────────────────────────────────
def _opt_key(o: str) -> str:
    return " ".join(words(o))


def shape(kind: str, choices: tuple[str, ...]) -> str:
    opts = [_opt_key(c) for c in choices if c and c.strip()]
    if opts:
        heads = {o.split()[0] if o else "" for o in opts}
        if (
            heads <= YESNO | {"i"}
            and len(opts) <= 4
            and any(o.split()[0] in YESNO for o in opts if o)
        ):
            return "yesno"
        return "choice"
    if kind in ("radio", "buttons", "select", "combobox"):
        return "pick"
    if kind == "checkbox":
        return "tick"
    if kind in ("checkbox_list", "chips"):
        return "multi"
    if kind in ("textarea", "editable"):
        return "long"
    if kind in ("date", "month"):
        return "date"
    return "text"


# Questions whose honest answer depends on the company (FR-12): intent, not a
# mere mention ("salary for this role" or "how did you hear about us" carry).
_SCOPE = re.compile(
    r"\b(?:worked|employed|work(?:ing)?|been)\b[^?.]{0,40}"
    r"\b(?:before|previously|prior|in the past)\b|"
    r"\bpreviously (?:worked|been employed|applied|interviewed)\b|"
    r"\b(?:applied|interviewed)\b[^?.]{0,40}\b(?:before|previously|in the past)\b|"
    r"\bknow (?:anyone|someone|any)\b|\brelatives?\b|\bfamily members?\b|"
    r"\brefer(?:red|ral|rer)?\b(?![^?.]{0,20}\bsource)|"
    r"\bwhy\b[^?.]{0,50}"
    r"\b(?:us|here|<co>|company|join|work|interest|role|position|apply|this)\b|"
    r"\binterest(?:ed)?\b[^?.]{0,30}"
    r"\b(?:us|<co>|company|role|position|this|there|working|joining)\b|"
    r"\bexcit|\bwhat (?:do you know|attracts|draws)\b|\bcover letter\b|"
    r"\bappl(?:y|ying|ied) (?:for|to)\b|\boffice location\b|"
    r"\bwhich (?:office|location)\b",
    re.I,
)
# 090 FR-104: days in the office are the user's own answer on any job, but
# only ever offered (a card, ``decide``'s "office" block), never filled.
_HEAR = re.compile(
    r"\bhow did you (?:hear|find|learn)|\bhear(?:d)? about\b|\bsource\b", re.I
)
_FUTURE = re.compile(r"\bfuture\b|\bat any time\b|\bwill you\b|\bever\b", re.I)
# Where the right to work is asked about (FR-1 jurisdiction).
_JURIS = (
    (
        "applied",
        re.compile(
            r"\bcountry (?:for which|where|in which|you(?:'re| are)?) ?"
            r"(?:you )?(?:are )?appl",
            re.I,
        ),
    ),
    (
        "residence",
        re.compile(
            r"\bcountry of residence\b|\bcurrent country\b|"
            r"\bcountry (?:where|in which) you (?:live|reside)\b|"
            r"\bwhere you (?:currently )?(?:live|reside)\b",
            re.I,
        ),
    ),
    ("us", re.compile(r"\bUnited States\b", re.I)),
    # 091 FR-109: "an EU time zone" is not "a US time zone".
    ("eu", re.compile(r"\bEU\b|\bEEA\b|\bEMEA\b|\bEurope(?:an)?\b", re.I)),
    ("uk", re.compile(r"\bUK\b|\bUnited Kingdom\b|\bBritain\b", re.I)),
    ("canada", re.compile(r"\bCanad(?:a|ian)\b", re.I)),
)


_CURRENCY_NAMES = {
    "$": "usd",
    "dollar": "usd",
    "dollars": "usd",
    "usd": "usd",
    "€": "eur",
    "euro": "eur",
    "euros": "eur",
    "eur": "eur",
    "£": "gbp",
    "pound": "gbp",
    "pounds": "gbp",
    "gbp": "gbp",
    "¥": "jpy",
    "jpy": "jpy",
    "₹": "inr",
    "rupee": "inr",
    "rupees": "inr",
    "inr": "inr",
}


def currency(text: str) -> frozenset[str]:
    """The guard's currencies, one name each ("$", "dollars", "USD" → usd)."""
    return frozenset(_CURRENCY_NAMES.get(c, c) for c in guard.currency(text))


def jurisdiction(text: str) -> frozenset[str]:
    return frozenset(k for k, rx in _JURIS if rx.search(text))


_ASKS = re.compile(
    r"\?\s*$|^(?:are|is|do|does|did|have|has|had|will|would|can|could|should|"
    r"may|what|which|when|where|why|how|who|please)",
    re.I,
)


def asks(text: str) -> bool:
    """A question sentence, not a label."""
    return bool(_ASKS.search(text.strip()))


def how_heard(text: str) -> bool:
    return bool(_HEAR.search(text))


def prep(text: str, company: str = "") -> str:
    """The question part of a wording, the company as ``<co>``, the country
    and aliases met."""
    lx = lexicon()
    t = question_text(text) or text or ""
    c = (company or "").strip()
    if len(c) >= 3:
        t = re.sub(rf"(?<!\w){re.escape(c)}(?!\w)", "<co>", t, flags=re.I)
    # Instructions about the box are not the question.
    t = re.sub(
        r"\(?\b(?:please )?(?:select|choose|check|tick) "
        r"(?:all|one|at least|up to|any)\b[^?.)]*[.)]?",
        " ",
        t,
        flags=re.I,
    )
    t = lx.us_country.sub("United States", t)
    for pat, rep in lx.aliases:
        t = pat.sub(rep, t)
    return re.sub(r"\s+", " ", t).strip()


# ── names a list doesn't know ────────────────────────────────────────────
@lru_cache(maxsize=1)
def vocab() -> frozenset[str]:
    """Words seen in lower case in generic wordings (the IDF table's sources:
    catalog examples, seed wordings, the public bank; plus the lexicon and
    the guard's own lists). A capitalised one of these names nothing. Never
    built from users' data or the eval set."""
    ws: set[str] = set()
    try:
        idf = json.loads(IDF_FILE.read_text(encoding="utf-8"))
        ws.update(idf.get("vocab", []))
    except FileNotFoundError:
        pass
    ws.update(w for k in guard._LEVELS for w in re.findall(r"[a-z]+", k))
    for k in (*guard._STATES, *guard._COUNTRIES, *guard._CITIES):
        ws.update(re.findall(r"[a-z]+", k.lower()))
    for ps in lexicon().concepts.values():
        for p in ps:
            ws.update(p.split())
    con = json.loads((DATA / "concepts_en.json").read_text(encoding="utf-8"))
    for ps in con["concepts"].values():
        for p in ps:
            ws.update(re.findall(r"[a-z]+", p.lower()))
    return frozenset(ws)


def my_names(text: str) -> frozenset[str] | None:
    n = guard.names(text)
    if n is None:
        return None
    caps = {
        w.lower() for w in re.findall(r"\b[A-Z]{5,}\b", text)
    }  # shouting, not a name
    v = vocab()
    out = set()
    for w in n:
        parts = [x for x in re.split(r"[-.'’]", w) if x]
        if all(x in v or x.isdigit() for x in parts):
            continue
        if w.isalpha() and len(w) >= 5 and w in caps:
            continue
        out.add(w)
    return frozenset(out)


# ── the reading ──────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Reading:
    text: str
    kind: str
    choices: tuple[str, ...]
    company: str
    q: str = ""
    cleaned: str = ""
    stems: tuple[str, ...] = ()
    content: frozenset[str] = frozenset()
    concepts: frozenset[str] = frozenset()
    topics: frozenset[str] = frozenset()
    shape: str = ""
    field_key: str | None = None
    field_dec: str = ""
    transform: str | None = None
    sensitive: bool = False
    scoped: bool = False
    heard: bool = False
    # 091: surely a "how did you hear about this job" question (``heard`` also
    # takes any "source", as in "open source").
    heard_sure: bool = False
    office: bool = False
    neg: bool = False
    flip: frozenset[str] = frozenset()
    future: bool = False
    subject: frozenset[str] = frozenset()
    quals: frozenset[str] = frozenset()
    timeq: frozenset[str] = frozenset()
    opts: frozenset[str] = frozenset()
    nums: frozenset[str] = frozenset()
    slots: dict = field(default_factory=dict, hash=False, compare=False)
    names: frozenset[str] | None = None
    juris: frozenset[str] = frozenset()

    @property
    def bare(self) -> bool:
        """A bare label (FR-7): one or two concept tokens and not a question
        sentence ("Country", "Date available"; not "Are you willing to
        relocate?", whose own words say what is asked)."""
        return 0 < len(self.content) <= 2 and len(self.stems) <= 2 and not asks(self.q)


def _field(q: str, kind: str, choices: tuple[str, ...]):
    """The 084 rules' field for a wording, with the user's tables empty
    (catalog examples, seeds, patterns, attributes, option sets)."""
    from app.profile import matcher as M
    from app.profile.interfaces import Question

    m = _rules()._one(
        Question("x", q, choices, kind=kind if kind != "buttons" else "radio"),
        M._Tables({}, {}, {}, {}, frozenset()),
    )
    return m


@lru_cache(maxsize=1)
def _rules():
    from app.profile import matcher as M

    return M.RulesMatcher()


@lru_cache(maxsize=MAX_READINGS)
def reading(
    text: str, kind: str = "text", choices: tuple[str, ...] = (), company: str = ""
) -> Reading:
    """One wording read (employer text only; kept in the LRU)."""
    from app.profile import catalog

    lx = lexicon()
    q = prep(text, company)
    raw = q.replace("<co>", "the company")
    ws = words(q.replace("<co>", " cotoken "))
    inner: set[str] = set()
    toks = concept_tokens(ws, inner)
    stems = [stem(t) for t in toks if t not in lx.stop]
    concepts = frozenset(t[1:] for t in toks if t.startswith("#"))
    if any(re.search(r"\+\s?\d", c) for c in choices):  # "United States +1"
        concepts = concepts | {"countrycode"}
    m = _field(raw, kind, choices)
    field_key = field_dec = transform = None
    if m.field_key and m.decision in ("fill", "check"):
        field_key, field_dec, transform = m.field_key, m.decision, m.transform
    cat = catalog.field(field_key) if field_key else None
    sensitive = (
        guard.sensitive(raw)
        or any(guard.sensitive(c) for c in choices)
        or bool(cat is not None and cat.sensitive)
        or bool(m.hint_sensitive and m.decision in ("fill", "check"))
    )
    reuse = getattr(cat, "reuse", None) if cat is not None else None
    wset = set(ws)
    quals = wset & lx.qualifiers
    if "pay" in concepts or re.search(
        r"salar|compens|\bpay\b|\bwages?\b|\brate\b", raw, re.I
    ):
        quals |= wset & lx.pay_qualifiers
    nums = {t for t in toks if not t.startswith("#") and t.isdigit()}
    nums |= {_NUMW[t] for t in toks if t in _NUMW}
    nums |= inner
    plain = q.replace("<co>", " ")
    return Reading(
        text=text,
        kind=kind,
        choices=choices,
        company=company,
        q=q,
        cleaned=clean_question(q.replace("<co>", "company")),
        stems=tuple(stems),
        content=frozenset(
            s
            for s in stems
            if s not in lx.frame and s not in _NEG_WORDS and s not in lx.flip
        ),
        concepts=concepts,
        topics=frozenset(c for c in concepts if c in lx.topics),
        shape=shape(kind, choices),
        field_key=field_key,
        field_dec=field_dec or "",
        transform=transform,
        sensitive=sensitive,
        scoped=bool(
            (_SCOPE.search(q) and not _HEAR.search(q)) or reuse in ("job", "never")
        ),
        heard=how_heard(q),
        heard_sure=guard.how_heard(raw),
        office=guard.office_days(raw),
        neg=guard.negated(raw),
        flip=frozenset(wset & lx.flip),
        future=bool(_FUTURE.search(raw)),
        subject=guard.subject(raw),
        quals=frozenset(quals),
        timeq=frozenset(lx.time_words[w] for w in wset if w in lx.time_words),
        opts=frozenset(_opt_key(c) for c in choices if c and c.strip()),
        nums=frozenset(nums),
        slots={
            "currency": currency(plain),
            "time_zone": guard.zones(plain),
            "place": guard.places(plain),
            "skill": guard.skills(plain),
            "verb": guard.verbs(plain),
            "level": guard.levels(plain),
        },
        names=my_names(plain),
        juris=jurisdiction(raw),
    )


def cache_size() -> int:
    return reading.cache_info().currsize
