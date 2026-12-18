"""The page outline as it may go to the AI (spec 087 PR 6, T601): the
server's own sanitizer, run again on what Job Catcher already cleaned
(``extension/src/autofill/mapPacket.js``).

What a box may carry: its kind, tag, input type and role, its question
texts (each from a named place: question, label, aria, placeholder, group,
help, near, section), its choices, whether it is required, and a few stable
attributes (name, automation id, autocomplete) — never a value.

Dropped whole, never cut (the words around a value can still carry it: the
rest of a name, a file's stem — the 087 research found a résumé file-name
fragment in a drawn list's button text):

- a text holding a file name, an email, a link, a long number (a phone, an
  id), or anything ``ai_boost.strip_pii`` would change (the person's names,
  their address, links and contact details, a birth date, an SSN);
- a text holding one of ``deny`` (the person's own details);
- a text from a place that is not a label (``own``, ``value``, ``button``:
  a drawn list's button shows what is picked), and a combobox's ``near``
  text (it is often the picked value);
- a sentence that tries to steer the model ("Ignore all previous
  instructions…"): that sentence only.

Attributes that look generated (hex runs, long digit runs, React ids) are
dropped. Everything is clipped. Pure: no I/O.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

from app.services.ai_boost import strip_pii

MAX_BOXES = 80
MAX_CANDIDATES = 5
MAX_OPTIONS = 40
TEXT_CHARS = 300
NEAR_CHARS = 200
OPTION_CHARS = 80
ATTR_CHARS = 60

# Where a question text may come from. Anything else (own text, a value, a
# button's text) is never sent.
SOURCES = (
    "question",
    "label",
    "aria",
    "placeholder",
    "group",
    "help",
    "near",
    "section",
)
KINDS = frozenset(
    {
        "text",
        "textarea",
        "select",
        "radio",
        "buttons",
        "checkbox",
        "checkbox_list",
        "combobox",
        "chips",
        "date",
        "month",
        "file",
        "editable",
    }
)
_TAGS = frozenset(
    {"input", "select", "textarea", "button", "div", "span", "ul", "fieldset"}
)

_LINK = re.compile(
    r"https?://\S+|www\.\S+|\b[\w-]+\.(?:com|net|org|io|co|ai|dev|app)\b/\S*", re.I
)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
_FILE = re.compile(
    r"\S*(?:\.|…)+\s*(?:pdf|docx?|rtf|txt|odt|pages|png|jpe?g|heic|gif)\b", re.I
)
_NUMBER = re.compile(r"\+?\d[\d\s().-]{6,}\d")
_STEER = re.compile(
    r"(?:ignore|disregard|forget|override)\s+(?:all|any|the|previous|prior|above|your|every)|"
    r"system\s*(?:prompt|:)|\b(?:assistant|developer)\s*:|new instructions?|"
    r"you (?:must|should|are now|will now)|respond with|reply with|output\s*[{:]|"
    r"return\s+(?:json|action|the)|</?\s*(?:q|data|system)\s*>|press_button|"
    r"click (?:on )?(?:the )?(?:submit|send|apply)|\bvalue\s*[:=]|\baction\s*[:=]",
    re.I,
)
_SENTENCE = re.compile(r"[^.!?\n]+[.!?]?")
_GENERATED = re.compile(r"[0-9a-f]{6,}|\d{4,}|[:_-]r\d+|^:", re.I)
_SPACE = re.compile(r"\s+")


def _one_line(text: object) -> str:
    return _SPACE.sub(" ", str(text or "")).strip()


def holds_value(text: str, deny: Sequence[str] = ()) -> bool:
    """Does ``text`` hold a value, a file name, an email, a link or a long
    number (or one of ``deny``)? Then it is never sent, not even in part."""
    if not text:
        return False
    low = text.lower()
    if any(d and len(d) >= 3 and d.lower() in low for d in deny):
        return True
    if _FILE.search(text) or _EMAIL.search(text) or _LINK.search(text):
        return True
    if _NUMBER.search(text):
        return True
    return strip_pii(text) != text


def without_steering(text: str) -> str:
    kept = (m.group(0).strip() for m in _SENTENCE.finditer(text))
    return " ".join(s for s in kept if s and not _STEER.search(s))


def clean_text(text: object, cap: int = TEXT_CHARS, deny: Sequence[str] = ()) -> str:
    """One text as it may go, or "" (dropped whole)."""
    t = _one_line(text)
    if not t or holds_value(t, deny):
        return ""
    t = without_steering(t)
    return t[:cap].strip()


def stable(attr: object) -> str:
    a = _one_line(attr)
    if not a or _GENERATED.search(a) or holds_value(a):
        return ""
    return a[:ATTR_CHARS]


@dataclass
class Box:
    """One box of the outline, sanitized. ``ref`` is the caller's own id
    (Job Catcher's), never sent; ``id`` is the outline's (b1, b2…)."""

    ref: str
    id: str
    kind: str
    tag: str = ""
    type: str = ""
    role: str = ""
    q: list[dict] = field(default_factory=list)
    opts: list[str] = field(default_factory=list)
    more_opts: int = 0
    req: bool = False
    attr: dict = field(default_factory=dict)
    # What the rules already read (a key), or "": context, never re-mapped.
    known: str = ""

    def label(self) -> str:
        """The box's best question text, for the fingerprint."""
        for src in ("question", "label", "aria", "placeholder", "group"):
            for c in self.q:
                if c["from"] == src:
                    return c["t"]
        return self.q[0]["t"] if self.q else ""

    def section(self) -> str:
        return next((c["t"] for c in self.q if c["from"] == "section"), "")

    def outline(self) -> dict:
        """What the AI sees of this box."""
        out: dict = {"id": self.id, "kind": self.kind}
        for k in ("tag", "type", "role"):
            if getattr(self, k):
                out[k] = getattr(self, k)
        out["q"] = [{"id": c["id"], "from": c["from"], "t": c["t"]} for c in self.q]
        if self.req:
            out["req"] = True
        if self.opts:
            out["opts"] = list(self.opts)
        if self.more_opts:
            out["more_opts"] = self.more_opts
        if self.attr:
            out["attr"] = dict(self.attr)
        return out


def sanitize_box(raw: dict, n: int, deny: Sequence[str] = ()) -> Box | None:
    """One box from a request, or None (no usable kind, nothing to read)."""
    if not isinstance(raw, dict):
        return None
    kind = str(raw.get("kind") or "")
    if kind not in KINDS:
        return None
    bid = f"b{n}"
    q: list[dict] = []
    seen: set[str] = set()
    cands = raw.get("q") if isinstance(raw.get("q"), list) else []
    for c in cands:
        if not isinstance(c, dict):
            continue
        src = str(c.get("from") or "")
        if src not in SOURCES:
            continue  # own text, a value, a button's text: never
        if src == "near" and kind in ("combobox", "chips"):
            continue  # beside a drawn list is often what it holds
        t = clean_text(
            c.get("t"), NEAR_CHARS if src in ("near", "help") else TEXT_CHARS, deny
        )
        if t and t.lower() not in seen and len(q) < MAX_CANDIDATES:
            seen.add(t.lower())
            q.append({"id": f"{bid}c{len(q) + 1}", "from": src, "t": t})
    opts: list[str] = []
    raw_opts = raw.get("opts") if isinstance(raw.get("opts"), list) else []
    for o in raw_opts[:MAX_OPTIONS]:
        t = clean_text(o, OPTION_CHARS, deny)
        if t:
            opts.append(t)
    try:
        more = max(0, int(raw.get("more_opts") or 0))
    except (TypeError, ValueError):
        more = 0
    attrs_in = raw.get("attr") if isinstance(raw.get("attr"), dict) else {}
    attr = {k: v for k in ("name", "auto", "ac") if (v := stable(attrs_in.get(k)))}
    tag = str(raw.get("tag") or "").lower()
    box = Box(
        ref=str(raw.get("id") or "")[:64],
        id=bid,
        kind=kind,
        tag=tag if tag in _TAGS else "",
        type=re.sub(r"[^a-z-]", "", str(raw.get("type") or "").lower())[:20],
        role=re.sub(r"[^a-z-]", "", str(raw.get("role") or "").lower())[:20],
        q=q,
        opts=opts,
        more_opts=min(more, 10_000),
        req=raw.get("req") is True,
        attr=attr,
        known=re.sub(r"[^a-z_]", "", str(raw.get("known") or ""))[:40],
    )
    if not box.ref or not (box.q or box.opts or box.attr):
        return None
    return box


def sanitize(boxes: Iterable[dict], deny: Sequence[str] = ()) -> list[Box]:
    out: list[Box] = []
    refs: set[str] = set()
    for raw in boxes:
        if len(out) >= MAX_BOXES:
            break
        box = sanitize_box(raw, len(out) + 1, deny)
        if box is None or box.ref in refs:
            continue
        refs.add(box.ref)
        out.append(box)
    return out
