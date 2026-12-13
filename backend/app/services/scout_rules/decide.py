"""Keep or drop a job, with the reason (spec 046, FR-004 to FR-009).

``decide_row`` runs on what a results row or feed item shows, before the
posting is opened. ``decide_posting`` runs the same rules on an opened
posting and adds the soft flags. From the posting's text it reads only
labeled lines ("Salary: …", "Location: …", "Workplace type: …") when
the row didn't show pay or remote/on-site: prose ("overtime at $30/hr",
"we support remote staff") never drops a job. The rules, in order:

1. a site the user skips
2. a word the user excluded (whole words in the title)
3. too senior for the résumé type's levels
4. outside the area or the remote rule
5. pay clearly under the minimum (same currency only)

Once scored, ``not_your_kind`` drops a job that shares no field word with
the user's titles and names none of their skills in a posting long enough
to judge (spec 082 R4); nearer misses are long shots (``score``).

Repeats are not decided here: they need the user's saved jobs (the engine
checks them, PR B). Any rule that can't decide keeps the job.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Protocol

from app.services.scout_rules import levels, pay, place, years
from app.services.scout_rules.facts import (
    NO_REMOTE,
    Criteria,
    Drop,
    Flag,
    Keep,
    Posting,
    RowFacts,
)
from app.services.scout_rules.text import fold, padded
from app.services.skipped_sites import host_of

# Pay that grows with commission, tips, OTE or a bonus: the total is unknown,
# so it never drops a job (a one-off sign-on or referral bonus doesn't count).
_VARIABLE_PAY = re.compile(
    r"\b(?:commissions?|tips?|gratuit\w*|ote|on[- ]target|incentives?|uncapped"
    r"|piece[- ]?rate|profit[- ]shar\w*"
    r"|(?<!sign-on )(?<!sign on )(?<!signon )(?<!signing )(?<!referral )"
    r"(?<!relocation )bonus(?:es)?)\b",
    re.IGNORECASE,
)
# A labeled place line: "Location: Remote", "Workplace type: Hybrid".
_PLACE_LINE = re.compile(
    r"(?:^|\n)[-*•\s]*(?:job\s+|work\s+)?(?:locations?|workplace(?:\s+type)?"
    r"|work\s+(?:type|model|arrangement|setting)|remote|arbeitsort|einsatzort"
    r"|lieu(?:\s+de\s+travail)?|ubicaci[oó]n|modalidad|lugar\s+de\s+trabajo)"
    r"\s*:\s*([^\n]{1,80})",
    re.IGNORECASE,
)


def _row(row: RowFacts | Mapping) -> RowFacts:
    return row if isinstance(row, RowFacts) else RowFacts.from_dict(row)


def as_posting(p: Posting | RowFacts | Mapping) -> Posting:
    if isinstance(p, Posting):
        return p
    if isinstance(p, RowFacts):
        return Posting(**{k: getattr(p, k) for k in RowFacts.__dataclass_fields__})
    return Posting.from_dict(p)


def _host(row: RowFacts) -> str | None:
    return host_of(row.url) or host_of(row.site)


def _skipped_site(row: RowFacts, criteria: Criteria) -> Drop | None:
    host = _host(row)
    if not host:
        return None
    for site in criteria.skipped_sites:
        skip = host_of(site)
        if skip and (host == skip or host.endswith(f".{skip}")):
            return Drop("skipped_site", f"On {skip}, a site you skip", {"site": skip})
    return None


def _excluded(row: RowFacts, criteria: Criteria) -> Drop | None:
    title = padded(row.title)
    for word in criteria.track.exclude:
        key = fold(word)
        if key and f" {key} " in title:
            return Drop(
                "excluded", f'Title has "{word}", a word you excluded', {"word": word}
            )
    return None


def _too_senior(row: RowFacts, criteria: Criteria) -> Drop | None:
    t = criteria.track
    read = levels.too_senior(
        row.title,
        t.levels,
        fine=t.fine_words,
        too_senior_words=t.too_senior_words,
        source_level=row.level,
    )
    if read is None:
        return None
    chosen = "–".join(level.title() for level in t.levels)
    why = f'Too senior: "{read.word}" is above the {chosen} levels you chose'
    if read.by_type:
        why = f'Too senior: "{read.word}" is a too-senior word for this résumé type'
    return Drop("too_senior", why, {"word": read.word, "tier": read.tier})


_CHOICE = re.compile(r"\bor\b", re.IGNORECASE)
# Remote as an option on an office job ("Austin, TX (Remote eligible)").
_REMOTE_MAYBE = re.compile(
    r"\b(eligible|optional|possible|flexible|available|allowed|considered"
    r"|negotiable|friendly)\b",
    re.IGNORECASE,
)
# A state or province code after a comma ("Portland, OR", "Tulsa, OK)"):
# never the word "or" or "ok". Case-sensitive on purpose.
_STATE_CODE = re.compile(r",\s*[A-Z]{2}(?=\s*[()\[\]\-–—|/;,]|\s*$|\s+\d)")
REMOTE_WHY = "It's remote; you want on-site or hybrid"


def _words(text: str) -> str:
    """The text with ", OR"-style state codes taken out, for the or/eligible
    checks."""
    return _STATE_CODE.sub(",", text or "")


def _remote_only(where: str, read) -> bool:
    """The row's own words say remote and nothing else: no choice ("Austin,
    TX or Remote") and no "remote eligible" (spec 054)."""
    words = _words(where)
    return (
        read.mode == place.REMOTE
        and not _CHOICE.search(words)
        and not _REMOTE_MAYBE.search(words)
    )


def _place(
    where: str, criteria: Criteria, text: str = "", is_remote: bool = False
) -> Drop | None:
    read = place.read_place(where, criteria.search_country)
    # An on-site-only search keeps no remote-only row, even one naming a town
    # ("Remote - Austin, TX"); remote as an option on an office job is kept.
    if criteria.remote == NO_REMOTE and _remote_only(where, read):
        return Drop("remote", REMOTE_WHY, {"place": where, "mode": read.mode})
    lines = mode_lines(text) if read.mode == place.UNKNOWN else ""
    # The row didn't say remote or on-site: the posting's text may, unless
    # it offers a choice ("Location: Remote or Austin office").
    if lines and not _CHOICE.search(_words(lines)):
        mode = place.read_place(lines).mode
        if mode != place.UNKNOWN:
            read = place.PlaceRead(mode, read.spots, read.regions, read.worldwide)
    if read.mode == place.UNKNOWN and is_remote and not place.names_a_mode(where):
        # The row names no mode at all, but the source itself marks it remote
        # (spec 054). Two modes that conflict ("Remote or Hybrid") stay unclear.
        read = place.PlaceRead(place.REMOTE, read.spots, read.regions, read.worldwide)
    fit = place.fits(read, criteria)
    if fit.ok is False:
        return Drop(
            fit.reason or "too_far", fit.why, {"place": where, "mode": read.mode}
        )
    return None


def place_drop(
    posting: Posting | RowFacts | Mapping, criteria: Criteria
) -> Drop | None:
    """The place and remote rule alone, on an opened posting."""
    p = as_posting(posting)
    return _place(p.place, criteria, p.text, p.is_remote)


def mode_lines(text: str) -> str:
    """The values of a posting's labeled place lines ("Location: Remote",
    "Workplace type: Hybrid"), joined. Prose never decides."""
    return " ; ".join(m.group(1).strip() for m in _PLACE_LINE.finditer(text or ""))


def _pay(text: str, criteria: Criteria, *, field: bool = True) -> Drop | None:
    if not criteria.min_pay or _VARIABLE_PAY.search(text or ""):
        # Base + commission, tips, OTE or a bonus: total pay is unknown.
        return None
    currency = criteria.pay_currency
    # Amounts with no currency are in the search country's (unknown: unclear).
    pays = pay.parse_pays(text, place.currency_of(criteria.search_country), field=field)
    # Several amounts: drop only when every one is clearly under.
    read = pay.all_under_minimum(pays, criteria.min_pay, currency)
    if read is None:
        return None
    top = pay.money(read.yearly_top or 0, read.currency)
    floor = pay.money(criteria.min_pay, currency)
    return Drop(
        "pay_too_low",
        f"Pays up to {top} a year, under your {floor} minimum",
        {
            "pay": read.text,
            "yearly_top": round(read.yearly_top or 0),
            "currency": read.currency,
            "minimum": criteria.min_pay,
        },
    )


def decide_row(row: RowFacts | Mapping, criteria: Criteria) -> Keep | Drop:
    """Keep or drop a results row before it's opened."""
    r = _row(row)
    for rule in (_skipped_site, _excluded, _too_senior):
        drop = rule(r, criteria)
        if drop is not None:
            return drop
    drop = _place(r.place, criteria, is_remote=r.is_remote)
    if drop is None and r.pay:
        drop = _pay(r.pay, criteria, field=True)
    return drop or Keep()


def decide_posting(
    posting: Posting | RowFacts | Mapping, criteria: Criteria
) -> Keep | Drop:
    """Keep or drop an opened posting, with its flags when kept."""
    p = as_posting(posting)
    for rule in (_skipped_site, _excluded, _too_senior):
        drop = rule(p, criteria)
        if drop is not None:
            return drop
    drop = _place(p.place, criteria, p.text, p.is_remote)
    if drop is None:
        # The row's pay, else the posting's labeled pay lines; never pay
        # mentioned elsewhere in the text.
        drop = _pay(p.pay or pay.pay_lines(p.text), criteria)
    return drop or Keep(flags=tuple(flags(p, criteria)))


def flags(posting: Posting | RowFacts | Mapping, criteria: Criteria) -> list[Flag]:
    """Soft notes on a kept job: years asked over the user's years."""
    p = as_posting(posting)
    out: list[Flag] = []
    have = criteria.track.years
    asked = years.read_years(p.text)
    if asked.years is not None and have is not None and asked.years > have:
        out.append(
            Flag(
                "years",
                f"Asks {asked.years}+ years; you have {have}",
                {"asked": asked.years, "have": have, "confidence": asked.confidence},
            )
        )
    return out


NOT_YOUR_KIND = "not_your_kind"
NOT_YOUR_KIND_WHY = "Not your kind of job: none of your titles or skills"
# A posting this long (characters) names its skills if it has any: shorter
# ones (a feed's summary) are never dropped for naming none.
JUDGE_TEXT = 600


class _Scored(Protocol):
    skill_hits: int | None
    off_kind: bool
    kind_words: bool


def not_your_kind(
    posting: Posting | RowFacts | Mapping, criteria: Criteria, scored: _Scored
) -> Drop | None:
    """Clearly another field's job (spec 082 R4): Inside Sales under an IT
    bot. Only a job the score already reads as not your kind (no title word
    in common, too few of your skills: a long shot, ``score.off_kind``) that
    names none of your skills in a posting long enough to judge, nor your
    kind of work in other words (``score.kind_words``: "RN license", "BLS"),
    is dropped.
    The rest stay as long shots, still listed, never in a badge."""
    p = as_posting(posting)
    if not scored.off_kind or scored.skill_hits != 0 or scored.kind_words:
        return None
    if len((p.text or "").strip()) < JUDGE_TEXT:
        return None
    return Drop(NOT_YOUR_KIND, NOT_YOUR_KIND_WHY, {"title": p.title, "skills": 0})
