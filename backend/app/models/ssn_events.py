"""The last line before the database: no Social Security number is ever
written, and one already there never reaches a reader (spec 092; spec 093
made it the default for every text column, and for writes that do not go
through a mapped object).

Every write path refuses an SSN by itself (``secret_answers.never_keep``).
This module is the net under all of them, for a path nobody listed:

- ``before_flush`` (every session, always on): a NEW answer row whose value
  must never be kept (``never_keep``: its words ask for a secret, or its
  value is a Social Security number) is not written; a CHANGED one keeps its
  old value. In EVERY other text column of EVERY table (a note, a job's
  text, a résumé's text, a bug report, an apply run) the number alone is
  replaced by "[removed]": the rest is kept. A short written list says which
  columns are left alone and why (``EXEMPT``, ``exempt_reason``);
- ``do_orm_execute``: an INSERT or UPDATE statement run directly
  (``update(ApplyRequest).values(...)``) gets the same scrub;
- ``load`` / ``refresh``: a stored answer row that must never be kept comes
  back blank and marked (``ssn_removed``); every reader leaves marked rows
  out.

So the database's own CHECK constraints (alembic n092a1b2c3d4,
o093a1b2c3d4) are never reached, and a write that carries one is dropped
quietly, never a 500. Nothing here logs a value.
"""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import JSON, LargeBinary, String, Text, event, inspect
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value
from sqlalchemy.sql.elements import BindParameter

from app.services.secret_answers import never_keep
from app.services.ssn_guard import (
    FP_AROUND,
    FP_HINTS,
    FP_NAMES,
    FP_OWN,
    REMOVED,
    is_long_text,
    is_ssn_value,
    scrub_deep,
    scrub_ssn,
)

_MARK = "_ssn_removed"
_FIXED = "_ssn_scrubbed"
_NUMBER = "_ssn_number"

# table → (the columns that hold an answer, the columns that say what was
# asked).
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

# Tables whose text only ECHOES what was typed or read on a page (a report,
# a run's notes, what the AI was told): there, nine digits standing by
# themselves go too (``scrub_deep(out=True)``). Everywhere else the scrub is
# the exact one (a shape, a masked one, a number beside its words), so a
# phone number in a note or a résumé stays.
OUT_TABLES = frozenset(
    {
        "apply_runs",
        "apply_requests",
        "work_follow_ups",
        "bug_reports",
        "bug_report_events",
        "ai_cache",
        "profile_matcher_shadow",
        "action_confirmations",
        "scout_run_events",
        "profile_import_runs",
        "fill_records",
        "fill_box_outcomes",
    }
)
# table → columns: a stored row that holds one goes whole (the migration and
# the scrub at start; nothing else in it is an answer to keep).
ROWS_GO: dict[str, tuple[str, ...]] = {
    "action_confirmations": ("payload",),
    "ai_cache": ("output",),
}

# ── Which text columns are left alone, and why ───────────────────────────
# By name: what the column holds can never be an answer someone typed.
_EXEMPT_NAME = re.compile(
    r"(?:^|_)(?:id|ids|uuid|url|urls|uri|href|link|hash|token|secret|key|keys|signature|"
    r"digest|checksum|etag|cursor|nonce|salt|email|path|mime|status|state|kind|type|role|"
    r"source|provider|version|locale|timezone|tz|slug|code|currency|lang|language|sha|ref|"
    r"scope|mode|widget|reuse|stage|level|tier|plan|method|engine|model|driver|origin|"
    r"reason|outcome|action|step|phase|channel|by)$"
)
# By hand ("table.column" → why). A registry test holds this list still.
EXEMPT: dict[str, str] = {
    "email_accounts.secret_encrypted": "an encrypted secret: one change breaks it",
    "email_accounts.email_address": "the mailbox's own address",
    "email_accounts.imap_host": "a server name",
    "push_subscriptions.endpoint": "a push address the browser gave",
    "push_subscriptions.p256dh": "a public key",
    "push_subscriptions.auth": "a push secret",
    "users.image": "a picture's address",
    "scout_companies.website": "a web address",
    "bug_reports.fingerprint": "a hash",
    "fill_maps.fingerprint": "a hash",
    "detected_events.from_addr": "an e-mail address",
    "detected_events.message_uid": "the mail server's own id",
    "detected_events.folder": "a mailbox folder's name",
    "email_folder_states.folder_name": "a mailbox folder's name",
    "email_forwards.confirm_from": "an e-mail address",
    # Bytes: a file or a picture as it was sent. The text read out of it is
    # scrubbed where it is kept (resumes.extracted_text); a saved page is
    # scrubbed before it is packed (services/page_recordings.py); a picture
    # is taken with private boxes hidden (Job Catcher's pagePhoto.js).
    "resumes.file_data": "the résumé file itself",
    "generated_documents.file_data": "a made document's file",
    "apply_photos.data": "a picture",
    "bug_report_shots.data": "a picture",
    "page_recordings.data": "a packed saved page, scrubbed before packing",
}
# Guarded although the name rule would leave them alone.
_NEVER_EXEMPT = frozenset(
    {
        "profile_answers.legacy_keys",
        "application_profiles.state",
        "application_profiles.postal_code",
    }
)


def exempt_reason(table: str, column: Any) -> str | None:
    """Why a text column is not scrubbed (None: it is guarded)."""
    name = f"{table}.{column.name}"
    if name in _NEVER_EXEMPT:
        return None
    if table == "application_profiles" and not isinstance(column.type, LargeBinary):
        # Every text field of the profile (a name, a phone, a link), as 092
        # had it: none of them can ever hold one.
        return "a key" if column.foreign_keys else None
    if name in EXEMPT:
        return EXEMPT[name]
    if isinstance(column.type, LargeBinary):
        return "bytes"
    if column.primary_key or column.foreign_keys:
        return "a key"
    length = getattr(column.type, "length", None)
    if isinstance(column.type, String) and length is not None and length < 9:
        return "too short to hold nine digits"
    if _EXEMPT_NAME.search(column.name):
        return "an id, a link, a hash or a fixed word, by its name"
    return None


def text_columns(table: Any) -> list[Any]:
    """Every column of a table that can hold text someone typed."""
    return [
        c for c in table.c if isinstance(c.type, String | Text | JSON | LargeBinary)
    ]


# table → the columns scrubbed on every write (filled by ``register``).
ECHO_COLUMNS: dict[str, tuple[str, ...]] = {}
# The list as spec 092 had it, kept for its migration alone (alembic
# n092a1b2c3d4 reads it; a migration must do tomorrow what it did the day
# it was written). ``register`` adds the application profile's text fields.
ECHO_COLUMNS_092: dict[str, tuple[str, ...]] = {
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


def number_removed(row: Any) -> bool:
    """A stored row left out because its VALUE was a Social Security number
    (not only because its question asks for a secret)."""
    return bool(getattr(row, "__dict__", {}).get(_NUMBER))


def kept(rows: Any) -> list:
    """The rows a reader may use."""
    return [r for r in rows if not ssn_removed(r)]


def said(
    table: str, row: dict
) -> tuple[list[Any], list[Any], list[Any], list[Any], list[Any]]:
    """What a row of an answer table says was asked: (the box's own words,
    what its HTML calls it, the app's own name for it, what stands around
    it, its autocomplete hint).

    - a taught box: its label, placeholder and aria-label are its words; its
      name, id and test id are read by the narrower rule for names ("ssn4",
      "tax_id"); its section and its autocomplete hint can only refuse;
    - a profile answer: its old keys are words; its field key says what it
      is ("contact.phone"). A custom field's label lives in another table,
      so for those the nine-digit rule is the store's to apply
      (``profile.store``), not this net's: here they pass as "a phone";
    - a history row has no words at all: the same."""
    words: list[Any] = []
    names: list[Any] = []
    kind: list[Any] = []
    around: list[Any] = []
    hints: list[Any] = []
    for c in ANSWER_COLUMNS[table][1]:
        v = row.get(c)
        if isinstance(v, list | tuple):
            words.extend(x for x in v if isinstance(x, str))
        elif isinstance(v, dict):
            words += [v.get(k) for k in FP_OWN if v.get(k)]
            names += [v.get(k) for k in FP_NAMES if v.get(k)]
            around += [v.get(k) for k in FP_AROUND if v.get(k)]
            hints += [v.get(k) for k in FP_HINTS if v.get(k)]
        elif v:
            words.append(v)
    if table == "profile_answers":
        key = str(row.get("field_key") or "")
        kind.append("phone" if key.startswith("custom.") or not key else key)
    elif table == "profile_answer_history":
        kind.append("phone")
    return words, names, kind, around, hints


def row_never_keep(table: str, row: dict, value: Any) -> bool:
    """May this value of this answer row never be kept?"""
    if value is None or value == "":
        return False
    words, names, kind, around, hints = said(table, row)
    return never_keep(
        value,
        *words,
        names=names or None,
        kind=kind or None,
        around=around or None,
        hints=hints or None,
    )


def row_holds_ssn(
    table: str,
    row: dict,
    value: Any,
    *,
    words: Any = None,
    kind: Any = None,
) -> bool:
    """Is this value of this answer row a Social Security number BY THE
    NUMBER (given the row's own words), never because of the question's
    words alone? What the scrub removes and the admin's line counts.
    ``words`` / ``kind``: what the caller knows on top (a custom field's
    label; a catalog field's key)."""
    if value is None or value == "":
        return False
    said_words, names, row_kind, around, _ = said(table, row)
    if kind is not None or (words and any(words)):
        row_kind = [] if table == "profile_answers" else row_kind
    return is_ssn_value(
        value,
        *said_words,
        *(w for w in (words or []) if w),
        kind=[*row_kind, *(kind or [])] or None,
        names=names or None,
        around=around or None,
    )


def _nullable(obj: Any, col: str) -> bool:
    return bool(obj.__table__.columns[col].nullable)


def _blank(obj: Any, col: str) -> Any:
    return None if _nullable(obj, col) else ""


def clean_value(table: str, column: str, value: Any) -> Any:
    """One value on its way into an echo column, with any number replaced
    (the same value when it holds none)."""
    if value is None or isinstance(value, bool | int | float | bytes):
        return value
    if table == "application_profiles" and isinstance(value, str):
        # A profile field is filled into forms as it is: one that is a
        # number goes blank, never "[removed]". The column's own name says
        # whether nine digits may stay (phone, postal_code).
        return "" if is_ssn_value(value, kind=column) else value
    clean = scrub_deep(value, out=table in OUT_TABLES)
    if isinstance(value, str) and value.strip() == REMOVED:
        return ""  # what a scrub left behind is never a value either
    return clean


def _before_flush(session: Session, flush_context: Any, instances: Any) -> None:
    for obj in list(session.new):
        table = getattr(obj, "__tablename__", None)
        if table in ANSWER_COLUMNS:
            cols = ANSWER_COLUMNS[table][0]
            bad = [
                c
                for c in cols
                if row_never_keep(table, obj.__dict__, obj.__dict__.get(c))
            ]
            if bad:
                if table in _NOT_WRITTEN:
                    session.expunge(obj)
                    continue
                for c in cols if table == "profile_answers" else bad:
                    setattr(obj, c, _blank(obj, c))
        if table in ECHO_COLUMNS:
            _scrub_echo(obj, ECHO_COLUMNS[table], changed_only=False)
    for obj in list(session.dirty):
        table = getattr(obj, "__tablename__", None)
        if table in ANSWER_COLUMNS and _revert(session, obj, ANSWER_COLUMNS[table][0]):
            continue
        if table in ECHO_COLUMNS:
            _scrub_echo(obj, ECHO_COLUMNS[table], changed_only=True)


def _revert(session: Session, obj: Any, cols: tuple[str, ...]) -> bool:
    """A change that puts an SSN in: the old value stays. True: the row
    itself goes."""
    state = inspect(obj)
    table = obj.__tablename__
    for c in cols:
        hist = state.attrs[c].history
        if not hist.has_changes() or not row_never_keep(
            table, obj.__dict__, obj.__dict__.get(c)
        ):
            continue
        if not hist.deleted:
            # The old value was never read: the change is dropped and the
            # stored value stays (read again when next asked for).
            session.expire(obj, [c])
            continue
        old = hist.deleted[0]
        if not row_never_keep(table, obj.__dict__, old):
            setattr(obj, c, old)
            continue
        # The stored value was one too (kept by an older version).
        if table in _NOT_WRITTEN:
            session.delete(obj)
            return True
        setattr(obj, c, _blank(obj, c))
    return False


def _scrub_echo(obj: Any, cols: tuple[str, ...], *, changed_only: bool) -> None:
    state = inspect(obj) if changed_only else None
    table = obj.__tablename__
    for c in cols:
        if c not in obj.__dict__:
            continue
        if state is not None and not state.attrs[c].history.has_changes():
            continue
        value = obj.__dict__[c]
        if value is None:
            continue
        clean = clean_value(table, c, value)
        if clean != value:
            if clean == "" and _nullable(obj, c):
                clean = None
            setattr(obj, c, clean)


def _on_load(obj: Any, *_: Any) -> None:
    table = obj.__tablename__
    cols = ANSWER_COLUMNS[table][0]
    bad = [
        c
        for c in cols
        if c in obj.__dict__ and row_never_keep(table, obj.__dict__, obj.__dict__[c])
    ]
    if not bad:
        return
    if any(row_holds_ssn(table, obj.__dict__, obj.__dict__[c]) for c in bad):
        obj.__dict__[_NUMBER] = True
    # Long text that only mentions one (an essay, a long fact): the number
    # alone is replaced; the answer is kept.
    long = [
        c
        for c in bad
        if is_long_text(obj.__dict__[c])
        and not row_never_keep(table, obj.__dict__, "x")
    ]
    for c in long:
        set_committed_value(obj, c, scrub_ssn(obj.__dict__[c]))
    if long:
        obj.__dict__[_FIXED] = tuple(long)
    bad = [c for c in bad if c not in long]
    if not bad:
        return
    if table == "profile_answers":
        bad = [c for c in cols if c in obj.__dict__]  # the value and its text
    elif "old_value" in bad or "old_value_text" in bad:
        bad = [c for c in cols if c in {*bad, "old_value", "old_value_text"}]
    for c in bad:
        set_committed_value(obj, c, _blank(obj, c))
    obj.__dict__[_MARK] = tuple(bad)


# ── Writes that do not go through a mapped object ────────────────────────


def _clean_param(table: str, column: str, value: Any, row: dict) -> Any:
    """One value of a direct INSERT or UPDATE, as it may be written."""
    if value is None or isinstance(value, bool | bytes):
        return value
    if table in ANSWER_COLUMNS and column in ANSWER_COLUMNS[table][0]:
        # A statement that does not say what was asked (an UPDATE of the
        # answer alone) is held to the number's shape: its caller checked
        # the words.
        asked = any(c in row for c in ANSWER_COLUMNS[table][1])
        bad = (
            row_never_keep(table, row, value)
            if asked
            else is_ssn_value(value, kind="phone")
        )
        if bad:
            # The statement still runs; what it writes is never a value
            # (every reader leaves "[removed]" out, and the scrub takes the
            # row away).
            return None if _table_nullable(table, column) else REMOVED
        return value
    if isinstance(value, int | float):
        return value
    if column in ECHO_COLUMNS.get(table, ()):
        return clean_value(table, column, value)
    return value


_NULLABLE: dict[tuple[str, str], bool] = {}


def _table_nullable(table: str, column: str) -> bool:
    return _NULLABLE.get((table, column), False)


def _guarded(table: str | None) -> bool:
    return bool(table) and (table in ANSWER_COLUMNS or table in ECHO_COLUMNS)


def _plain_values(values: Any) -> dict[str, Any] | None:
    """The values bound into a statement, by column name (None when any of
    them is not a plain value: an expression, another column)."""
    out: dict[str, Any] = {}
    for col, bind in dict(values or {}).items():
        name = getattr(col, "key", None) or getattr(col, "name", None) or str(col)
        if isinstance(bind, BindParameter):
            if bind.callable is None:
                out[name] = bind.value
        elif not hasattr(bind, "__clause_element__") and not hasattr(
            bind, "_annotations"
        ):
            out[name] = bind
    return out


def _clean_row(table: str, row: Any) -> Any:
    """One row of a multi-row INSERT with its plain values cleaned. The SAME
    row when nothing changed; a value that is an expression stays as it is."""
    plain = _plain_values(row) or {}
    out = dict(row)
    changed = False
    for col in list(out):
        name = getattr(col, "key", None) or getattr(col, "name", None) or str(col)
        if name not in plain:
            continue
        fixed = _clean_param(table, name, plain[name], plain)
        if fixed is not plain[name] and fixed != plain[name]:
            out[col] = fixed
            changed = True
    return out if changed else row


def _with_rows(stmt: Any, rows: list[Any]) -> Any:
    """``stmt`` (a multi-row INSERT) with other rows and everything else as
    the caller wrote it."""
    try:
        new = stmt._generate()
        new._multi_values = ()
        return new.values(rows)
    except Exception:  # noqa: BLE001 - a statement this cannot copy
        return stmt.table.insert().values(rows)


def _do_orm_execute(state: Any) -> Any:
    if not (state.is_insert or state.is_update):
        return None
    stmt = state.statement
    table = getattr(getattr(stmt, "table", None), "name", None)
    if not _guarded(table) or state.execution_options.get("_ssn_checked"):
        return None
    changed = False
    bound = _plain_values(getattr(stmt, "_values", None))
    if bound:
        fixed = {k: _clean_param(table, k, v, bound) for k, v in bound.items()}
        diff = {k: v for k, v in fixed.items() if v is not bound[k] and v != bound[k]}
        if diff:
            stmt = stmt.values(diff)
            changed = True
    multi = getattr(stmt, "_multi_values", None)
    if multi:
        rows = [r for group in multi for r in group]
        fixed_rows = [_clean_row(table, r) for r in rows]
        if any(f is not r for f, r in zip(fixed_rows, rows, strict=True)):
            # The caller's own statement with only its rows swapped: the
            # same class, the same ON CONFLICT, the same RETURNING (a
            # résumé read into pieces skips its doubles that way).
            stmt = _with_rows(stmt, fixed_rows)
            changed = True
    params = state.parameters
    new_params: Any = None
    if isinstance(params, dict) and params:
        fixed = {k: _clean_param(table, k, v, params) for k, v in params.items()}
        if fixed != params:
            new_params, changed = fixed, True
    elif isinstance(params, list | tuple) and params:
        fixed_list = [
            {k: _clean_param(table, k, v, p) for k, v in p.items()}
            if isinstance(p, dict)
            else p
            for p in params
        ]
        if fixed_list != list(params):
            new_params, changed = fixed_list, True
    if not changed:
        return None
    state.update_execution_options(_ssn_checked=True)
    return state.invoke_statement(statement=stmt, params=new_params)


def register(base: Any) -> None:
    """Hook every session and every answer model (once, at import)."""
    if getattr(register, "done", False):
        return
    register.done = True  # type: ignore[attr-defined]
    profile = base.metadata.tables.get("application_profiles")
    if profile is not None:
        ECHO_COLUMNS_092["application_profiles"] = tuple(
            c.name
            for c in profile.c
            if isinstance(c.type, String | Text | JSON) and not c.foreign_keys
        )
    for table in base.metadata.tables.values():
        answers = ANSWER_COLUMNS.get(table.name, ((), ()))[0]
        cols = tuple(
            c.name
            for c in text_columns(table)
            if c.name not in answers and exempt_reason(table.name, c) is None
        )
        if cols:
            ECHO_COLUMNS[table.name] = cols
        for c in table.c:
            _NULLABLE[(table.name, c.name)] = bool(c.nullable)
    event.listen(Session, "before_flush", _before_flush)
    event.listen(Session, "do_orm_execute", _do_orm_execute)
    for mapper in base.registry.mappers:
        cls = mapper.class_
        if getattr(cls, "__tablename__", None) in ANSWER_COLUMNS:
            event.listen(cls, "load", _on_load)
            event.listen(cls, "refresh", _on_load)
