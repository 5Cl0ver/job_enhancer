"""Cheap checks on an AI-written cover letter (spec 069 B).

The free model writes stock letters: the same "I am writing to express my
enthusiastic interest" opening every time, "I am a fast learner", a list of
the skills the person lacks, and the odd invented certification or plan
("I plan to earn SC-300"). The prompt asks it not to; these checks catch what
it does anyway, so ``ai_service.generate_cover_letter`` can ask once more and
then clean what is left.

Pure functions, no model and no database: ``problems`` says what is wrong,
``clean`` removes or rewrites it.
"""

import re

from app.services import cover_letters, match

#: The letter's target length (the prompt asks for this; ``problems`` allows
#: a little either side before asking again).
MIN_WORDS, MAX_WORDS = 180, 250
_TOO_SHORT, _TOO_LONG = 170, 280

# The stock openings, rewritten to a plain one (keeping the rest of the
# sentence: "…interest in the X role at Y." → "I'm applying for the X role
# at Y.").
_STOCK_OPENING = re.compile(
    r"\bI(?:\s+am|['’]m)\s+(?:writing\s+to\s+(?:express|convey|share)\s+my\s+"
    r"(?:\w+\s+){0,2}(?:interest|enthusiasm)\s+(?:in|for)"
    r"|(?:very\s+|so\s+|truly\s+)?(?:excited|thrilled|eager)\s+to\s+apply\s+(?:for|to))",
    re.I,
)
# A whole sentence that is only filler: dropped.
_FILLER = [
    r"\b(?:fast|quick|rapid|eager|lifelong|continuous)\s+learner\b",
    r"\blearn(?:s|ing)?\s+(?:new\s+\w+\s+)?quickly\b",
    r"\bcompetitive\s+edge\b",
    r"\bproven\s+track\s+record\b",
    r"\bhit\s+the\s+ground\s+running\b",
    r"\bthink\s+outside\s+the\s+box\b",
    r"\bresults[- ]driven\b",
    r"\bwell[- ]positioned\b",
    r"\bvaluable\s+(?:asset|addition|technical\s+resource)\b",
    r"\bsenior\s+technical\s+resource\b",
    r"\bI\s+(?:would\s+)?welcome\s+the\s+opportunity\b",
    r"\bexcited\s+(?:by|about)\s+the\s+prospect\b",
    r"\brapid(?:ly)?\s+(?:learning|acquire|learn)\b",
    r"\bthank\s+you\s+for\s+your\s+time\s+and\s+consideration\b",
]
# Stock words with a plain swap (the sentence keeps its meaning).
_SWAPS = [
    (
        re.compile(
            r"\bresonates?\s+(?:deeply|strongly|profoundly)\s+with\s+me\b", re.I
        ),
        "matters to me",
    ),
    (
        re.compile(r"\bresonates?\s+(?:deeply|strongly|profoundly)\s+with\b", re.I),
        "fits",
    ),
    (re.compile(r"\bresonates?\s+with\s+me\b", re.I), "matters to me"),
    (re.compile(r"\bI\s+am\s+passionate\s+about\b", re.I), "I care about"),
    (re.compile(r"\bpassionate\s+about\b", re.I), "keen on"),
    (re.compile(r"\bleveraged\b", re.I), "used"),
    (re.compile(r"\bleveraging\b", re.I), "using"),
    (re.compile(r"\bleverage\b", re.I), "use"),
    (re.compile(r"\bcutting[- ]edge\b", re.I), "new"),
    (re.compile(r"\besteemed\s+", re.I), ""),
    (re.compile(r"\bseamless(?:ly)?\b", re.I), "smooth"),
    (re.compile(r"\brobust\b", re.I), "solid"),
]
_STOCK = re.compile(
    "|".join(
        _FILLER
        + [
            r"\bresonates?\b",
            r"\bpassionate\b",
            r"\bthrilled\b",
            r"\bleverag(?:e|ed|ing)\b",
            r"\bcutting[- ]edge\b",
            r"\besteemed\b",
            r"\bseamless(?:ly)?\b",
            r"\brobust\b",
        ]
    ),
    re.I,
)
_FILLER_RE = re.compile("|".join(_FILLER), re.I)

# Saying what the person lacks (it only hurts them).
_GAP = re.compile(
    r"\b(?:while|although|though|even\s+though)\s+(?:I|my)\b[^.?!]{0,80}?"
    r"\b(?:don['’]t|do\s+not|haven['’]t|have\s+not|lack|may\s+not|am\s+not|"
    r"is\s+(?:limited|rooted|focused)|has\s+been\s+(?:rooted|focused)|"
    r"not\s+yet|limited|new\s+to)\b"
    r"|\bI\s+(?:lack|don['’]t\s+(?:yet\s+)?have|do\s+not\s+(?:yet\s+)?have|"
    r"haven['’]t\s+(?:yet\s+)?(?:worked|used|had)|have\s+not\s+(?:yet\s+)?"
    r"(?:worked|used|had)|am\s+(?:still\s+)?new\s+to)\b"
    r"|\b(?:limited|foundational|minimal|no\s+direct|little)\s+"
    r"(?:hands[- ]on\s+)?(?:experience|exposure|familiarity)\b"
    r"|\bareas?\s+where\s+my\b|\bgaps?\s+in\s+my\b|\bnot\s+yet\s+worked\b",
    re.I,
)
# A plan the résumé never mentions ("I plan to earn SC-300").
_PLAN = re.compile(
    r"\b(?:[Pp]lan|[Ii]ntend|[Aa]im|[Hh]ope|[Ww]ork)(?:s|ning|ing)?\s+(?:to|toward|towards)\b"
    r"[^.?!]{0,60}?(?:[Cc]ertif|[Cc]redential|\b[A-Z]{2,3}-\d{3}\b|ITIL|CCNA|"
    r"Security\+|SysOps|\b[Dd]egree\b)"
    r"|\b(?:[Pp]ursuing|[Ss]tudying\s+for|[Pp]reparing\s+for)\b[^.?!]{0,40}?"
    r"(?:[Cc]ertif|\b[Ee]xam\b)",
)
# Certification-looking names: "SC-300", "AZ-104", "CCNA", "Security+".
_CERT = re.compile(
    r"\b[A-Z]{2,3}-\d{3}\b|\b(?:ITIL|CCNA|CCNP|CCIE|CISSP|CISM|CISA|PMP|CAPM|"
    r"RHCSA|RHCE|MCSA|MCSE|CKA|CKAD|CEH|OSCP|SysOps)\b"
    r"|(?<![\w+])(?:A\+|Network\+|Security\+|Linux\+|Cloud\+|Server\+|CySA\+)",
)
# "Hi Priya," / "Dear Ms. Natarajan," on the first line: a named person.
_GREETING = re.compile(
    r"^(?P<hello>hi|hello|dear|greetings)\s+(?P<who>[^,\n:!]{1,60})(?P<end>[,:!]?)\s*$",
    re.I,
)
_TEAMISH = re.compile(
    r"\b(team|hiring|manager|recruit|committee|department|staff|all|there)\b", re.I
)
_SIGN_OFF = re.compile(
    r"([^\n])\n((?:Sincerely|Best regards|Kind regards|Regards|Thank you|Thanks)"
    r",?\s*\n)"
)
_SIGN_OFF_LINE = re.compile(
    r"(?:Sincerely|Best|Best regards|Kind regards|Warm regards|Regards|"
    r"Thank you|Thanks|Respectfully|Cheers),?",
    re.I,
)
_THINK = re.compile(r"<think>.*?(?:</think>|$)", re.S | re.I)
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[\"“(A-Z0-9])")
# A period that ends an abbreviation, not a sentence: "Mr. Smith", "Dr.",
# "St. Paul", "U.S.", "e.g.", "J. Smith" (spec 069 B review).
_ABBREVIATIONS = frozenset(
    {"mr", "mrs", "ms", "mx", "dr", "prof", "st", "sr", "jr", "mt", "ft", "vs", "no"}
)
_DOTTED = re.compile(r"(?:[A-Za-z]\.)+")
# Skills that are also everyday words ("go further", "react fast", "in the
# spring", "never rest"): matched only as written for the skill ("Go",
# "React"), and never a reason to drop a sentence or ask again.
_COMMON_WORD_SKILLS = {
    "go": "Go",
    "rust": "Rust",
    "ruby": "Ruby",
    "swift": "Swift",
    "react": "React",
    "express": "Express",
    "spring": "Spring",
    "rails": "Rails",
    "lambda": "Lambda",
    "spark": "Spark",
    "rest": "REST",
    "agile": "Agile",
    "security": "Security",
    "automation": "Automation",
    "scripting": "Scripting",
    "accessibility": "Accessibility",
    "debugging": "Debugging",
    "troubleshooting": "Troubleshooting",
    "algorithms": "Algorithms",
    "serverless": "Serverless",
    "microservices": "Microservices",
    "documentation": "Documentation",
}


def _words(text: str) -> int:
    return len(re.findall(r"[A-Za-z0-9][\w'’-]*", text))


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9+]+", " ", s.lower()).strip()


def _in_text(term: str, text: str) -> bool:
    """``term`` appears in ``text`` (case and punctuation ignored)."""
    t = _norm(term)
    return bool(t) and f" {t} " in f" {_norm(text)} "


def missing_skills(resume_text: str, posting: str) -> list[str]:
    """Skills the job asks for that the résumé doesn't show (traits such as
    "communication" left out: anyone may claim those)."""
    if not posting.strip():
        return []
    result = match.match_resume(resume_text or "", posting)
    return [k for k in result.missing if not match.is_soft(k)]


def _invented_certs(sentence: str, resume_text: str) -> list[str]:
    return [
        c
        for c in {m.group(0) for m in _CERT.finditer(sentence)}
        if not _in_text(c, resume_text)
    ]


def is_common_word(term: str) -> bool:
    """A skill that is also an everyday word ("go", "react")."""
    return term.lower() in _COMMON_WORD_SKILLS


def _mentions(text: str, term: str) -> bool:
    """``text`` names the skill ``term``: an everyday-word skill only in its
    own casing as a whole word ("Go", never "go further" or "Go-to")."""
    cased = _COMMON_WORD_SKILLS.get(term.lower())
    if cased is None:
        return match.mentions(text, term)
    return bool(re.search(rf"(?<![\w-]){re.escape(cased)}(?![\w-])", text))


def _claims_missing(
    sentence: str, missing: list[str], common: bool = True
) -> list[str]:
    """The missing skills ``sentence`` names; ``common=False`` leaves the
    everyday-word ones out."""
    return [
        m
        for m in missing
        if (common or not is_common_word(m)) and _mentions(sentence, m)
    ]


def team_greeting(company: str) -> str:
    who = (company or "").strip()
    return f"Hello {who} team," if who else "Hello,"


def greeting_fix(first_line: str, posting: str, company: str) -> str | None:
    """The greeting the letter should have instead of ``first_line``, or None
    when it's fine. A person is greeted ("Hi Priya,") only when the posting
    names them; otherwise the team ("Hello Acme team,"). "Dear Hiring
    Manager," and "To whom it may concern," are the stiff openings the app
    never uses (``cover_letters._STIFF_START``)."""
    line = first_line.strip()
    m = _GREETING.match(line)
    if not m:
        if cover_letters._STIFF_START.match(line) and len(line) < 60:
            return team_greeting(company)
        return None
    hello, who = m.group("hello").lower(), m.group("who").strip()
    bare = re.sub(r"^(mr|mrs|ms|mx|dr)\.?\s+", "", who, flags=re.I)
    if _TEAMISH.search(bare):
        if hello in ("hi", "hello") and company.strip() and _in_text(company, bare):
            return None
        fixed = team_greeting(company)
        return None if fixed == line else fixed
    names = re.findall(r"[A-Z][a-z'’-]+", bare)
    if names and all(_in_text(n, posting) for n in names):
        return None if hello in ("hi", "hello") else f"Hi {who},"
    return team_greeting(company)


def _sentences(paragraph: str) -> list[str]:
    """The paragraph's sentences, never split after an abbreviation or an
    initial ("Mr. Smith", "U.S.", "e.g.", "J. Smith")."""
    text = paragraph.strip()
    out: list[str] = []
    start = 0
    for m in _SENTENCE_END.finditer(text):
        before = text[start : m.start()]
        if before.endswith("."):
            word = before.split()[-1] if before.split() else ""
            if word[:-1].lower() in _ABBREVIATIONS or _DOTTED.fullmatch(word):
                continue
        out.append(before)
        start = m.end()
    out.append(text[start:])
    return [s for s in out if s.strip()]


def _paragraphs(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def _strip(text: str) -> str:
    """Reasoning and markdown out, Windows line ends in."""
    text = _THINK.sub("", text or "").replace("\r\n", "\n")
    text = text.replace("**", "").replace("__", "")
    return text.strip()


def problems(
    text: str,
    resume_text: str,
    posting: str,
    missing: list[str] | None = None,
    company: str = "",
) -> list[str]:
    """What's wrong with the letter, as short plain lines the model is shown
    when it's asked again. Empty when it's fine."""
    text = _strip(text)
    if missing is None:
        missing = missing_skills(resume_text, posting)
    out: list[str] = []
    if _STOCK_OPENING.search(text) or cover_letters._STIFF_ANYWHERE.search(text):
        out.append(
            'Don\'t open with "I am writing to express my interest" or "I am '
            'excited to apply". Open with something specific about this job.'
        )
    stock = sorted({m.group(0).lower() for m in _STOCK.finditer(text)})
    if stock:
        out.append("Don't use these stock phrases: " + ", ".join(stock) + ".")
    if _GAP.search(text):
        out.append("Don't mention skills or experience the person lacks, or gaps.")
    if _PLAN.search(text):
        out.append("Don't mention plans, courses or certifications to come.")
    certs = sorted(
        {c for s in _sentences(text) for c in _invented_certs(s, resume_text)}
    )
    if certs:
        out.append(
            "These aren't in the résumé, so leave them out: " + ", ".join(certs) + "."
        )
    # An everyday-word skill ("Go", "React") is named in the hint only when
    # there's a real reason to ask again; on its own it never is one.
    claimed = sorted(set(_claims_missing(text, missing, common=False)))
    if claimed:
        claimed = sorted(set(_claims_missing(text, missing)))
        out.append(
            "The résumé doesn't show these, so don't mention them at all: "
            + ", ".join(claimed)
            + "."
        )
    first = next((ln for ln in text.splitlines() if ln.strip()), "")
    if greeting_fix(first, posting, company) is not None:
        out.append(
            'Start with "Hi <name>," only if the job posting names that person; '
            'otherwise "' + team_greeting(company) + '".'
        )
    if cover_letters._PLACEHOLDER.search(_without_sign_off(text)):
        out.append("Don't leave any [placeholder] in the letter.")
    words = _words(text)
    if words > _TOO_LONG:
        out.append(f"It's {words} words. Keep it to {MIN_WORDS} to {MAX_WORDS} words.")
    elif words < _TOO_SHORT:
        out.append(f"It's {words} words: too short. Write about 230 words.")
    return out


_SIGN_OFF_NAME = re.compile(r"\n[ \t]*\[(?:your\s+)?(?:full\s+)?name\][ \t]*$", re.I)


def _without_sign_off(text: str) -> str:
    """The letter without its trailing "[Name]" (``cover_letters.signed``
    fills that in)."""
    return _SIGN_OFF_NAME.sub("", text.rstrip())


def _drop(sentence: str, resume_text: str, missing: list[str]) -> bool:
    """A sentence that can't be saved: filler, a gap, a plan, or a claim the
    résumé doesn't back."""
    return bool(
        _FILLER_RE.search(sentence)
        or _GAP.search(sentence)
        or _PLAN.search(sentence)
        or _invented_certs(sentence, resume_text)
        or _claims_missing(sentence, missing, common=False)
    )


_WRITING_TO_APPLY = re.compile(
    r"\bI(?:\s+am|['’]m)\s+writing\s+to\s+(?:apply|submit\s+my\s+application)\b", re.I
)


def _rewrite_opening(sentence: str) -> str:
    """ "I am writing to express my keen interest in the X role" → "I'm
    applying for the X role" (and "writing to apply" the same way)."""
    out = _STOCK_OPENING.sub("I'm applying for", sentence, count=1)
    return _WRITING_TO_APPLY.sub("I'm applying", out, count=1)


def clean(
    text: str,
    resume_text: str,
    posting: str,
    company: str = "",
    missing: list[str] | None = None,
) -> str:
    """The letter with what ``problems`` finds rewritten or removed: the stock
    opening made plain, stock words swapped, and sentences that are filler,
    admit a gap, promise a plan or claim something the résumé doesn't show
    dropped. A greeting to a person the posting never names, or a stiff
    "Dear Hiring Manager,", becomes a greeting to the team. Length is left
    alone (that's for the model)."""
    text = _strip(text)
    if missing is None:
        missing = missing_skills(resume_text, posting)
    paragraphs = _paragraphs(text)
    if paragraphs:
        head = paragraphs[0].split("\n")
        fixed = greeting_fix(head[0], posting, company)
        if fixed is not None:
            head[0] = fixed
        # The greeting on its own line, then a blank one.
        if len(head) > 1 and _GREETING.match(head[0].strip()):
            paragraphs[0:1] = [head[0], "\n".join(head[1:])]
        else:
            paragraphs[0] = "\n".join(head)
    out: list[str] = []
    for para in paragraphs:
        lines = [ln.strip() for ln in para.split("\n") if ln.strip()]
        # The sign-off ("Sincerely,\n[Name]") and what follows stay lines.
        cut = next(
            (i for i, ln in enumerate(lines) if _SIGN_OFF_LINE.fullmatch(ln)), None
        )
        body, tail = (lines, []) if cut is None else (lines[:cut], lines[cut:])
        # A greeting alone, or a name and contact block: no sentences in it.
        if (len(body) == 1 and _GREETING.match(body[0])) or all(
            len(ln) < 40 and not ln.endswith((".", "!", "?")) for ln in body
        ):
            kept_lines = body
        else:
            # A hard-wrapped paragraph is one paragraph: joined, then split
            # into sentences, so none is cut in half or skipped.
            kept = []
            for s in _sentences(" ".join(body)):
                s = _rewrite_opening(s)
                if _drop(s, resume_text, missing):
                    continue
                for pattern, plain in _SWAPS:
                    s = pattern.sub(plain, s)
                kept.append(s)
            kept_lines = [" ".join(kept)] if kept else []
        if kept_lines:
            out.append("\n".join(kept_lines))
        if tail:
            out.append("\n".join(tail))
    # The sign-off on its own, after a blank line ("…today.\nSincerely,").
    return _SIGN_OFF.sub(r"\1\n\n\2", "\n\n".join(out)).strip()


_SKILLS_LABEL = re.compile(
    r"^(?:#+\s*)?(?:\*\*)?(?:core\s+|key\s+|technical\s+|tech\s+)?"
    r"(?:skills?|tools?|technolog(?:y|ies)|tech\s+stack|stack|competenc(?:y|ies))"
    r"(?:\s*(?:&|and|/)\s*(?:skills?|tools?|technolog(?:y|ies)))?"
    r"\s*:?(?:\*\*)?\s*:?$",
    re.I,
)
# A bullet or numbered line ("- ", "• ", "* ", "1. "), never a skills list.
_BULLET = re.compile(r"^(?:[-•–]|\*(?!\*)|\d+[.)])")
# Another section's heading ("EXPERIENCE", "## Projects") ends the skills.
_OTHER_HEADING = re.compile(r"^(?:#+\s+\S.*|[A-Z][A-Z &/]{2,40}:?)$")


def drop_from_skill_lists(text: str, missing: list[str]) -> str:
    """A tailored résumé with each skills-list item ("Windows Server, VMware,
    …") that names a skill the base résumé doesn't show taken out: the model
    likes to add the job's skills to the person's. Only lines labelled as
    skills ("Skills: …", "Tools & technologies: …") or under a skills heading
    are touched, never a bullet, a numbered line or the summary (spec 069 B
    review); everyday-word skills count only as written ("Go", "React")."""
    if not missing:
        return text
    out = []
    in_skills = False
    for line in text.split("\n"):
        stripped = line.strip()
        if _SKILLS_LABEL.match(stripped):
            in_skills = True
            out.append(line)
            continue
        head, sep, rest = line.partition(":")
        labelled = bool(sep) and bool(_SKILLS_LABEL.match(head.strip()))
        if not stripped or _BULLET.match(stripped):
            in_skills = False
            out.append(line)
            continue
        if not labelled and _OTHER_HEADING.match(stripped):
            in_skills = False
            out.append(line)
            continue
        if not (labelled or in_skills):
            out.append(line)
            continue
        # Under a skills heading, "**Cloud:** AWS, Azure" keeps its label.
        has_label = bool(sep) and len(head) < 40
        bold = "**" if has_label and rest.startswith("**") else ""
        body = rest[len(bold) :] if has_label else line
        items = re.split(r",|\s[·|]\s", body)
        kept = [i for i in items if not _claims_missing(i, missing)]
        if len(kept) == len(items):
            out.append(line)
            continue
        joined = ", ".join(i.strip() for i in kept if i.strip())
        out.append(f"{head}:{bold} {joined}" if has_label else joined)
    return "\n".join(out)
