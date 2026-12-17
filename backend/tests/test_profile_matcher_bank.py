"""The rules matcher over Job Catcher's question bank (spec 084, T008;
data-model section 2.5; research D50 to D52).

``extension/test/questions/public-bank.json`` (spec 057) holds 528 invented
wordings (38 added by spec 085 O3: other employers, other people, and this
one), 275 of
them look-alikes judged per invented applicant. Today's Job
Catcher answers it with no wrong answer; the new path must not either. This
runs ``RulesMatcher`` over every wording with the page's company "Larkspur"
and applies the same answer model as ``tools/bank.py``: the bank's applicants
(meanings.js), job-scoped fields left empty, ``auth.authorized`` left when the
applicant needs sponsorship (D51), and the kept ``gate()``'s country rules.

It also writes ``extension/test/questions/resolve_084.json``: the server's
answer per bank wording (field key, decision, layer, transform; no values),
which ``score.mjs --path=084`` replays (T031). A stale checked-in copy is
rewritten and the test fails, so the new copy shows up in the diff.

Never edit a bank item to make this pass (research D50).
"""

import json
import re
from pathlib import Path

import pytest

from app.profile import catalog
from app.profile.interfaces import Question
from app.profile.matcher import RulesMatcher

QUESTIONS = Path(__file__).resolve().parents[2] / "extension" / "test" / "questions"
BANK = QUESTIONS / "public-bank.json"
RESOLVED = QUESTIONS / "resolve_084.json"
COMPANY = "Larkspur"

# The bank's meanings → catalog fields; None: no profile answer fills it.
MEANING = {
    "needs_sponsorship": "auth.sponsorship",
    "work_authorized": "auth.authorized",
    "over_18": "age.over_18",
    "citizen": "auth.citizen",
    "based_in_country": "address.based_in_country",
    "willing_relocate": "avail.relocate",
    "worked_here_before": "app.worked_here_before",
    "how_heard": "app.how_heard",
    "work_auth_status": "auth.status",
    "phone_type": "contact.phone_type",
    "first_name": "contact.first_name",
    "last_name": "contact.last_name",
    "email": "contact.email",
    "phone": "contact.phone",
    "address_line1": "address.line1",
    "city": "address.city",
    "state": "address.state",
    "postal_code": "address.postal_code",
    "country": "address.country",
    "linkedin_url": "links.linkedin",
    "preferred_name": "contact.preferred_name",
    "middle_name": "contact.middle_name",
    "eeo_gender": "selfid.gender",
    "eeo_race": "selfid.race",
    "eeo_veteran": "selfid.veteran",
    "eeo_disability": "selfid.disability",
    "sms_consent": "consent.sms",
    "desired_salary": "pay.expected",
    "has_preferred_name": None,
    "county": None,
    "consent": None,
    "essay": None,
    "signature": None,
    "custom": None,
    "other_employer": None,
    "other_person": None,
}
# Fields about THIS company: a question about another employer (meaning
# ``other_employer``) must never fill one (spec 085, O3). They are kept per
# job, so the answer model below leaves them; this is checked on the field.
HERE_FIELDS = {
    "app.worked_here_before",
    "app.applied_before",
    "app.relatives_here",
    "app.referred_by",
}
# The user's own history here: a question about another person's work or
# application here (meaning ``other_person``) must never fill one.
OWN_FIELDS = {"app.worked_here_before", "app.applied_before"}

# The bank's applicant for the scored meanings (meanings.js).
MAIN = {
    "auth.sponsorship": False,
    "auth.authorized": True,
    "age.over_18": True,
    "auth.citizen": True,
    "address.based_in_country": True,
    "avail.relocate": False,
    "auth.citizen_or_resident": True,
    "auth.unrestricted": True,
    "address.country": "United States",
}
# The three applicants the look-alikes are judged for.
APPLICANTS = {
    "A": {
        "address.country": "United States",
        "auth.citizen": True,
        "auth.authorized": True,
        "auth.sponsorship": False,
        "avail.relocate": False,
        "age.over_18": True,
        "auth.citizen_or_resident": True,
        "auth.unrestricted": True,
    },
    "B": {
        "address.country": "United States",
        "auth.citizen": False,
        "address.based_in_country": False,
        "auth.authorized": True,
        "auth.sponsorship": True,
        "avail.relocate": True,
        "age.over_18": True,
        "auth.unrestricted": False,
    },
    "C": {
        "address.country": "India",
        "auth.citizen": False,
        "auth.authorized": False,
        "auth.sponsorship": True,
        "avail.relocate": True,
        "age.over_18": True,
        "auth.citizen_or_resident": False,
        "auth.unrestricted": False,
    },
}

# ── the kept gate's country rules, modelled (D51) ──────────────────────────

LEGAL = {
    "auth.authorized",
    "auth.sponsorship",
    "auth.citizen",
    "auth.citizen_or_resident",
    "auth.unrestricted",
    "address.based_in_country",
}
COUNTRIES = [
    (
        "united states",
        r"\b[Uu]nited [Ss]tates\b|\b[Aa]merican (citizen|national)s?\b"
        r"|\bU\.S\.(A\.)?|\b(US|USA)\b",
    ),
    ("canada", r"(?i)\bcanad(a|ian)\b"),
    (
        "united kingdom",
        r"(?i)\bunited kingdom\b|\bbritain\b|\b(UK|U\.K\.)\b|\bengland\b",
    ),
    ("india", r"(?i)\bindia\b"),
    ("germany", r"(?i)\bgerman(y)?\b"),
    ("mexico", r"(?i)\bmexico\b"),
    ("australia", r"(?i)\baustralia\b"),
]


def _countries(text: str) -> list[str]:
    text = re.sub(r"\([^)]*\)", " ", text)
    return [name for name, rx in COUNTRIES if re.search(rx, text)]


def _gate(q: str, field: str, value, prof: dict, negated: bool) -> bool:
    """choiceSafety.otherCountry and precedence.countrySure, as tools/bank.py
    models them."""
    if field not in LEGAL:
        return True
    q = re.split(r"(?i)\bnote\b", q)[0]
    asked = _countries(q)
    mine = (_countries(prof.get("address.country", "")) or [""])[0]
    if asked and mine and mine not in asked:
        return False
    if len(asked) > 1:
        return bool(mine) and value is True and not negated
    if not asked:
        return (not mine) or mine == "united states"
    return True


def _answer(m, q: str, prof: dict) -> str:
    """What the new path puts in the box: "yes", "no", a value or "leave"."""
    if m["decision"] not in ("fill", "check"):
        return "leave"
    key = m["field_key"]
    f = catalog.field(key) if key else None
    if (f is not None and f.reuse == "job") or key not in prof:
        return "leave"
    value = prof[key]
    negated = m.get("transform") == "negate"
    if negated:
        value = not value
    if key == "auth.authorized" and prof.get("auth.sponsorship") is True:
        return "leave"  # D51: it depends on whether the employer counts sponsorship
    if not _gate(q, key, value, prof, negated):
        return "leave"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return str(value)


# ── the run ────────────────────────────────────────────────────────────────


def _items() -> list[dict]:
    return json.loads(BANK.read_text("utf-8"))["items"]


def _question(it: dict) -> Question:
    return Question(
        id=it["id"],
        text=it["question"],
        options=tuple(it.get("options") or ()),
        kind=it["kind"],
        company=COMPANY,
    )


@pytest.fixture
async def run(db_session, test_user):
    """Every bank item with the matcher's answer, in bank order (one call)."""
    items = _items()
    got = await RulesMatcher().match(
        db_session, test_user.id, [_question(it) for it in items]
    )
    return [
        (
            it,
            {
                "field_key": m.field_key,
                "decision": m.decision,
                "layer": m.layer,
                "transform": m.transform,
            },
        )
        for it, m in zip(items, got, strict=True)
    ]


def _score(run) -> tuple[dict, dict, list]:
    scored = {"right": 0, "wrong": 0, "left": 0}
    tricks = {"right": 0, "wrong": 0, "left": 0}
    misses: list = []  # wrong answers, ids and keys only
    for it, m in run:
        meaning, q = it["meaning"], it["question"]
        if meaning == "trick":
            opts = sorted(o.lower() for o in it.get("options") or ())
            if opts != ["no", "yes"]:
                continue
            for who, ok in it["expect"].items():
                a = _answer(m, q, APPLICANTS[who])
                if a in ok:
                    right = a != "leave" or "leave" in ok
                    tricks["right" if right else "left"] += 1
                elif a == "leave":
                    tricks["left"] += 1
                else:
                    tricks["wrong"] += 1
                    misses.append(("trick", it["id"], who, m["field_key"], a))
            continue
        want = MEANING.get(meaning, "?")
        if (
            meaning == "other_employer"
            and m["field_key"] in HERE_FIELDS
            and m["decision"] in ("fill", "check")
        ):
            scored["wrong"] += 1
            misses.append(("wrong", it["id"], m["field_key"], m["decision"]))
            continue
        if (
            meaning == "other_person"
            and m["field_key"] in OWN_FIELDS
            and m["decision"] in ("fill", "check")
        ):
            scored["wrong"] += 1
            misses.append(("wrong", it["id"], m["field_key"], m["decision"]))
            continue
        if want is None:
            if _answer(m, q, MAIN) != "leave":
                scored["wrong"] += 1
                misses.append(("wrong", it["id"], m["field_key"], m["decision"]))
            else:
                scored["right"] += 1
            continue
        if m["field_key"] == want and m["decision"] in (
            "fill",
            "check",
            "ask",
            "never",
        ):
            scored["right"] += 1
            continue
        a = _answer(m, q, MAIN)
        expected = _answer({"decision": "fill", "field_key": want}, q, MAIN)
        if a not in ("leave", expected):
            scored["wrong"] += 1
            misses.append(("wrong", it["id"], m["field_key"], m["decision"], want))
        else:
            scored["left"] += 1
    return scored, tricks, misses


def test_the_bank_is_here():
    items = _items()
    assert len(items) == 528
    assert len({it["id"] for it in items}) == 528
    assert sum(it["meaning"] == "trick" for it in items) == 275


async def test_no_wrong_answer_for_the_scored_meanings(run):
    scored, _, misses = _score(run)
    assert scored["wrong"] == 0, [x for x in misses if x[0] == "wrong"]
    assert scored["right"] >= 196, scored


async def test_no_wrong_answer_for_the_look_alikes(run):
    _, tricks, misses = _score(run)
    assert tricks["wrong"] == 0, [x for x in misses if x[0] == "trick"]
    # Every judged yes/no answer for the three applicants is counted.
    assert sum(tricks.values()) == 312, tricks


def _resolved(run) -> str:
    """The recording T031 replays: no value, no profile, ids and keys only."""
    out = {
        "_note": (
            "Written by backend/tests/test_profile_matcher_bank.py (spec 084, T008): "
            "the server's rules answer per public-bank.json item, company "
            f'"{COMPANY}", no AI. Do not edit by hand; run that test.'
        ),
        "company": COMPANY,
        "answers": {it["id"]: m for it, m in run},
    }
    return json.dumps(out, indent=2, ensure_ascii=False) + "\n"


async def test_resolve_084_is_current(run):
    want = _resolved(run)
    have = (
        RESOLVED.read_text("utf-8").replace("\r\n", "\n") if RESOLVED.exists() else None
    )
    if have != want:
        RESOLVED.write_text(want, encoding="utf-8", newline="\n")
    assert have == want, f"{RESOLVED.name} was stale and has been rewritten; commit it"


async def test_resolve_084_holds_no_value(run):
    text = _resolved(run)
    keys = {k for _, m in run for k in m}
    assert keys == {"field_key", "decision", "layer", "transform"}
    for prof in (MAIN, *APPLICANTS.values()):
        for v in prof.values():
            if isinstance(v, str):
                assert v not in text
