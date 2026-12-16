"""The AI fallback (spec 084, research D30 to D32): what goes out, and the
shared cache's key.

Only questions the rules left at ``fallback`` ever get here, and only when
``interfaces.may_suggest`` allows them (never a sensitive field, never a
question ``never_sent`` flags). What goes out is the question's wording and
its choice labels, nothing else: the page's company becomes "the company"
first (so the same question at two employers shares one cache entry, and
the employer isn't sent), then ``ai_boost.strip_pii`` takes out anything
personal a page put in a label. The model picks from the non-sensitive
catalog fields only, or ``none``: custom fields are never offered, because
their labels are wordings the user saved (data-model section 4).

The cache key (data-model 1.4) is the SHA-256 of ``catalog.VERSION``, the
cleaned wording and the sorted cleaned labels, so it is the same for every
user who meets the question.
"""

import hashlib
import json
import re
from collections.abc import Iterable, Sequence
from functools import lru_cache

from app.profile import catalog
from app.profile.clean import clean_question
from app.services.ai_boost import strip_pii

MAX_ITEMS = 25  # questions in one model call (as fill_assist)
MAX_CHOICES = 20
CHOICE_CHARS = 80
THE_COMPANY = "the company"

SYSTEM = "You match job application questions to profile fields. Answer with JSON only."
REPLY = (
    'Reply as {"answers": [{"n": 1, "field": "<field key or none>", '
    '"sure": true}]}, one answer for each question n. Use none when no field '
    "fits."
)

# A company's legal ending, so "Acme, Inc." also stands for "Acme".
_LEGAL_END = re.compile(
    r"[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|"
    r"company|plc|gmbh|ag|sa|s\.a|bv|nv|pty|lp|llp)\.?$",
    re.I,
)


@lru_cache(maxsize=1)
def _allowed() -> tuple[str, ...]:
    return tuple(
        f.id
        for f in catalog.CATALOG.fields
        if not f.sensitive and (f.store or f.derive)
    )


def allowed_fields() -> list[str]:
    """The fields the model may pick: non-sensitive catalog fields that are
    stored or derived, in catalog order. Never a custom field."""
    return list(_allowed())


def _company_names(company: str | None) -> list[str]:
    """The page's company as written, and without its legal ending, longest
    first. Under two letters: nothing (it would match inside words)."""
    name = (company or "").strip()
    names = {name, _LEGAL_END.sub("", name).strip(" ,.")}
    return sorted((n for n in names if len(n) >= 2), key=len, reverse=True)


def _without_company(text: str, names: Sequence[str]) -> str:
    for name in names:
        words = r"\s+".join(re.escape(w) for w in name.split())
        text = re.sub(rf"(?<!\w){words}(?!\w)", THE_COMPANY, text, flags=re.I)
    return text


def _cut(options: Iterable[str]) -> list[str]:
    out = [str(o or "").strip()[:CHOICE_CHARS].strip() for o in options]
    return [o for o in out if o][:MAX_CHOICES]


def prepare(
    wording: str,
    options: Sequence[str],
    *,
    company: str | None = None,
    names: Iterable[str] = (),
    private: Iterable[str] = (),
) -> tuple[str, list[str]]:
    """(wording, choices) as they may go out: the page's ``company`` (and
    the company without its legal ending) replaced by "the company", then
    ``strip_pii`` with the person's ``names`` and ``private`` strings, then
    the choices cut to 20 of 80 characters. The company goes first, so a
    company that holds the person's name is still "the company"."""
    names, private = list(names), list(private)
    company_names = _company_names(company)

    def clean(text: str) -> str:
        return strip_pii(_without_company(text or "", company_names), names, private)

    return clean(wording).strip(), _cut(clean(o) for o in _cut(options))


def build_messages(items: Sequence[tuple[str, Sequence[str]]]) -> list[dict]:
    """One system and one user message for up to 25 prepared questions
    (``prepare``). The system message lists the allowed fields as
    ``key: label`` lines; the user message is a JSON list of
    ``{"n", "q", "choices"}``. Nothing else: no site, company, user or
    answer. More than 25 items is a programming error (ValueError)."""
    if len(items) > MAX_ITEMS:
        raise ValueError(f"at most {MAX_ITEMS} questions a call, not {len(items)}")
    fields = "\n".join(f"{k}: {catalog.field(k).label}" for k in _allowed())
    system = f"{SYSTEM}\n\nFields:\n{fields}\n\n{REPLY}"
    questions = [
        {"n": n, "q": str(wording or ""), "choices": _cut(options)}
        for n, (wording, options) in enumerate(items, start=1)
    ]
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(questions, ensure_ascii=False)},
    ]


def cache_key(wording: str, options: Sequence[str]) -> str:
    """The shared cache's key for a prepared question (data-model 1.4):
    SHA-256 of ``catalog.VERSION``, the cleaned wording and the sorted
    cleaned choice labels, joined by a newline. The same for every user."""
    labels = sorted(c for c in (clean_question(o) for o in options) if c)
    raw = "\n".join([str(catalog.VERSION), clean_question(wording), *labels])
    return hashlib.sha256(raw.encode()).hexdigest()
