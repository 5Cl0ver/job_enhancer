"""A Social Security number is never a saved answer (spec 092)

Revision ID: n092a1b2c3d4
Revises: m090a1b2c3d4
Create Date: 2026-12-24

A site labelled a box "Identification Number"; the number typed there was
kept as an ordinary saved answer, because the rules looked only at the
question's words. The app now refuses one by the answer's own shape, on
every write and every read (``app/services/ssn_guard.py``). This migration
makes the database agree, in three steps:

1. SCRUB. Any saved answer whose value is shaped like a Social Security
   number (three digits, two, four, with a separator between the groups,
   not part of a longer number) is removed:

   - ``profile_answers``: the row goes (its history goes with it, by the
     foreign key's ON DELETE CASCADE);
   - ``profile_answer_history``: the old or new value is blanked, the row
     stays;
   - ``custom_answers``, ``taught_fields``, ``profile_facts``: the row goes;
   - an answer longer than 40 characters is text that only MENTIONS a
     number (an essay, a long fact): the number alone is replaced by
     ``[removed]`` and the answer is kept;
   - a field of the application profile (a phone, an address line) that
     holds one goes blank;
   - text that only echoes answers (an apply run's questions and notes, a
     follow-up's answers, a bug report, a shadow report): the number alone
     is replaced by ``[removed]``, in place;
   - a request waiting for the user's OK, or a cached AI reply, that holds
     one: the row goes;
   - a page saved for testing: the number alone is replaced inside it.

   ONLY rows and values that match the shape are touched. Nothing else is
   read, changed or deleted, and no value is ever printed: only how many.

2. CHECK. On Postgres, each answer column gets a CHECK constraint, so the
   database itself refuses such a value from any writer, now and later. The
   constraints are created NOT VALID and VALIDATEd after the scrub, as the
   LAST statements of the migration (the pages saved for testing are read
   and rewritten before them), so the tables are locked only for a moment.

3. SQLite (the tests) has no such regular expressions: there the scrub
   runs in Python and no constraint is made.

JSON columns are read through jsonb, which undoes their ``\\uXXXX`` escapes
(a hard space before the number would otherwise hide it behind the
escape's own digits). A value jsonb cannot hold (the escape for a NUL, half
an emoji cut by a length limit, a number too large) is read as its plain
JSON text instead, so no stored row can stop this migration or a later
write.

The rule (one pattern) and the list of tables are the app's own
(``ssn_guard``, ``ssn_events``): one copy, so the scrub, the CHECKs and the
code can never disagree.

Downgrade drops the constraints only: what was scrubbed stays scrubbed.
"""

import json
import logging

import sqlalchemy as sa

from alembic import op
from app.models import Base
from app.models.ssn_events import ANSWER_COLUMNS, ROWS_GO

# Spec 093 widened the app's list to every text column; this migration keeps
# reading the list it was written with.
from app.models.ssn_events import ECHO_COLUMNS_092 as ECHO_COLUMNS
from app.services.ssn_guard import (
    LONG_TEXT,
    PG_SSN_SHAPE,
    REMOVED,
    is_long_text,
    is_ssn_value,
    pg_text,
    scrub_ssn,
)

revision = "n092a1b2c3d4"
down_revision = "m090a1b2c3d4"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

SHAPE = PG_SSN_SHAPE


def _check(table: str) -> str:
    return f"ck_{table}_no_ssn"


def _is_json(table: str, column: str) -> bool:
    return isinstance(Base.metadata.tables[table].c[column].type, sa.JSON)


def _value(table: str, column: str) -> str:
    """An answer column as the text to check."""
    return pg_text(column, is_json=_is_json(table, column))


def _whole(table: str, column: str) -> str:
    """An echo column as the whole text to search and replace in."""
    return pg_text(column, is_json=_is_json(table, column), whole=True)


def _present(bind, table: str, columns: tuple[str, ...]) -> tuple[str, ...]:
    """The columns that are really there (all of them when only printing)."""
    if op.get_context().as_sql:
        return columns
    insp = sa.inspect(bind)
    if table not in insp.get_table_names():
        return ()
    have = {c["name"] for c in insp.get_columns(table)}
    return tuple(c for c in columns if c in have)


def _run(sql: str) -> int:
    """One statement, with its pattern written in (no value of a user's is
    in any of them): how many rows it changed, or 0 when only printing SQL."""
    if op.get_context().as_sql:
        op.execute(sql)
        return 0
    return int(op.get_bind().exec_driver_sql(sql).rowcount or 0)


# ── Postgres ──────────────────────────────────────────────────────────────
def _scrub_postgres(bind) -> dict[str, int]:
    done: dict[str, int] = {}
    for table, (cols, _) in ANSWER_COLUMNS.items():
        cols = _present(bind, table, cols)
        if not cols:
            continue
        if table == "profile_answer_history":
            old = [c for c in cols if c.startswith("old_")]
            new = [c for c in cols if not c.startswith("old_")]
            n = 0
            for group in (old, new):
                if not group:
                    continue
                sets = ", ".join(f"{c} = NULL" for c in group)
                where = " OR ".join(f"{_value(table, c)} ~ '{SHAPE}'" for c in group)
                n += _run(f"UPDATE {table} SET {sets} WHERE {where}")  # noqa: S608
            done[table] = n
            continue
        # Long text that only mentions one: the number alone is replaced.
        n = 0
        for c in cols:
            src = _whole(table, c)
            new = f"regexp_replace({src}, '{SHAPE}', '{REMOVED}', 'g')"
            if _is_json(table, c):
                new = f"CAST({new} AS json)"
            n += _run(
                f"UPDATE {table} SET {c} = {new}"  # noqa: S608
                f" WHERE char_length(btrim({_value(table, c)})) > {LONG_TEXT}"
                f" AND {_value(table, c)} ~ '{SHAPE}'"
            )
        where = " OR ".join(f"{_value(table, c)} ~ '{SHAPE}'" for c in cols)
        done[table] = n + _run(f"DELETE FROM {table} WHERE {where}")  # noqa: S608
    for table, cols in ROWS_GO.items():
        cols = _present(bind, table, cols)
        if not cols:
            continue
        where = " OR ".join(f"{_whole(table, c)} ~ '{SHAPE}'" for c in cols)
        done[table] = _run(f"DELETE FROM {table} WHERE {where}")  # noqa: S608
    for table, cols in ECHO_COLUMNS.items():
        if table in ROWS_GO:
            continue
        n = 0
        for col in _present(bind, table, cols):
            src = _whole(table, col)
            new = f"regexp_replace({src}, '{SHAPE}', '{REMOVED}', 'g')"
            if _is_json(table, col):
                new = f"CAST({new} AS json)"
            elif table == "application_profiles":
                # Filled into forms as it is: blank, never "[removed]".
                nullable = Base.metadata.tables[table].c[col].nullable
                new = "NULL" if nullable else "''"
            n += _run(
                f"UPDATE {table} SET {col} = {new}"  # noqa: S608
                f" WHERE {src} ~ '{SHAPE}'"
            )
        done[table] = n
    return done


def _add_checks(bind) -> None:
    for table, (cols, _) in ANSWER_COLUMNS.items():
        cols = _present(bind, table, cols)
        if not cols:
            continue
        tests = " AND ".join(f"{_value(table, c)} !~ '{SHAPE}'" for c in cols)
        name = _check(table)
        _run(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {name}")
        _run(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({tests}) NOT VALID")
        _run(f"ALTER TABLE {table} VALIDATE CONSTRAINT {name}")


# ── SQLite (the tests): the same scrub, in Python ─────────────────────────
def _loaded(v):
    """A stored JSON text value as the value it holds."""
    if isinstance(v, str) and v[:1] == '"':
        try:
            return json.loads(v)
        except ValueError:
            return v
    return v


def _scrub_python(bind) -> dict[str, int]:
    done: dict[str, int] = {}
    for table, (cols, _) in ANSWER_COLUMNS.items():
        cols = _present(bind, table, cols)
        if not cols:
            continue
        t = Base.metadata.tables[table]
        rows = bind.execute(
            sa.select(sa.literal_column("rowid"), *[t.c[c] for c in cols])
        ).fetchall()
        n = 0
        for row in rows:
            vals = dict(zip(cols, row[1:], strict=True))
            # kind="phone": the shape alone, as this migration always did
            # (spec 093's nine-digit rule is not this migration's to apply).
            bad = [c for c, v in vals.items() if is_ssn_value(_loaded(v), kind="phone")]
            if not bad:
                continue
            n += 1
            long = [c for c in bad if is_long_text(_loaded(vals[c]))]
            if long and table != "profile_answer_history":
                # Long text that only mentions one: the number alone goes.
                for c in long:
                    new = scrub_ssn(_loaded(vals[c]))
                    if isinstance(vals[c], str) and vals[c] != _loaded(vals[c]):
                        new = json.dumps(new)
                    bind.execute(
                        sa.text(
                            f"UPDATE {table} SET {c} = :v WHERE rowid = :r"  # noqa: S608
                        ),
                        {"v": new, "r": row[0]},
                    )
                bad = [c for c in bad if c not in long]
                if not bad:
                    continue
            if table == "profile_answer_history":
                if any(c.startswith("old_") for c in bad):
                    bad = sorted({*bad, *[c for c in cols if c.startswith("old_")]})
                sets = ", ".join(f"{c} = NULL" for c in bad)
                sql = f"UPDATE {table} SET {sets} WHERE rowid = :r"  # noqa: S608
            else:
                sql = f"DELETE FROM {table} WHERE rowid = :r"  # noqa: S608
            bind.execute(sa.text(sql), {"r": row[0]})
        done[table] = n
    return done


# ── Pages saved for testing (both databases) ──────────────────────────────
def _scrub_recordings(bind) -> int:
    """A page saved while such a number sat in a box: the number is replaced
    inside the saved page. Read one at a time; nothing is printed."""
    if op.get_context().as_sql:
        return 0
    if not _present(bind, "page_recordings", ("data",)):
        return 0
    from app.services.page_recordings import scrubbed

    ids = [r[0] for r in bind.execute(sa.text("SELECT id FROM page_recordings"))]
    n = 0
    for rec_id in ids:
        data = bind.execute(
            sa.text("SELECT data FROM page_recordings WHERE id = :i"), {"i": rec_id}
        ).scalar()
        if not data:
            continue
        data = bytes(data)
        clean = scrubbed(data)
        if clean is data or clean == data:
            continue
        bind.execute(
            sa.text("UPDATE page_recordings SET data = :d, size = :s WHERE id = :i"),
            {"d": clean, "s": len(clean), "i": rec_id},
        )
        n += 1
    return n


def upgrade() -> None:
    bind = op.get_bind()
    # The slow part first (each saved page is read and rewritten), while no
    # table is locked; the constraints are the last statements.
    pages = _scrub_recordings(bind)
    if bind.dialect.name == "postgresql":
        done = _scrub_postgres(bind)
        _add_checks(bind)
    else:
        done = _scrub_python(bind)
    done["page_recordings"] = pages
    # Only how many, never what.
    log.info(
        "092: Social Security numbers removed from saved answers: %s",
        {t: n for t, n in done.items() if n} or 0,
    )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in ANSWER_COLUMNS:
        op.execute(
            f"ALTER TABLE IF EXISTS {table} DROP CONSTRAINT IF EXISTS {_check(table)}"
        )
