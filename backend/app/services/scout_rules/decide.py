"""Keep or drop a job, with the reason (spec 046, FR-004 to FR-009).

``decide_row`` runs on what a results row or feed item shows, before the
posting is opened. ``decide_posting`` runs the same rules on an opened
posting, reading pay and remote/on-site from its full text when the row
didn't show them, and adds the soft flags. The rules, in order:

1. a site the user skips
2. a word the user excluded (whole words in the title)
3. too senior for the résumé type's levels
4. outside the area or the remote rule
5. pay clearly under the minimum (same currency only)

Repeats are not decided here: they need the user's saved jobs (the engine
checks them, PR B). Any rule that can't decide keeps the job.
"""

from __future__ import annotations

import re
from collections.abc import Mapping

from app.services.scout_rules import levels, pay, place, years
from app.services.scout_rules.facts import Criteria, Drop, Flag, Keep, Posting, RowFacts
from app.services.scout_rules.text import fold, padded
from app.services.skipped_sites import host_of

_NOT_REMOTE = re.compile(r"\b(?:not|no|non)[- ]?(?:an? )?(?:remote|hybrid)")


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


def _place(where: str, criteria: Criteria, text: str = "") -> Drop | None:
    read = place.read_place(where, criteria.search_country)
    if read.mode == place.UNKNOWN and text:
        # The row didn't say remote or on-site: the posting's text may.
        mode = place.read_place(mode_lines(text)).mode
        if mode != place.UNKNOWN:
            read = place.PlaceRead(mode, read.spots, read.regions, read.worldwide)
    fit = place.fits(read, criteria)
    if fit.ok is False:
        return Drop(
            fit.reason or "too_far", fit.why, {"place": where, "mode": read.mode}
        )
    return None


def mode_lines(text: str) -> str:
    """The short lines of a posting that say where the work is done
    ("Location: Remote", "Workplace type: Hybrid"); long prose is skipped so
    "we were remote-first once" never decides."""
    keep = []
    for line in text.splitlines():
        low = line.lower()
        if _NOT_REMOTE.search(low):
            continue
        if len(line) <= 80 and any(
            k in low
            for k in (
                "location",
                "workplace",
                "work type",
                "work model",
                "arbeitsort",
                "lieu",
                "ubicación",
                "ubicacion",
                "modalidad",
                "remote",
                "hybrid",
                "on-site",
                "onsite",
            )
        ):
            keep.append(line)
    return " ; ".join(keep)


def _pay(text: str, criteria: Criteria, *, field: bool) -> Drop | None:
    if not criteria.min_pay:
        return None
    currency = criteria.pay_currency
    # Amounts with no currency are in the search country's (unknown: unclear).
    read = pay.parse_pay(text, place.currency_of(criteria.search_country), field=field)
    if pay.under_minimum(read, criteria.min_pay, currency) is not True:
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
    drop = _place(r.place, criteria)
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
    drop = _place(p.place, criteria, p.text)
    if drop is None:
        drop = (
            _pay(p.pay, criteria, field=True)
            if p.pay
            else _pay(p.text, criteria, field=False)
        )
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
