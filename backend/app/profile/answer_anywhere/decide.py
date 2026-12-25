"""Deciding one past question for one box (spec 087 FR-4 to FR-9).

Order (plan "Decide, in order"):

1. A **veto** (FR-5) drops the pair: nothing at all.
2. A **block** (FR-6, FR-7) caps it at a card.
3. A **fill route** (FR-4) with no veto and no block fills:
   (a) the same cleaned wording; (b) the same 084 field, equal topics,
   similarity ≥ 0.25; (c) the same canonical concept set; (d) the user's own
   "same" link for this exact wording (FR-8: only at similarity ≥ 0.50
   until 087 PR 4 records second confirmations).
4. A sensitive pair fills only through (d) with the same wording and
   choices, not stale (FR-9); it is flagged.
5. Else similarity ≥ ``CARD`` (or a blocked route) is a card; else nothing.

Scores only rank and open cards. Nothing here reads a value.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from typing import Literal

from app.profile import answer_once_guard as guard
from app.profile.answer_anywhere.read import Reading
from app.profile.answer_anywhere.score import choice_overlap, similarity

# A score-only card (no route): #264's own card floor. 0.50 (the prototype's)
# gave 8.5-9.4% wrong cards on the held-out half and the CI pairs.
CARD = 0.60
CATALOG_FLOOR = 0.25
LINK_FLOOR = 0.50  # FR-8 until PR 4 keeps confirmations
# 091 review: how-heard / office-days cards need some shared words (true
# pairs score from 0.08).
ASK_FLOOR = 0.05
OPTIONS_FLOOR = 0.34
BARE_OPTIONS = 0.90

Outcome = Literal["fill", "card", "none"]


@dataclass(frozen=True)
class Ctx:
    """What the page says about a box beyond its words (T209,
    ``extension/src/autofill/boxContext.js``)."""

    section: str = ""
    row: int | None = None
    repeatable: bool = False
    hidden: bool = False
    autocomplete: str = ""
    dial: bool = False
    neighbours: tuple[str, ...] = ()


@dataclass(frozen=True)
class Verdict:
    outcome: Outcome
    why: str
    score: float
    route: str | None = None
    sensitive: bool = False


def vetoes(a: Reading, b: Reading, *, same_company: bool) -> list[str]:
    """Differences that make two wordings two questions (FR-5)."""
    why = []
    if a.subject != b.subject:
        why.append("subject")
    if not same_company and (a.scoped or b.scoped):
        why.append("company")
    # 091 FR-102: only one side asks how you heard of the job, or only one
    # side asks about days in the office: two questions ("How did you hear
    # about this position?" is never a "Title" box's answer).
    if (a.heard_sure and not b.heard) or (b.heard_sure and not a.heard):
        why.append("how_heard")
    if a.heard_sure and b.heard_sure and _heard_ask(a) != _heard_ask(b):
        # (091 review) "How did you hear about this job?" beside a Yes/No that
        # only mentions hearing ("Did you hear about us through an agency?").
        why.append("how_heard")
    if a.office != b.office:
        why.append("office")
    # (091 climb 2) One side also asks where the person lives ("Are you
    # currently based in New York or San Francisco, and able to work out of
    # our office 2-3 days a week?"): an office-days answer never says that.
    if a.office and b.office and _lives(a) != _lives(b):
        why.append("lives")
    # 090 FR-104, 091 FR-308: office days in a named city, for another day
    # count or with another verb ("commute", "work from") are still the
    # user's office days. Each difference is a reason on the card
    # (``decide``'s "office" block keeps it a card), never a veto.
    office = _both_office(a, b)
    if a.office and b.office and not office:
        # (091 review) Both mention days and an office, but one is not the
        # attendance ask itself ("Have you worked in an office in the last 90
        # days?", "How many days per week can you work on-site?" for a past
        # Yes/No): two questions.
        why.append("office")
    if a.nums != b.nums and not office:
        why.append("number")
    why += [
        k
        for k in a.slots
        if a.slots[k] != b.slots.get(k) and not (office and k in ("place", "verb"))
    ]
    # (An office's own name, "PPIL's Chicago office", is its place: said on
    # the card like any other city, never a veto. 091 climb 2.)
    if (
        a.names is not None
        and b.names is not None
        and a.names != b.names
        and not office
    ):
        why.append("name")
    if a.neg != b.neg or a.flip != b.flip:
        why.append("polarity")
    if a.quals != b.quals:
        why.append("qualifier")
    if a.timeq and b.timeq and a.timeq != b.timeq:
        why.append("time")
    if a.juris and b.juris and a.juris != b.juris:
        why.append("jurisdiction")
    if a.topics and b.topics and not (a.topics & b.topics) and not office:
        why.append("topic")
    if a.field_key and b.field_key and a.field_key != b.field_key:
        why.append("field")
    if (
        (a.transform or None) != (b.transform or None)
        and a.field_key == b.field_key
        and a.field_key
    ):
        why.append("transform")
    return why


_COMPAT = {
    "yesno": {"yesno", "pick", "tick", "text"},
    "choice": {"choice", "pick", "text"},
    "pick": {"yesno", "choice", "pick", "text", "tick"},
    "tick": {"yesno", "pick", "tick"},
    "text": {"text", "long", "pick", "choice", "yesno", "date"},
    "long": {"long", "text"},
    "date": {"date", "text"},
    "multi": {"multi", "choice", "pick"},
}


def shape_ok(a: Reading, b: Reading) -> bool:
    return b.shape in _COMPAT.get(a.shape, set())


def options_ok(a: Reading, b: Reading) -> bool:
    """Both lists known and not yes/no: the old answer must fit the new list."""
    if a.shape == "yesno" and b.shape == "yesno":
        return True
    j = choice_overlap(a, b)
    return j is None or j >= OPTIONS_FLOOR


@lru_cache(maxsize=4096)
def _ac_field(label: str, kind: str, autocomplete: str) -> str | None:
    from app.profile import matcher as M
    from app.profile.answer_anywhere.read import _rules
    from app.profile.interfaces import Question

    m = _rules()._one(
        Question(
            "x",
            label,
            (),
            kind=kind if kind != "buttons" else "radio",
            attrs={"autocomplete": autocomplete},
        ),
        M._Tables({}, {}, {}, {}, frozenset()),
    )
    return (
        m.field_key
        if m.layer == "attribute" or m.decision in ("fill", "check")
        else None
    )


def context_agrees(b: Reading, ctx: Ctx, a: Reading, past_field: str | None) -> bool:
    """The page says what the bare box is (FR-7): a phone dial code beside a
    phone box or "+1" choices, or an autocomplete token that names the past
    answer's field."""
    dial = ctx.dial or "countrycode" in b.concepts
    if dial:
        return "countrycode" in a.concepts
    if ctx.autocomplete and ctx.autocomplete not in ("on", "off"):
        f = _ac_field(b.q, b.kind, ctx.autocomplete)
        return bool(f) and f in {past_field, a.field_key}
    return False


def _bare_ok(a: Reading, b: Reading, ctx: Ctx, past_field: str | None) -> bool:
    if a.shape != b.shape:
        return False
    j = choice_overlap(a, b)
    if j is None and (a.opts or b.opts):
        return False
    if j is not None and j < BARE_OPTIONS:
        return False
    return context_agrees(b, ctx, a, past_field)


def decide(
    a: Reading,
    b: Reading,
    *,
    ctx: Ctx = Ctx(),
    same_company: bool = False,
    past_field: str | None = None,
    linked: bool = False,
    blocked: bool = False,
    answered_at: datetime | None = None,
    now: datetime | None = None,
    same_form: bool = False,
    past_sensitive: bool = False,
) -> Verdict:
    """``a``: the past question, ``b``: the new box."""
    if blocked:
        return Verdict("none", "you_said_different", 0.0)
    hv = vetoes(a, b, same_company=same_company)
    if _both_heard(a, b):
        # 091 FR-304: two "how did you hear" wordings are one question however
        # they are worded ("about this role", "about us", "first hear"); the
        # answer belongs to each job, so it is only ever offered.
        hv = []
    if hv:
        return Verdict("none", ",".join(hv), 0.0)  # no score needed: nothing
    s = similarity(a, b)
    route = None
    if a.cleaned and a.cleaned == b.cleaned:
        route = "exact"
    elif (
        a.field_key
        and a.field_key == b.field_key
        and a.field_dec == b.field_dec == "fill"
        and a.topics == b.topics
        and s >= CATALOG_FLOOR
    ):
        route = "catalog"
    elif a.content and a.content == b.content:
        route = "canonical"
    # (d): the user's own "same" for this wording. FR-8 until PR 4 records
    # where a link came from: only a pair the rules card on their own (a
    # route, or a score at the card floor). A link on anything weaker can
    # only come from an AI-raised or weak card, and stays a card.
    if linked and s >= LINK_FLOOR and (route is not None or s >= CARD):
        route = "link"
    sensitive = past_sensitive or a.sensitive or b.sensitive
    blocks = []
    if sensitive:
        blocks.append("sensitive")
    if not shape_ok(a, b):
        blocks.append("shape")
    if not options_ok(a, b):
        blocks.append("options")
    if a.shape == "long" or b.shape == "long":
        blocks.append("essay")
    lo, hi = sorted((len(a.content), len(b.content)))
    if route == "catalog" and hi > 2 * lo + 2:
        blocks.append("length")  # a long question the rules read by one word
    if "past" in (a.timeq ^ b.timeq):  # "most recent employer" is not "current company"
        blocks.append("time")
    if a.future != b.future and ("sponsor" in a.concepts or "sponsor" in b.concepts):
        blocks.append("tense")
    if guard.stale((a.text, b.text), answered_at, now):
        blocks.append("stale")
    if a.heard or b.heard:
        blocks.append("how_heard")  # FR-13: the job's own source, else a card
    if a.office or b.office:
        blocks.append("office")  # 090 FR-104: office days are only offered
        if a.slots.get("place") != b.slots.get("place"):
            blocks.append("place")  # an office in another city: said on the card
        if a.nums != b.nums:
            blocks.append("number")  # another day count: said on the card
    if same_form:
        blocks.append("same_form")  # two equal labels on one form never merge
    if (
        route not in (None, "link")
        and (a.bare or b.bare)
        and not _bare_ok(a, b, ctx, past_field)
    ):
        blocks.append("bare")
    if route and not blocks:
        return Verdict("fill", route, s, route)
    if route == "link" and blocks == ["sensitive"] and _strict_same(a, b):
        return Verdict("fill", "link,sensitive", s, route, sensitive=True)  # FR-9
    if linked and not route:
        return Verdict("card", ",".join(["link_weak", *blocks]), s, None, sensitive)
    if (_both_heard(a, b) or _both_office(a, b)) and s >= ASK_FLOOR:
        # 091 FR-304, FR-308: the same question in other words, below the
        # usual card score. The blocks above keep it a card and say what
        # differs. (091 review) Only the ask itself on both sides, see
        # ``_both_heard`` and ``_both_office``; never under ``ASK_FLOOR``.
        return Verdict(
            "card",
            ",".join([route or ("heard" if a.heard_sure else "office_days"), *blocks]),
            s,
            route,
            sensitive,
        )
    entry = entry_label(a) or entry_label(b)
    if entry and (not route or (route not in ("link", "exact") and "essay" in blocks)):
        # 091 FR-101, FR-109: a résumé entry's own label ("Title", "Company",
        # "Present", "Description") shares a word with many questions. With
        # no route there is only the score, and a score alone never puts a
        # past answer on such a label, nor such a label's answer elsewhere.
        # A job's description is that job's: never offered on another box.
        return Verdict("none", "entry_label", s)
    if route in (None, "catalog") and "shape" in blocks and "options" in blocks:
        # 091 FR-109: the old answer fits neither the box's kind nor its
        # choices ("Yes" for "What percentage of travel…?"): nothing to offer.
        return Verdict("none", "shape,options", s)
    if route or s >= CARD:
        return Verdict(
            "card", ",".join([route or "score", *blocks]), s, route, sensitive
        )
    return Verdict("none", "low", s)


# 091 FR-101: the labels of one job, school or reference entry. "Current
# company", "Desired salary" and "Location" are not here: they are questions
# about the person, asked once per form.
_ENTRY_LABEL = re.compile(
    r"^(?:(?:job|position|role|work)[ /]*)?(?:title|position|role)(?: title)?$"
    r"|^position ?/ ?title$"
    r"|^(?:company|employer|organi[sz]ation)(?: name)?$"
    r"|^(?:present|current|start|end|from|to|until)$"
    r"|^(?:start|end|from|to) (?:date|month|year)$"
    r"|^(?:description|summary|responsibilities|duties|experience|"
    r"experience summary|job description|role description)$"
    r"|^(?:school|degree|major|field of study|discipline)(?: name)?$"
    r"|^i (?:currently|still) (?:work|study) here$|^currently (?:work|study) here$"
)


def is_entry_label(text: str) -> bool:
    """Is this wording a résumé entry's own label, with nothing else said?"""
    t = re.sub(r"[^a-z0-9/ ]+", " ", (text or "").lower())
    return bool(_ENTRY_LABEL.match(" ".join(t.split())))


def entry_label(r: Reading) -> bool:
    return is_entry_label(r.q or r.text)


_ENTRY_HEADING = re.compile(
    r"\b(?:work experience|experience|employment(?: history)?|work history|"
    r"job history|previous (?:employer|job)|education|school|reference|position)\b",
    re.I,
)


def in_entry(question: str, ctx: Ctx) -> bool:
    """091 FR-103: an entry label under a heading that names past jobs or
    schools (numbered or not), or beside another entry label ("Title" next to
    "Company"), sits in a résumé entry. Its answer is that entry's, from the
    résumé (the same test as the extension's ``boxContext.js`` ``inEntry``)."""
    if not is_entry_label(question):
        return False
    return bool(_ENTRY_HEADING.search(ctx.section or "")) or any(
        is_entry_label(n) for n in ctx.neighbours
    )


_LIVES = re.compile(
    r"\b(?:based|located|live|living|reside|residing)\b"
    r"(?: currently)? (?:in|out of|within|near|outside)\b",
    re.I,
)


def _lives(r: Reading) -> bool:
    return bool(_LIVES.search(r.text or ""))


# (091 review) A Yes/No question that only mentions hearing or an office is
# not the ask itself: "Have you heard of Globex before applying?", "Did you
# hear about this role from a current employee?".
_ASKS_YESNO = re.compile(
    r"^\W*(?:have|has|had|did|do|does|are|is|were|was|can|could|would|will|"
    r"should)\b",
    re.I,
)
# Days and an office in one sentence, but about the past, experience, a start
# date or an accommodation: never the "can you come in N days a week" ask.
_NOT_ATTEND = re.compile(
    r"\bhave you (?:ever |previously )?(?:worked|been|managed|led)\b|"
    r"\bexperience\b|\bmanag(?:e|ed|ing)\b|\baccommodat|"
    r"\b(?:last|past|previous|within|next|first|than)\s+\d+\s+days\b|"
    r"\b(?:can|could|able to|available to) start\b|\bstart date\b",
    re.I,
)


def _heard_ask(r: Reading) -> bool:
    """The "how did you hear about this job" ask itself: a source to pick or
    type, never a Yes/No about having heard of something."""
    return r.heard_sure and r.shape != "yesno" and not _ASKS_YESNO.search(r.text or "")


def _both_heard(a: Reading, b: Reading) -> bool:
    return _heard_ask(a) and _heard_ask(b)


def _attend(r: Reading) -> bool:
    return r.office and not _NOT_ATTEND.search(r.text or "")


# A count of days to type or pick, never a Yes/No.
_COUNT_ASK = re.compile(
    r"\bhow (?:many|often|much)\b|\bwhich days\b|\bnumber of (?:days|times)\b", re.I
)


def _counts(r: Reading) -> bool:
    return bool(_COUNT_ASK.search(r.text or ""))


def _both_office(a: Reading, b: Reading) -> bool:
    """Both ask about coming in to the workplace, and a Yes/No answer is
    never offered on a count to type or pick (nor the other way). A list
    whose choices show only when opened may still be a Yes/No."""
    if not (_attend(a) and _attend(b)) or _counts(a) != _counts(b):
        return False
    return {a.shape, b.shape} != {"yesno", "choice"}


def _strict_same(a: Reading, b: Reading) -> bool:
    """FR-9: the same wording AND the same choices (jurisdiction and tense
    are vetoes and blocks already)."""
    return bool(a.cleaned) and a.cleaned == b.cleaned and a.opts == b.opts
