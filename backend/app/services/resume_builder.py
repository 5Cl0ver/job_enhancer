"""A résumé for one job, built from the user's own pieces (spec 047 B).

``build`` takes the master résumé's pieces (``resume_blocks``) and a posting's
text and picks, without any AI:

- **bullets**: the ones that show the posting's skills first (matched skills
  weigh most, then words from the job title), each job capped by how recent it
  is, the whole kept within a page budget (two pages). The lowest-ranked
  bullets drop first; the newest jobs always keep their best bullet; a bullet
  that is the only one showing a matched skill drops last.
- **skills rows**: the same rows, matched items first. Items are only moved,
  never added, except the posting's skills the user said they **have** (spec
  047 C, ``skill_inventory``): those are added as items to one of their rows,
  never as a bullet or a row of their own.
- **summary**: the opener that shows the most of the posting's skills, when
  the master has several to pick from.
- **certifications**: kept when they name one of the posting's skills or name
  none at all; dropped when they name only other skills.

Facts (the header, job headers, schools, the work-authorization line) are
always in, word for word. The user's choices win: a piece they turned off in
their pieces stays off, and the builder's sheet can turn any bullet, opener or
certification on or off and change their order.

**Nothing is invented.** ``check_no_invention`` compares every line of the
result with the pieces: each must be a piece's own line, a section heading of
the master, or a skills row with the same label and the same items (plus,
only, skills the user said they have). A built résumé that fails is never
saved (``Invented``).

Pure: no database. The API (``api/v1/resume_builder.py``) loads the pieces
and saves the approved résumé with ``apply_resume.save_for_job``.
"""

import logging
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Protocol

from app.services import match
from app.services.apply_resume import check_layout, plain
from app.services.boost_rules import reword_ok
from app.services.resume_blocks import (
    ENTRIES,
    Piece,
    assemble,
    is_skills_line,
    ordered,
    section_type,
    tags_for,
)
from app.services.resume_pdf import (
    _label_row,
    _split_header,
    _strip_md,
    page_count,
    render_pdf,
)

logger = logging.getLogger(__name__)

PAGE_BUDGET = 2
#: Kinds the user can turn on or off and move in the builder's sheet.
CHOOSABLE = frozenset({"opener", "bullet", "cert"})
#: How many bullets a job keeps at most, newest job first; older ones keep the
#: last number.
ROLE_CAPS = (7, 5, 4, 3)
#: How many bullets a project keeps at most, first project first.
PROJECT_CAPS = (3, 2)
#: The newest jobs never lose all their bullets (only to the user's own off).
KEEP_ONE_FOR = 3
MAX_SHOWN_SKILLS = 4
#: What to do when there are skills to add and no skills row (spec 050 C).
NO_SKILLS_ROW = (
    "Your résumé has no skills line, so the skills you said you have can't be "
    "added. Add a line like “Skills: Excel, Customer service” to your master "
    "résumé, upload it again in Me → Résumés, then build this one again."
)
_WORD = re.compile(r"[a-z][a-z0-9+#]*(?:[.-][a-z0-9+#]+)*")
_ITEM_SPLIT = re.compile(r",(?![^()]*\))")
#: How a skills row may separate its items, most common first.
_SEPS = (",", ";", "|", "•", "·")
_TITLE_STOP = frozenset(
    {"senior", "junior", "lead", "level", "with", "from", "remote", "hybrid", "team"}
)


class PieceIn(Protocol):
    """A stored piece (``ResumeBlock``) or a ``resume_blocks.Piece``."""

    kind: str
    text: str
    section: str
    prefix: str
    role_ref: str | None
    position: int
    text_hash: str
    locked: bool
    tags: list


class Invented(ValueError):
    """A built résumé has a line that isn't the user's own."""


@dataclass
class Choices:
    """What the user chose in the sheet: on/off per piece (by ``text_hash``)
    and an order for the pieces they moved. Empty = the builder picks."""

    on: dict[str, bool] = field(default_factory=dict)
    order: list[str] = field(default_factory=list)
    #: Skills the user has that they don't want added to this résumé.
    skills_off: list[str] = field(default_factory=list)
    #: Bullets reworded for this résumé only (Smart boost, spec 049 J), by
    #: ``text_hash``: the piece itself never changes. Each must pass the
    #: no-new-facts check again here, or the user's own words are used.
    reworded: dict[str, str] = field(default_factory=dict)


@dataclass
class Pick:
    """One piece as the builder used it."""

    hash: str
    kind: str
    text: str  # as it appears in the result (a skills row's items reordered)
    group: str  # the pieces that can trade places (one job's bullets…)
    on: bool
    choosable: bool
    reason: str
    skills: list[str] = field(default_factory=list)  # as the piece writes them
    score: float = 0.0
    user_set: bool = False
    reworded: bool = False


@dataclass
class Group:
    key: str
    title: str


@dataclass
class Built:
    markdown: str
    picks: list[Pick]
    groups: list[Group]
    before: match.MatchResult
    after: match.MatchResult
    pages: int
    #: Why the result can't be saved yet, in plain words (too short…), or "".
    layout_problem: str = ""
    notes: list[str] = field(default_factory=list)
    #: Skills the user has, added to a skills row: (skill, as written).
    added: list[tuple[str, str]] = field(default_factory=list)
    #: Skills the user has that this posting asks for, left out by them.
    left_out: list[tuple[str, str]] = field(default_factory=list)
    #: The user has skills to add but the résumé has no skills row to add
    #: them to (spec 050 C: the sheet says what to do).
    no_skills_row: bool = False

    @property
    def pdf(self) -> bytes:
        return render_pdf(self.markdown)


# --------------------------------------------------------------------------- #
# The no-invention check
# --------------------------------------------------------------------------- #
def _items(items: str, sep: str = ",") -> list[str]:
    """A row's items: split at ``sep`` (commas never inside brackets), with a
    sentence's closing period left off."""
    parts = _ITEM_SPLIT.split(items) if sep == "," else items.split(sep)
    return [i.strip().rstrip(".").strip() for i in parts if i.strip(" .")]


def _row_parts(text: str) -> tuple[str, str, str] | None:
    """(label, items, separator) of a skills row's text: "**Tools:** a, b",
    "Skills: a, b" or an unlabeled "a, b" (label ""). None when empty."""
    if (row := _label_row(text)) or (row := is_skills_line(text)):
        label, items = row
    else:
        label, items = "", text.strip()
    if not items.strip(" ."):
        return None
    return label, items, next((c for c in _SEPS if c in items), ",")


def _row_items(text: str) -> list[str]:
    row = _row_parts(text)
    return _items(row[1], row[2]) if row else []


def _row_key(line: str) -> tuple[str, str, tuple[str, ...]] | None:
    """(prefix, label, sorted items) of a skills row line, else None."""
    prefix = "- " if line.startswith("- ") else ""
    row = _row_parts(line[len(prefix) :])
    if row is None:
        return None
    label, items, sep = row
    return prefix, label, tuple(sorted(Counter(_items(items, sep)).elements()))


def is_row(p: PieceIn) -> bool:
    """A piece that is one of the user's skills rows: read as one, or (pieces
    read before such rows were known) a line of a skills section, or a
    "Skills: a, b" line outside the jobs and projects. A line under a job or
    project ("- Technologies: React") is that job's, never a place to add
    skills the user has: they would read as used at that employer."""
    stype = section_type(p.section)
    if p.role_ref or stype in ("work", "projects"):
        return False
    if p.kind == "skills_row":
        return True
    if p.kind not in ("line", "bullet"):
        return False
    return stype == "skills" or bool(is_skills_line(p.text))


def _grown(text: str, extra: Sequence[str]) -> str:
    """A row's text with ``extra`` items added at the end, the row's way."""
    row = _row_parts(text)
    sep = row[2] if row else ","
    joint = f"{sep} " if sep in (",", ";") else f" {sep} "
    return f"{text.rstrip().rstrip('.')}{joint}{joint.join(extra)}"


def _have_names(have: Iterable[str]) -> dict[str, str]:
    """Every name a "have it" skill goes by, casefolded → the skill."""
    out: dict[str, str] = {}
    for h in have:
        skill = h.lower().strip()
        for n in match.names_of(skill):
            out.setdefault(n.casefold(), skill)
    return out


def _row_with_extras(
    key: tuple[str, str, tuple[str, ...]],
    rows: set[tuple[str, str, tuple[str, ...]]],
    allowed: dict[str, str],
) -> list[str] | None:
    """The skills added to one of the user's rows when ``key`` is that row
    (same prefix, same label, every item still there) plus only skills the
    user said they have, each once and not already in the row. Else None."""
    prefix, label, items = key
    out = Counter(items)
    for p, lab, own in rows:
        if (p, lab) != (prefix, label):
            continue
        mine = Counter(own)
        if mine - out:  # one of the row's own items is gone or changed
            continue
        names = [e.casefold() for e in (out - mine).elements()]
        if not names or any(n not in allowed for n in names):
            continue
        skills = [allowed[n] for n in names]
        if len(set(skills)) != len(skills) or {i.casefold() for i in own} & set(names):
            continue
        return skills
    return None


def check_no_invention(
    markdown: str,
    pieces: Iterable[PieceIn],
    have: Iterable[str] = (),
    reworded: dict[str, str] | None = None,
) -> None:
    """Raise ``Invented`` unless every line of ``markdown`` is the user's own:
    a piece's line (prefix and text), a line of the header, a ``## `` heading
    of one of the pieces' sections, or a skills row with the same label and
    items as one of theirs. Every locked fact must be there, unchanged.

    ``have`` is the skills the user said they have (spec 047 C): those, and
    only those, may also appear as extra items in one of their own skills
    rows (same label, every one of the row's items kept), each at most once in
    the whole résumé. Never as a line of their own.

    ``reworded`` (by ``text_hash``) is the bullets the user accepted a
    rewording of for this résumé (already checked for new facts): exactly
    that line is accepted for that bullet, nothing else."""
    allowed = _have_names(have)
    added: list[str] = []
    lines: set[str] = set()
    rows: set[tuple[str, str, tuple[str, ...]]] = set()
    facts: list[str] = []
    for p in pieces:
        if p.kind == "header":
            own = [ln.rstrip() for ln in p.text.splitlines()]
            lines.update(own)
            facts.extend(ln for ln in own if ln.strip())
            continue
        line = f"{p.prefix}{p.text}".rstrip()
        lines.add(line)
        if reworded and p.text_hash in reworded and not p.locked:
            lines.add(f"{p.prefix}{reworded[p.text_hash]}".rstrip())
        if p.section:
            lines.add(f"## {p.section}")
        if is_row(p) and (key := _row_key(line)):
            rows.add(key)
        if p.locked:
            facts.append(line)
    out = [ln.rstrip() for ln in markdown.splitlines()]
    for ln in out:
        if not ln.strip() or ln in lines:
            continue
        key = _row_key(ln)
        if key is not None and key in rows:
            continue
        extra = _row_with_extras(key, rows, allowed) if key and allowed else None
        if extra is None:
            raise Invented("A line in the built résumé isn't one of your pieces.")
        added.extend(extra)
    if len(added) != len(set(added)):
        raise Invented("A skill you have was added more than once.")
    seen = Counter(out)
    for fact, n in Counter(facts).items():
        if seen[fact] < n:
            raise Invented("A fact from your résumé is missing or changed.")


# --------------------------------------------------------------------------- #
# Ranking
# --------------------------------------------------------------------------- #
def _title_words(title: str) -> set[str]:
    return {
        w for w in _WORD.findall(title.lower()) if len(w) >= 4 and w not in _TITLE_STOP
    }


def _hits(p: PieceIn, keywords: Sequence[str]) -> list[str]:
    """The posting's skills this piece shows: named in its text or tagged."""
    tags = {str(t).lower() for t in (p.tags or [])}
    return [k for k in keywords if k in tags or match.mentions(p.text, k)]


def _shown(p: PieceIn, hits: Sequence[str]) -> list[str]:
    """The skills as the piece writes them ("Active Directory", not the word
    list's "active directory")."""
    out: list[str] = []
    for k in hits:
        written = match.written_as(_strip_md(p.text), k) or k
        if written.lower() not in {o.lower() for o in out}:
            out.append(written)
    return out[:MAX_SHOWN_SKILLS]


def _reorder_row(text: str, matched: Sequence[str]) -> str:
    """A skills row with the posting's skills first; the same items."""
    row = _label_row(text)
    if row is None or not matched:
        return text
    label, items = row
    parts = _items(items)
    first = [i for i in parts if any(match.mentions(i, k) for k in matched)]
    rest = [i for i in parts if i not in first]
    if first + rest == parts:
        return text
    return f"**{label}:** {', '.join(first + rest)}"


def _clusters(pieces: list[PieceIn]) -> list[tuple[str, list[int]]]:
    """Runs of choosable pieces side by side with the same parent: (key,
    indexes). A sub-heading ("### Cloud") starts a new run."""
    out: list[tuple[str, list[int]]] = []
    prev: tuple | None = None
    for i, p in enumerate(pieces):
        if p.kind in CHOOSABLE:
            key = (p.section, p.role_ref, p.kind)
            if key == prev:
                out[-1][1].append(i)
            else:
                out.append((f"g{len(out)}", [i]))
            prev = key
        else:
            prev = None
    return out


def _group_title(pieces: list[PieceIn], idx: list[int]) -> str:
    first = pieces[idx[0]]
    if first.kind == "opener":
        return "Summary"
    if first.kind == "cert":
        return first.section.title() or "Certifications"
    parts: list[str] = []
    for p in reversed(pieces[: idx[0]]):
        if p.kind == "group" and not parts and p.role_ref == first.role_ref:
            parts.append(_strip_md(p.text))
        if p.text_hash == first.role_ref:
            head = _split_header(p.text)  # the job without its dates
            parts.insert(
                0,
                " · ".join(_strip_md(x) for x in head[0][:2])
                if head
                else _strip_md(p.text),
            )
            break
    return " · ".join(parts) or first.section.title()


# --------------------------------------------------------------------------- #
# Building
# --------------------------------------------------------------------------- #
def _assemble(pieces: list[PieceIn], on: dict[str, bool], texts: dict[str, str]):
    out = []
    for i, p in enumerate(pieces):
        if not on[p.text_hash]:
            continue
        out.append(
            Piece(
                kind=p.kind,
                text=texts.get(p.text_hash, p.text),
                section=p.section,
                prefix=p.prefix,
                role_ref=p.role_ref,
                position=i,
                text_hash=p.text_hash,
            )
        )
    return assemble(out)


def _groups_follow(pieces: list[PieceIn], on: dict[str, bool]) -> None:
    """A sub-heading is in when one of its bullets is."""
    for i, p in enumerate(pieces):
        if p.kind != "group":
            continue
        kids = []
        for q in pieces[i + 1 :]:
            if q.kind == "group" or q.role_ref != p.role_ref or q.kind in ENTRIES:
                break
            kids.append(q)
        on[p.text_hash] = any(on[q.text_hash] for q in kids) if kids else True


def _add_have(
    final: list[PieceIn],
    on: dict[str, bool],
    texts: dict[str, str],
    hits: dict[str, list[str]],
    before: match.MatchResult,
    posting: str,
    have: Sequence[str],
    choices: Choices,
) -> tuple[list[tuple[str, str]] | None, list[tuple[str, str]]]:
    """Add the posting's missing skills the user said they have to one skills
    row (the one showing the most of the posting's skills, else the first),
    as items only, written as the posting writes them. Returns (added,
    left out by the user); added is None when there is no row to add to."""
    names = _have_names(have)
    off = {s.lower().strip() for s in choices.skills_off}
    wanted: list[tuple[str, str]] = []
    left_out: list[tuple[str, str]] = []
    for k in before.missing:
        if not any(n.casefold() in names for n in match.names_of(k)):
            continue
        written = match.written_as(posting or "", k) or k
        (left_out if k in off else wanted).append((k, written))
    if not wanted:
        return [], left_out
    rows = [p for p in final if is_row(p) and on[p.text_hash] and _row_items(p.text)]
    if not rows:
        return None, left_out

    def fit(p: PieceIn) -> tuple:
        """A real list over one-skill lines; of the lists, the one showing the
        most of the posting's skills (then the first); of one-skill lines,
        the last (the list grows at its end)."""
        i, many = final.index(p), len(_row_items(p.text)) > 1
        shows = len(hits.get(p.text_hash, [])) if many else 0
        return many, shows, -i if many else i

    target = max(rows, key=fit)
    grown = _grown(texts.get(target.text_hash, target.text), [w for _, w in wanted])
    texts[target.text_hash] = _reorder_row(
        grown, [*before.matched, *(k for k, _ in wanted)]
    )
    return wanted, left_out


def _reworded(
    pieces: Sequence[PieceIn],
    choices: Choices,
    resume_text: str,
    posting: str,
    title: str,
    company: str,
    notes: list[str],
) -> dict[str, str]:
    """The rewordings the user accepted that still pass the no-new-facts
    check: only for their own unlocked bullets. One that doesn't pass is
    left out (their own words are used) and a note says so."""
    by_hash = {p.text_hash: p for p in pieces}
    out: dict[str, str] = {}
    dropped = 0
    for h, text in (choices.reworded or {}).items():
        p = by_hash.get(h)
        text = " ".join(str(text or "").split())
        if p is None or p.kind != "bullet" or p.locked or not text:
            continue
        if reword_ok(
            p.text, text, resume_text, posting=posting, title=title, company=company
        ):
            out[h] = text
        else:
            dropped += 1
    if dropped:
        notes.append("A reworded line added something new, so your own words are used.")
    return out


def build(
    blocks: Iterable[PieceIn],
    posting: str,
    *,
    title: str = "",
    choices: Choices | None = None,
    budget: int = PAGE_BUDGET,
    have: Sequence[str] = (),
    company: str = "",
) -> Built:
    """The built résumé for ``posting``. See the module's notes. ``have`` is
    the skills the user said they have (spec 047 C): the posting's skills
    among them are added as items to the best-fitting skills row."""
    choices = choices or Choices()
    pieces: list[PieceIn] = [
        p for p in ordered(blocks) if getattr(p, "in_master", True) is not False
    ]
    full = _assemble(pieces, {p.text_hash: True for p in pieces}, {})
    before = match.match_resume(plain(full), posting or "")
    keywords = match.extract_keywords(posting or "")
    matched = before.matched
    words = _title_words(title)
    notes: list[str] = []
    if not keywords:
        notes.append("This posting names no skills we know, so your order is kept.")

    # What each piece shows, and how it ranks.
    hits: dict[str, list[str]] = {}
    score: dict[str, float] = {}
    for p in pieces:
        if p.kind in CHOOSABLE or is_row(p):
            hits[p.text_hash] = _hits(p, matched)
            overlap = len(words & set(_WORD.findall(p.text.lower())))
            score[p.text_hash] = 10 * len(hits[p.text_hash]) + 3 * overlap

    # The jobs, newest first (a résumé lists them that way). Projects are
    # ranked on their own: never a "newest job", capped shorter.
    roles = [p.text_hash for p in pieces if p.kind == "role"]
    recency = {h: i for i, h in enumerate(roles)}
    projects = [p.text_hash for p in pieces if p.kind == "project"]
    project_rank = {h: i for i, h in enumerate(projects)}

    on: dict[str, bool] = {}
    reason: dict[str, str] = {}
    user_set: dict[str, bool] = {}
    for p in pieces:
        h = p.text_hash
        if p.kind not in CHOOSABLE or p.locked:
            # Facts are always in; other lines unless turned off in the pieces.
            on[h] = (
                p.kind == "header"
                or p.locked
                or getattr(p, "default_on", True) is not False
            )
            continue
        if h in choices.on:
            on[h], user_set[h] = bool(choices.on[h]), True
            reason[h] = "You turned it on." if on[h] else "You turned it off."
        elif getattr(p, "default_on", True) is False:
            on[h], reason[h] = False, "Off in your résumé pieces."
        else:
            on[h], reason[h] = True, ""

    clusters = _clusters(pieces)
    free = lambda h: not user_set.get(h) and reason.get(h) == ""  # noqa: E731

    # Summary: the one opener that fits best, when there are several to pick
    # from (a summary written as a list keeps its lines).
    for _, idx in clusters:
        ps = [pieces[i] for i in idx]
        if ps[0].kind != "opener" or len(ps) < 2 or any(p.prefix for p in ps):
            continue
        cands = [p for p in ps if free(p.text_hash)]
        if not cands or any(on[p.text_hash] for p in ps if user_set.get(p.text_hash)):
            continue
        best = max(cands, key=lambda p: (score[p.text_hash], -ps.index(p)))
        for p in cands:
            if p is not best:
                on[p.text_hash] = False
                reason[p.text_hash] = "Another opener fits this job better."

    # Certifications that name only other skills.
    for p in pieces:
        h = p.text_hash
        if p.kind == "cert" and free(h) and keywords:
            tags = [str(t).lower() for t in (p.tags or [])] or tags_for(p.text)
            if tags and not hits[h] and not any(t in keywords for t in tags):
                on[h], reason[h] = False, "Not about this job."

    # Bullets: each job keeps its best few, newest jobs more.
    by_role: dict[str | None, list[PieceIn]] = {}
    for p in pieces:
        if p.kind == "bullet" and not p.locked:
            by_role.setdefault(p.role_ref, []).append(p)
    for ref, ps in by_role.items():
        if ref in recency:
            cap = ROLE_CAPS[min(recency[ref], len(ROLE_CAPS) - 1)]
        elif ref in project_rank:
            cap = PROJECT_CAPS[min(project_rank[ref], len(PROJECT_CAPS) - 1)]
        else:
            continue
        ranked = sorted(
            (p for p in ps if free(p.text_hash)),
            key=lambda p: -score[p.text_hash],
        )
        taken = sum(1 for p in ps if user_set.get(p.text_hash) and on[p.text_hash])
        for p in ranked:
            if taken < cap:
                taken += 1
            else:
                on[p.text_hash] = False
                reason[p.text_hash] = (
                    "Less about this job than your other lines here."
                    if keywords
                    else "Left out to keep this job short."
                )

    # Order: the user's, else the most relevant first (ties keep yours).
    where = {h: i for i, h in enumerate(choices.order)}
    final = list(pieces)
    for _, idx in clusters:
        ps = [pieces[i] for i in idx]
        if any(p.text_hash in where for p in ps):
            ps.sort(key=lambda p: where.get(p.text_hash, len(where)))
        elif keywords:
            ps.sort(key=lambda p: -score[p.text_hash])
        for i, p in zip(idx, ps, strict=True):
            final[i] = p

    texts = {p.text_hash: _reorder_row(p.text, matched) for p in final if is_row(p)}
    reworded = _reworded(pieces, choices, plain(full), posting, title, company, notes)
    texts.update(reworded)
    added, left_out = _add_have(final, on, texts, hits, before, posting, have, choices)
    no_skills_row = added is None
    if added is None:
        added = []
        notes.append(NO_SKILLS_ROW)

    # The page budget: drop the lowest-ranked free bullets until it fits.
    def carriers(h: str) -> bool:
        """The only piece in that shows one of its matched skills."""
        return any(
            not any(on[o] and k in hits.get(o, []) for o in hits if o != h)
            for k in hits.get(h, [])
        )

    keep_one: set[str] = set()
    for ref, ps in by_role.items():
        if recency.get(ref, KEEP_ONE_FOR) < KEEP_ONE_FOR:
            best = [p for p in ps if on[p.text_hash]]
            if best:
                keep_one.add(max(best, key=lambda p: score[p.text_hash]).text_hash)
    drops = [
        p.text_hash
        for p in final
        if p.kind == "bullet"
        and free(p.text_hash)
        and on[p.text_hash]
        and p.text_hash not in keep_one
    ]
    drops.sort(
        key=lambda h: (
            carriers(h),
            score[h],
            -recency.get(next(p.role_ref for p in pieces if p.text_hash == h), 99),
        )
    )

    def md_with(n: int) -> str:
        trial = dict(on)
        for h in drops[:n]:
            trial[h] = False
        _groups_follow(final, trial)
        return _assemble(final, trial, texts)

    _groups_follow(final, on)
    md = _assemble(final, on, texts)
    pages = page_count(md)
    if pages > budget and drops:
        lo, hi = 1, len(drops)
        while lo < hi:  # the fewest drops that fit
            mid = (lo + hi) // 2
            if page_count(md_with(mid)) <= budget:
                hi = mid
            else:
                lo = mid + 1
        for h in drops[:lo]:
            on[h], reason[h] = False, f"Left out to keep it to {budget} pages."
        _groups_follow(final, on)
        md = _assemble(final, on, texts)
        pages = page_count(md)
        if pages > budget:
            notes.append(f"It's still over {budget} pages. Turn off a few lines.")

    # Never lower the match: a matched skill only a left-out piece showed
    # brings that piece back (the builder's picks only, never the user's).
    after = match.match_resume(plain(md), posting or "")
    lost = [k for k in before.matched if k not in after.matched]
    if lost:
        for k in lost:
            back = [
                p
                for p in final
                if not on[p.text_hash]
                and k in hits.get(p.text_hash, [])
                and not user_set.get(p.text_hash)
                and getattr(p, "default_on", True) is not False
            ]
            if back:
                h = max(back, key=lambda p: score[p.text_hash]).text_hash
                on[h] = True
                reason[h] = ""
        _groups_follow(final, on)
        md = _assemble(final, on, texts)
        after = match.match_resume(plain(md), posting or "")
        pages = page_count(md)

    check_no_invention(md, pieces, have=[k for k, _ in added], reworded=reworded)
    try:
        check_layout(md)
        problem = ""
    except ValueError as exc:
        problem = str(exc)

    picks: list[Pick] = []
    keys = {}
    groups: list[Group] = []
    for key, idx in clusters:
        groups.append(Group(key=key, title=_group_title(pieces, idx)))
        for i in idx:
            keys[pieces[i].text_hash] = key
    for p in final:
        h = p.text_hash
        shown = _shown(p, hits.get(h, []))
        why = reason.get(h, "")
        if on[h] and not why:
            if shown:
                why = f"Picked: shows {', '.join(shown)}."
            elif p.kind == "bullet" and h in keep_one:
                why = "Kept: one of your newest jobs."
            else:
                why = "Fits the page."
        picks.append(
            Pick(
                hash=h,
                kind=p.kind,
                text=texts.get(h, p.text),
                group=keys.get(h, ""),
                on=on[h],
                choosable=p.kind in CHOOSABLE and not p.locked,
                reason=why if p.kind in CHOOSABLE and not p.locked else "",
                skills=shown,
                score=score.get(h, 0.0),
                user_set=bool(user_set.get(h)),
                reworded=h in reworded,
            )
        )
    logger.info(
        "resume built: pieces=%d on=%d pages=%d score %d -> %d",
        len(pieces),
        sum(on.values()),
        pages,
        before.score,
        after.score,
    )
    return Built(
        markdown=md,
        picks=picks,
        groups=groups,
        before=before,
        after=after,
        pages=pages,
        layout_problem=problem,
        notes=notes,
        added=added,
        left_out=left_out,
        no_skills_row=no_skills_row,
    )


def file_name(person: str, job_title: str) -> str:
    """ "Jordan Vale - Platform Engineer Résumé.pdf": the person (when known)
    and the job's title, safe for a file name."""
    clean = lambda s: re.sub(r"[^\w .'&()-]+", "", s or "").strip()  # noqa: E731
    who, what = clean(person)[:80], " ".join(clean(job_title).split())[:80]
    name = f"{what} Résumé" if what else "Résumé"
    return f"{who} - {name}.pdf" if who else f"{name}.pdf"
