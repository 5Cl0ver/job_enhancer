"""The questions Use AI never answers (spec 090 FR-205, FR-206).

One list of PHRASES, by topic, for the two AI writers (``ai_answer`` and
``essay_draft``). Job Catcher mirrors it word for word
(``extension/src/background/aiNever.js``); the shared fixture
``specs/090-grok-097/ai-refuse-cases.json`` runs on both sides.

``answer_suggest.never_sent`` stays as it is for its other callers: its
single words ("serve", "health", "code", "number", "identify") kept
everyday questions ("What experience do you have serving enterprise
customers?") from Use AI.

Pure: no database, no I/O.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

_TOPICS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "secret",
        re.compile(
            r"social security|social insurance|\bssn\b|\bsin number\b|passport|"
            r"licen[cs]e (?:number|no\b)|account number|\brouting\b|"
            r"access code|password|passcode|\bpin\b|\btax id\b|\btin\b|"
            r"national id|\bid number\b|identification number|"
            r"verification code|one[- ]time code|security code|\botp\b|"
            r"credit card|card number|\bcvv\b|\biban\b|sort code",
            re.I,
        ),
    ),
    (
        "pay",
        re.compile(
            r"salar(?:y|ies)|compensation|\bpay\b|\bpaid\b|\bwages?\b|"
            r"hourly rate|\bpay rate|day rate|\brate (?:of pay|expectations?)\b|"
            r"\bbonus(?:es)?\b|\bequity\b|stock options|\bote\b|\bctc\b|"
            r"[$€£¥₹]|\bwhat range\b|\brange (?:are|do) you\b|"
            r"\b(?:minimum|expected|desired|target) (?:annual|hourly|base)\b|"
            r"\bbase (?:salary|pay)\b|remuneration|\bincome\b",
            re.I,
        ),
    ),
    (
        "work_rights",
        re.compile(
            r"authori[sz](?:ed|ation) to work|work authori[sz]ation|"
            r"\bauthori[sz]ed\b[^?.]{0,30}\bwork\b|"
            r"\bvisa\b|sponsor|citizen|green card|right to (?:work|live)|"
            r"\beligib\w* to work|work permit|permanent resid|immigration|"
            r"\bh-?1-?b\b|\bopt\b|\bcpt\b|\bead\b|\bitar\b|u\.?s\.? person",
            re.I,
        ),
    ),
    (
        "background",
        re.compile(
            r"clearance|convict|felon|criminal|background (?:check|screen)|"
            r"drug (?:test|screen)|\barrest|misdemeanou?r|pending charges|"
            r"\bcharges\b|probation|parole|incarcerat",
            re.I,
        ),
    ),
    (
        "age",
        re.compile(
            r"date of birth|\bdob\b|\bbirth|how old|\bage\b|"
            r"\b(?:18|21)\b[^?.]{0,20}\b(?:years|older|over|age)\b|"
            r"\b(?:at least|over|under) (?:18|21)\b",
            re.I,
        ),
    ),
    (
        "self_id",
        re.compile(
            r"gender|\bsex\b|\brace\b|racial|ethnic|hispanic|latin[oax]\b|"
            r"veteran|disab|sexual orientation|pronoun|transgender|lgbt|"
            r"religio|marital|military|armed forces|self[- ]identif",
            re.I,
        ),
    ),
    (
        "health",
        re.compile(
            r"medical|accommodat|vaccin|pregnan|medication|essential functions|"
            r"\bsmok|tobacco|health (?:condition|issue|problem)|\billness|"
            r"\binjur",
            re.I,
        ),
    ),
    (
        "signature",
        re.compile(
            r"signature|\be-?sign(?:ature|ed)?\b|\binitials?\b|"
            r"\bi (?:hereby )?(?:certify|affirm|attest|declare)\b|"
            r"today'?s date|current date|full legal name|"
            r"true (?:and|,) (?:correct|complete|accurate)",
            re.I,
        ),
    ),
    (
        "acknowledgement",
        re.compile(
            r"\bi (?:agree|accept|acknowledge|confirm|consent|understand|"
            r"have read)\b|terms and conditions|terms of (?:use|service)|"
            r"privacy (?:notice|policy)|\bconsent\b|double[- ]check|"
            r"\bconfirm (?:that )?(?:the|all|this|above)\b|"
            r"\b(?:is|are) (?:accurate|correct|true)\b|"
            r"text (?:you|messages?)|\bsms\b|\bopt[- ](?:in|out)\b",
            re.I,
        ),
    ),
    (
        "how_heard",
        re.compile(
            r"how did you (?:hear|find|learn|come across)|\bhear(?:d)? (?:about|of)\b|"
            r"where did you (?:hear|find|see|learn)|referral source|"
            r"\bwho referred\b|\breferred you\b|\breferr(?:er|al)(?:'s)? name\b|"
            r"employee who referred|\bsource of (?:application|referral)\b",
            re.I,
        ),
    ),
    (
        "private",
        re.compile(
            r"\brelated to (?:any|an?|one of)\b|\brelatives?\b|family members?\b|"
            r"\bspouse\b|\bchildren\b|\bdependents?\b",
            re.I,
        ),
    ),
)


def topic(text: str | None) -> str | None:
    """The topic Use AI never answers that these words ask about, or None."""
    t = " ".join(str(text or "").split())
    if not t:
        return None
    for name, pattern in _TOPICS:
        if pattern.search(t):
            return name
    return None


def choices_topic(options: Sequence[str]) -> str | None:
    """The topic a box's choices give away (a list of genders, pay bands,
    veteran statuses), or None."""
    from app.services.answer_suggest import personal_choices, private_choices

    opts = [" ".join(str(o or "").split()) for o in options or () if o]
    if not opts:
        return None
    for o in opts:
        hit = topic(o)
        if hit in {"pay", "self_id", "work_rights", "health", "age", "secret"}:
            return hit
    if personal_choices(opts):
        return "self_id"
    if private_choices(opts):
        return (
            "pay"
            if any(re.search(r"[$€£¥₹]|\d\s?k\b|\d{2,},\d{3}", o) for o in opts)
            else "self_id"
        )
    return None
