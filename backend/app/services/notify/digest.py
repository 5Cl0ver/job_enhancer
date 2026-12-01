"""The morning summary's words (spec 046 E, FR-030). Pure: no database.

One ``Digest`` feeds every channel — the in-app "Today" card, the push note
and the email — so they always say the same thing: the top 3 new jobs with
their reasons, the counts, and anything that needs the user.
"""

from __future__ import annotations

import html
from dataclasses import dataclass, field

TOP = 3
MAX_WHY = 3
# Reasons that count against a job: shown as a minus, never as a plus.
_MINUS = (
    "doesn't",
    "above yours",
    "under your",
    "none of your",
    "asks ",
)


@dataclass(frozen=True)
class TopJob:
    id: str
    title: str
    company: str
    fit: int
    band: str
    source: str
    why: tuple[str, ...] = ()
    # For the Today card's in-place detail (spec 050): look before acting.
    url: str = ""
    location: str | None = None
    ai_note: str | None = None
    reasons: tuple[tuple[str, bool], ...] = ()


@dataclass(frozen=True)
class Digest:
    new: int = 0
    great: int = 0
    filtered: int = 0
    # Plain words per site that waits on the user ("Indeed wants you to
    # confirm it's you").
    needs_you: tuple[str, ...] = ()
    top: tuple[TopJob, ...] = field(default_factory=tuple)

    @property
    def has_news(self) -> bool:
        return self.new > 0 or bool(self.needs_you)


def why_chips(why_fit: str | None, limit: int = MAX_WHY) -> tuple[str, ...]:
    """The good reasons first ("Title matches IT Support", "Has 6 of 8 key
    skills"), from a finding's ``why_fit`` ("a; b; c")."""
    parts = [p.strip() for p in (why_fit or "").split(";") if p.strip()]
    plus = [p for p in parts if not any(m in p.lower() for m in _MINUS)]
    return tuple(plus[:limit])


def all_reasons(why_fit: str | None) -> tuple[tuple[str, bool], ...]:
    """Every reason, good and not, as ``(text, plus)``: the job's detail
    shows them all, not just the top chips."""
    parts = [p.strip() for p in (why_fit or "").split(";") if p.strip()]
    return tuple((p, not any(m in p.lower() for m in _MINUS)) for p in parts)


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def headline(d: Digest) -> str:
    """The subject line / push title."""
    bits = []
    if d.great:
        bits.append(_plural(d.great, "great job"))
    if d.new:
        bits.append(f"{d.new} new")
    n = len(d.needs_you)
    if n:
        bits.append(f"{_plural(n, 'thing')} {'needs' if n == 1 else 'need'} you")
    return " · ".join(bits) if bits else "Nothing new today"


def counts_line(d: Digest) -> str:
    out = f"{d.new} new, {d.great} great"
    if d.filtered:
        out += f", {d.filtered} filtered out"
    return out + "."


def push_note(d: Digest, app_url: str) -> dict:
    """The push note: a title, one or two short lines, and where a tap goes."""
    lines = []
    if d.top:
        best = d.top[0]
        lines.append(f"Top: {best.title} at {best.company} ({best.fit}/10)")
    if d.needs_you:
        lines.append(d.needs_you[0])
    return {
        "title": headline(d),
        "body": "\n".join(lines) or counts_line(d),
        "url": f"{app_url.rstrip('/')}/find/results?status=new",
        "tag": "morning-summary",
    }


def text(
    d: Digest,
    *,
    app_url: str,
    keep_links: dict[str, str],
    unsubscribe_url: str | None,
) -> str:
    app = app_url.rstrip("/")
    out = [headline(d), "", counts_line(d), ""]
    for i, job in enumerate(d.top, 1):
        out.append(f"{i}. {job.title} — {job.company} ({job.fit}/10)")
        for why in job.why:
            out.append(f"   + {why}")
        if job.id in keep_links:
            out.append(f"   Keep it: {keep_links[job.id]}")
        out.append("")
    for need in d.needs_you:
        out.append(f"Needs you: {need}")
    if d.needs_you:
        out.append("")
    out.append(f"See everything: {app}/find/results?status=new")
    out.append("I never apply and never sneak past a site.")
    if unsubscribe_url:
        out += ["", f"Stop these emails: {unsubscribe_url}"]
    return "\n".join(out)


def html_body(
    d: Digest,
    *,
    app_url: str,
    keep_links: dict[str, str],
    unsubscribe_url: str | None,
) -> str:
    e = html.escape
    app = e(app_url.rstrip("/"))
    rows = []
    for job in d.top:
        whys = "".join(
            f'<li style="color:#047857;margin:2px 0">+ {e(w)}</li>' for w in job.why
        )
        keep = (
            f'<a href="{e(keep_links[job.id])}" style="display:inline-block;'
            "margin-top:6px;padding:6px 12px;border-radius:6px;background:#111827;"
            'color:#fff;text-decoration:none;font-size:14px">Keep</a>'
            if job.id in keep_links
            else ""
        )
        rows.append(
            '<div style="border:1px solid #e5e7eb;border-radius:10px;padding:12px;'
            'margin:10px 0">'
            f'<div style="font-weight:600">{e(job.title)}</div>'
            f'<div style="color:#6b7280">{e(job.company)} · {job.fit}/10</div>'
            f'<ul style="list-style:none;padding:0;margin:6px 0 0">{whys}</ul>'
            f"{keep}</div>"
        )
    needs = "".join(
        f'<p style="color:#b45309;margin:6px 0">Needs you: {e(n)}</p>'
        for n in d.needs_you
    )
    unsub = (
        f'<p style="color:#9ca3af;font-size:12px;margin-top:24px">'
        f'<a href="{e(unsubscribe_url)}" style="color:#9ca3af">Stop these emails</a>'
        "</p>"
        if unsubscribe_url
        else ""
    )
    return (
        '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;'
        'max-width:520px;margin:0 auto;color:#111827">'
        f'<h1 style="font-size:20px;margin:0 0 4px">{e(headline(d))}</h1>'
        f'<p style="color:#6b7280;margin:0 0 8px">{e(counts_line(d))}</p>'
        f"{''.join(rows)}{needs}"
        f'<p><a href="{app}/find/results?status=new" style="color:#2563eb">'
        "See everything</a></p>"
        '<p style="color:#6b7280;font-size:13px">I never apply and never sneak '
        "past a site.</p>"
        f"{unsub}</div>"
    )
