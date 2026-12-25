"""The last line before the database: no Social Security number is ever
written, and one already there never reaches a reader (spec 092).

Every write path refuses an SSN-shaped answer by itself (``write.set_answer``,
the custom-answers route, Apply with Claude's learning…). This module is the
net under all of them, for a path nobody listed:

- ``before_flush`` (every session, always on): a NEW answer row whose value
  is an SSN is not written; a CHANGED one keeps its old value; text that
  only echoes answers (an apply run's notes, a bug report, a pending
  confirmation) has the number replaced by "[removed]". So the database's
  own CHECK constraints (alembic n092a1b2c3d4) are never reached, and a
  write that carries one is dropped quietly, never a 500;
- ``load`` / ``refresh``: a stored row that still holds one (before the
  scrub ran) comes back blank and marked (``ssn_removed``); every reader
  leaves marked rows out.

Nothing here logs a value.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import JSON, String, Text, event, inspect
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from app.services.ssn_guard import (
    REMOVED,
    is_long_text,
    is_ssn_value,
    scrub_deep,
    scrub_ssn,
)

_MARK = "_ssn_removed"
_FIXED = "_ssn_scrubbed"

# table → (the columns that hold an answer, the columns that say what was
# asked). Only a box's own WORDS count as what was asked (a label, a
# question, the key it was kept under): never a name, an id or a section
# ("id_zip", "voluntary self-identification" are not an ID box).
ANSWER_COLUMNS: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "profile_answers": (("value", "value_text"), ("legacy_keys",)),
    "profile_answer_history": (("old_value", "old_value_text", "new_value"), ()),
    "custom_answers": (("answer",), ("question_text", "question_key")),
    "taught_fields": (("answer",), ("fingerprint",)),
    "profile_facts": (("answer",), ("question",)),
}
# A new row of these is simply not written; the others are written blank
# (other rows point at them).
_NOT_WRITTEN = frozenset({"custom_answers", "taught_fields", "profile_facts"})

# table → columns that only echo answers: the number is replaced in place.
ECHO_COLUMNS: dict[str, tuple[str, ...]] = {
    "apply_runs": (
        "questions",
        "pages",
        "help",
        "review",
        "events",
        "messages",
        "problems",
        "sheet",
        "fixes",
        "live",
        "note",
    ),
    "apply_requests": ("result",),
    "work_follow_ups": ("answers",),
    "bug_reports": ("title", "box", "steps", "actual", "expected", "context"),
    "bug_report_events": ("data",),
    "ai_cache": ("output",),
    "profile_matcher_shadow": ("boxes",),
    "profile_custom_fields": ("options",),
    "profile_wordings": ("choices",),
    "application_profiles": ("sensitive_answers", "notice_period", "start_date"),
    "action_confirmations": ("payload",),
    "scout_run_events": ("summary", "request", "response"),
    "profile_import_runs": ("report", "error"),
}
# table → columns: a stored row that holds one goes whole (the migration and
# the scrub at start; nothing else in it is an answer to keep).
ROWS_GO: dict[str, tuple[str, ...]] = {
    "action_confirmations": ("payload",),
    "ai_cache": ("output",),
}


def removed_columns(row: Any) -> tuple[str, ...]:
    """The columns of a stored row that held a Social Security number."""
    return tuple(getattr(row, "__dict__", {}).get(_MARK) or ())


def scrubbed_columns(row: Any) -> tuple[str, ...]:
    """The columns of a stored row whose long text MENTIONED one: read with
    the number replaced (the row is kept; the scrub at start rewrites it)."""
    return tuple(getattr(row, "__dict__", {}).get(_FIXED) or ())


def ssn_removed(row: Any) -> bool:
    """A stored row whose answer was a Social Security number: left out by
    every reader (its value is already blank)."""
    return bool(removed_columns(row))


def kept(rows: Any) -> list:
    """The rows a reader may use."""
    return [r for r in rows if not ssn_removed(r)]


def _words(obj: Any, cols: tuple[str, ...]) -> list[Any]:
    out: list[Any] = []
    for c in cols:
        v = obj.__dict__.get(c)
        if isinstance(v, list | tuple):
            out.extend(v)
        elif isinstance(v, dict):
            # A taught box's fingerprint: its label only.
            label = v.get("label")
            if isinstance(label, str) and label:
                out.append(label)
        elif v:
            out.append(v)
    return out


def _nullable(obj: Any, col: str) -> bool:
    return bool(obj.__table__.columns[col].nullable)


def _blank(obj: Any, col: str) -> Any:
    return None if _nullable(obj, col) else ""


def _before_flush(session: Session, flush_context: Any, instances: Any) -> None:
    for obj in list(session.new):
        table = getattr(obj, "__tablename__", None)
        if table in ANSWER_COLUMNS:
            cols, word_cols = ANSWER_COLUMNS[table]
            words = _words(obj, word_cols)
            bad = [c for c in cols if is_ssn_value(obj.__dict__.get(c), *words)]
            if not bad:
                continue
            if table in _NOT_WRITTEN:
                session.expunge(obj)
                continue
            for c in cols if table == "profile_answers" else bad:
                setattr(obj, c, _blank(obj, c))
        elif table in ECHO_COLUMNS:
            _scrub_echo(obj, ECHO_COLUMNS[table], changed_only=False)
    for obj in list(session.dirty):
        table = getattr(obj, "__tablename__", None)
        if table in ANSWER_COLUMNS:
            _revert(session, obj, *ANSWER_COLUMNS[table])
        elif table in ECHO_COLUMNS:
            _scrub_echo(obj, ECHO_COLUMNS[table], changed_only=True)


def _revert(
    session: Session, obj: Any, cols: tuple[str, ...], word_cols: tuple[str, ...]
) -> None:
    """A change that puts an SSN in: the old value stays."""
    state = inspect(obj)
    words = _words(obj, word_cols)
    for c in cols:
        hist = state.attrs[c].history
        if not hist.has_changes() or not is_ssn_value(obj.__dict__.get(c), *words):
            continue
        if not hist.deleted:
            # The old value was never read: the change is dropped and the
            # stored value stays (read again when next asked for).
            session.expire(obj, [c])
            continue
        old = hist.deleted[0]
        if not is_ssn_value(old, *words):
            setattr(obj, c, old)
            continue
        # The stored value was one too (kept by an older version).
        if obj.__tablename__ in _NOT_WRITTEN:
            session.delete(obj)
            return
        setattr(obj, c, _blank(obj, c))


def _scrub_echo(obj: Any, cols: tuple[str, ...], *, changed_only: bool) -> None:
    state = inspect(obj)
    for c in cols:
        if c not in obj.__dict__:
            continue
        if changed_only and not state.attrs[c].history.has_changes():
            continue
        value = obj.__dict__[c]
        if value is None:
            continue
        clean = scrub_deep(value)
        if isinstance(value, str) and value.strip() == REMOVED:
            clean = ""  # what a scrub left behind is never a value either
        if clean != value:
            if obj.__tablename__ == "application_profiles" and isinstance(value, str):
                # A profile field is filled into forms as it is: it goes
                # blank, never "[removed]".
                clean = _blank(obj, c)
            setattr(obj, c, clean)


def _on_load(obj: Any, *_: Any) -> None:
    cols, word_cols = ANSWER_COLUMNS[obj.__tablename__]
    words = _words(obj, word_cols)
    bad = [
        c for c in cols if c in obj.__dict__ and is_ssn_value(obj.__dict__[c], *words)
    ]
    if not bad:
        return
    # Long text that only mentions one (an essay, a long fact): the number
    # alone is replaced; the answer is kept.
    long = [c for c in bad if is_long_text(obj.__dict__[c])]
    for c in long:
        set_committed_value(obj, c, scrub_ssn(obj.__dict__[c]))
    if long:
        obj.__dict__[_FIXED] = tuple(long)
    bad = [c for c in bad if c not in long]
    if not bad:
        return
    if obj.__tablename__ == "profile_answers":
        bad = [c for c in cols if c in obj.__dict__]  # the value and its text
    elif "old_value" in bad or "old_value_text" in bad:
        bad = [c for c in cols if c in {*bad, "old_value", "old_value_text"}]
    for c in bad:
        set_committed_value(obj, c, _blank(obj, c))
    obj.__dict__[_MARK] = tuple(bad)


def register(base: Any) -> None:
    """Hook every session and every answer model (once, at import)."""
    if getattr(register, "done", False):
        return
    register.done = True  # type: ignore[attr-defined]
    # The application profile: every text field of it (a name, a phone, an
    # address line), so none of them can ever hold one.
    profile = base.metadata.tables.get("application_profiles")
    if profile is not None:
        ECHO_COLUMNS["application_profiles"] = tuple(
            c.name
            for c in profile.c
            if isinstance(c.type, String | Text | JSON) and not c.foreign_keys
        )
    event.listen(Session, "before_flush", _before_flush)
    for mapper in base.registry.mappers:
        cls = mapper.class_
        if getattr(cls, "__tablename__", None) in ANSWER_COLUMNS:
            event.listen(cls, "load", _on_load)
            event.listen(cls, "refresh", _on_load)
