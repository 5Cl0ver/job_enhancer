"""The scrub that runs at every start and once a day (specs 092, 093): any
Social Security number found in what the app keeps is removed, again. And
the count behind the admin's line "Social Security numbers stored: 0".

The migrations (alembic n092a1b2c3d4, o093a1b2c3d4) removed what was there,
and the database's own CHECK constraints refuse new ones. This job repeats
the scrub all the same: for a database restored from an older backup, for
the rules the database cannot check (a box's words in another table, the
last four digits under "SSN"), and for the text that only echoes answers.
It is idempotent (a second run finds nothing) and logs only how many, never
what.

It never holds the server up (spec 093, second round: the first cut read a
whole table at once and ran the rule row after row on the server's one
thread, so ordinary log rows froze every request for as long as it took):

- the database finds the rows worth reading (``_maybe``: its own copy of
  the rule, and the words a number stands beside), so an ordinary row with a
  date or a phone number is never loaded;
- rows are read a small page at a time, by primary key (``PAGE``);
- the rule itself runs in a worker thread (``asyncio.to_thread``), so the
  server keeps answering while a page is checked.

Answer rows (``profile_answers``, ``custom_answers``, ``taught_fields``,
``profile_facts``) go whole; a history row keeps its place with the value
blanked; a pending request or a cached AI reply that holds one goes; in
every other guarded text column (a bug report, an apply run, a run's log)
only the number is replaced, by the same Python rule the write net uses, so
every other character stays as it was.

The tables and columns are the ones the write net knows
(``app.models.ssn_events``): one list.

NEVER REWRITTEN AT REST: the owner's saved jobs and résumés (``KEPT_AS_IS``:
a note on a saved job, a résumé's text and its pieces, a made document). A
look-alike there ("Suite 120 45 2024", a skill bar and a year) would be
replaced for good, and nothing could put it back. They are scrubbed as they
are written and again on every way out (the AI, the connector, the export);
this job only counts the rows it would have changed and logs that count.

Not read at rest at all: the text of job postings and e-mail subjects taken
from outside (``SKIPPED``: large, and never an answer of the user's; they
are scrubbed as they are written and again on their way out), and saved
pages (packed bytes: scrubbed before they are kept and again when handed
out).
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from sqlalchemy import JSON, literal_column, or_, select, text, tuple_
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Base
from app.models.ssn_events import (
    ANSWER_COLUMNS,
    ECHO_COLUMNS,
    OUT_TABLES,
    ROWS_GO,
    clean_value,
    row_holds_ssn,
)
from app.services.ssn_guard import is_long_text, pg_json, pg_shape, scrub_ssn

logger = logging.getLogger(__name__)

# Text taken from outside (a job posting, an e-mail's subject): never read
# at rest by this job.
SKIPPED = frozenset(
    {
        "job_listings",
        "scout_captures",
        "scout_findings",
        "scout_drops",
        "detected_events",
    }
)
# The owner's saved jobs and résumés: never rewritten at rest, only counted.
KEPT_AS_IS = frozenset(
    {
        "saved_jobs",
        "resumes",
        "resume_blocks",
        "resume_tracks",
        "generated_documents",
        "letter_blocks",
    }
)
# How many rows are read, checked and written at a time.
PAGE = 50
# What could be one: four digits in a row, a character that is not plain
# ASCII (a digit of another script, a dash look-alike), or two mask marks.
# The database finds these rows; the app's own rule decides.
_PG_MAYBE = r"[0-9]{4}|[^[:ascii:]]|[xX*#_?]{2}|[0-9][^0-9A-Za-z]{1,3}[0-9]"
# In free text, with no database functions to ask (a database that has not
# had alembic o093a1b2c3d4 yet): digits enough for one, or a mask and four
# digits.
_PG_TEXT_MAYBE = (
    r"([0-9][^0-9A-Za-z]{0,3}){8}[0-9]|[xX*#_?•]{2}[^0-9A-Za-z]{0,3}[0-9]{4}"
    r"|[^[:ascii:]]{2}"
    r"|(last|final|ending|ends)[^0-9]{1,40}[0-9]{4}"
)
# In free text, asked of the text as the database folds it (je_ssn_fold): a
# mask and its digits; or the words for a number together with digits enough
# for one, a mask, or "last four". An ordinary date, time or phone number
# matches none of these.
_PG_MASK = (
    r"[xX*#•]{3}[-. _/]?[0-9]{4}|[xX*#•]{3}[0-9xX*#•]{2}[0-9]{4}"
    r"|[0-9]{3}[xX*#•]{2}[0-9]{4}|[0-9]{5}[xX*#•]{4}"
)
_PG_NAMES = (
    r"ssn|s[ ._/-]*s[ ._/-]*(#|n)|\msoci|\msoc[ ._/-]*(sec|#|no|num)"
    r"|\ms[ocial]{3,6}[ ._/-]*se|segur|curit|assurance|sozialvers|\msv[ -]?nummer"
    r"|itin|\mtin\M|\mtax|national|\mgov|identifica|\mid[ ._/-]*(num|no)"
)
_PG_NEAR_NAMES = (
    r"([0-9][^0-9A-Za-z]{0,3}){8}[0-9]|[xX*#_?•nN]{2}[^0-9A-Za-z]{0,3}[0-9]{4}"
    r"|(last|final|ending|ends)[^0-9]{1,40}[0-9]{4}"
)
# Three digits, two, four with any marks between: what the exact shape needs.
_PG_GROUPS = r"[0-9]{3}[^0-9A-Za-z]+[0-9]{2}[^0-9A-Za-z]+[0-9]{4}"
# What goes out also loses nine digits standing alone.
_PG_BARE_NINE = r"(^|[^0-9])[0-9]{9}($|[^0-9])"
# Text written in a code right beside a digit ("123%2D45", "&#49;23"), a
# letter typed for a digit, digits written as words: the database cannot
# read these, so such a row is read by the rule in Python. (A link with
# "%20" in it, or "&amp;" in a sentence, is not picked.)
_PG_CODE = (
    r"(%[0-9A-Fa-f]{2}|&#[0-9]{1,7};|&#[xX][0-9A-Fa-f]{1,6};"
    r"|&[A-Za-z][A-Za-z0-9]{1,10};|\\u[0-9A-Fa-f]{4}|\\[-.])"
)
_PG_CODED = (
    rf"[0-9][^A-Za-z]{{0,3}}{_PG_CODE}|{_PG_CODE}[^A-Za-z]{{0,3}}[0-9]"
    r"|(^|[^0-9A-Za-z])([0-9oOlI]{3}[-. ][0-9oOlI]{2}[-. ][0-9oOlI]{4}|[0-9oOlI]{9})"
    r"($|[^0-9A-Za-z])"
    r"|(zero|one|two|three|four|five|six|seven|eight|nine)[^a-z]{1,3}"
    r"(zero|one|two|three|four|five|six|seven|eight|nine)"
)


def is_json(table: str, column: str) -> bool:
    return isinstance(Base.metadata.tables[table].c[column].type, JSON)


def _as_text(table: str, column: str) -> str:
    """A column read as text, whatever its type (Postgres). A JSON column
    through jsonb, which undoes its escapes (a dash look-alike is stored as
    its escape, whose own digits would hide the number)."""
    if is_json(table, column):
        return pg_json(f"{table}.{column}", whole=True)
    return f"CAST({table}.{column} AS text)"


# Stored as JSON, a value is read with the name it sits under and the label
# beside it ({"ssn": "6789"}, {"label": "National ID", "value": "1234"}):
# there, the words for an ID and any four digits are worth reading.
_PG_ID_NAMES = (
    r"ssn|ssan|social[ ._-]*(sec|ins)|\msoc[ ._-]*sec|tax[ ._-]*(id|payer)"
    r"|national[ ._-]*(id|ins)|gov[a-z]*[ ._-]*id|identification|passport"
    r"|\m(i?tin|sin|nino|cpf|curp|dni|nie|nif|pesel|bsn|nric|tfn|utr|nss|niss)\M"
    r"|\mid[ ._-]*(number|no|num)"
)


def maybe_sql(src: str, *, out: bool, as_json: bool) -> str:
    """The SQL that says some text is worth reading by the app's rule
    (Postgres, with the database's own functions): its copy of the rule, a
    mask, the words for a number beside digits, text written in a code.
    ``out`` (a table whose text goes out) or ``as_json`` (an answer beside
    its question): nine digits standing alone too. ``src``: the text."""
    # Folded ONCE per value (a soft hyphen cannot be seen either: out before
    # the fold), then every test reads that one text. "OFFSET 0" holds the
    # planner to that: without it the text is made again for every test.
    tests = [
        # (A quick look first: three digits, two, four with marks between.
        # The exact pattern is slow, and most rows hold nothing like it.)
        f"(f ~ '{_PG_GROUPS}' AND f ~ '{pg_shape(masked=False)}')",
        f"f ~ '{pg_shape(shape=False)}'",
        f"f ~ '{_PG_MASK}'",
        f"(f ~* '{_PG_NAMES}' AND f ~* '{_PG_NEAR_NAMES}')",
        f"(f ~ '[0-9]' AND f ~ '{_PG_CODED}')",
    ]
    if out or as_json:
        tests.append(f"f ~ '{_PG_BARE_NINE}'")
    if as_json:
        tests.append(f"(f ~* '{_PG_ID_NAMES}' AND f ~ '[0-9]{{4}}')")
    shy = "U&'\\00AD'"
    return (
        f"(EXISTS (SELECT 1 FROM (SELECT je_ssn_fold(replace({src}, {shy}, ''))"
        f" AS f OFFSET 0) AS x WHERE {' OR '.join(tests)})"
        # ...and read as a dash, when there is one.
        f" OR (position({shy} in {src}) > 0 AND je_has_ssn({src})))"
    )


def _maybe(table: str, column: str, functions: bool) -> Any:
    """Is a row of guarded text worth reading (Postgres)? Without the
    database's functions (a database that has not been migrated yet): the
    wide pattern."""
    src = _as_text(table, column)
    if not functions:
        return literal_column(src).op("~*")(_PG_TEXT_MAYBE)
    return literal_column(
        maybe_sql(src, out=table in OUT_TABLES, as_json=is_json(table, column))
    )


async def _has_functions(db: AsyncSession) -> bool:
    """Does this database have its own copy of the rule (alembic
    o093a1b2c3d4)?"""
    try:
        got = await db.execute(text("SELECT to_regproc('je_has_ssn') IS NOT NULL"))
        return bool(got.scalar())
    except Exception:  # noqa: BLE001 - asked of a database that cannot say
        await db.rollback()
        return False


async def _answers(db: AsyncSession, pg: bool, *, dry: bool = False) -> int:
    """The answer tables: a row whose value IS a Social Security number goes
    (by the number, with the row's own words: never because of its
    question's words alone; such a row is simply never read). ``dry``: only
    count them."""
    from app.profile import store

    n = 0
    for table in ANSWER_COLUMNS:
        t = Base.metadata.tables[table]
        cols, word_cols = ANSWER_COLUMNS[table]
        pk = list(t.primary_key.columns)
        extra = [c for c in ("field_key", "user_id") if c in t.c and c not in word_cols]
        q = select(*pk, *[t.c[c] for c in (*cols, *word_cols, *extra) if c not in pk])
        if pg:
            # Only the rows that could be one: the database finds them.
            q = q.where(
                or_(
                    *[
                        literal_column(_as_text(table, c)).op("~")(_PG_MAYBE)
                        for c in cols
                    ]
                )
            )
        labels: dict = {}
        conn = await db.connection()
        for i, row in enumerate((await db.execute(q)).mappings().all()):
            if i % PAGE == PAGE - 1:
                await asyncio.sleep(0)  # the server answers in between
            row = dict(row)
            more: list[Any] = []
            kind: list[Any] | None = None
            if table == "profile_answers":
                # A custom field's label is its words; a catalog field's own
                # key says what it is.
                uid = row.get("user_id")
                if uid not in labels:
                    labels[uid] = await store._labels(db, uid)
                more = [labels[uid].get(row.get("field_key"))]
                kind = store.kind_of(row.get("field_key"))
            bad = [
                c
                for c in cols
                if row_holds_ssn(table, row, row.get(c), words=more, kind=kind)
            ]
            if not bad:
                continue
            n += 1
            if dry:
                continue
            where = [k == row[k.name] for k in pk]
            # Long text that only mentions one: the number alone is replaced.
            fixed = {
                c: scrub_ssn(row[c])
                for c in bad
                if is_long_text(row[c])
                and not row_holds_ssn(
                    table, row, scrub_ssn(row[c]), words=more, kind=kind
                )
            }
            if fixed and len(fixed) == len(bad):
                await conn.execute(t.update().where(*where).values(fixed))
            elif table == "profile_answer_history":
                if any(c.startswith("old_") for c in bad):
                    bad = sorted({*bad, *[c for c in cols if c.startswith("old_")]})
                await conn.execute(t.update().where(*where).values(dict.fromkeys(bad)))
            else:
                await conn.execute(t.delete().where(*where))
    return n


def _clean_rows(table: str, cols: list[str], rows: list[dict]) -> list[tuple]:
    """One page of rows through the app's rule (plain Python, no database:
    run in a worker thread). For each row that holds one: (the row, its new
    values, whether the whole row goes)."""
    t = Base.metadata.tables[table]
    out: list[tuple] = []
    for row in rows:
        new: dict[str, Any] = {}
        gone = False
        for c in cols:
            value = row[c]
            if value is None:
                continue
            clean = clean_value(table, c, value)
            if clean == value:
                continue
            if c in ROWS_GO.get(table, ()):
                gone = True
                break
            new[c] = None if clean == "" and t.c[c].nullable else clean
        if gone or new:
            out.append((row, new, gone))
    return out


async def _echo_table(
    db: AsyncSession, table: str, pg: bool, *, functions: bool = False
) -> int:
    """One table of guarded text: the database finds the rows that could
    hold one; the app's rule rewrites them (the number alone). A page of
    rows at a time, the rule in a worker thread, so the server is never held
    up. A table in ``KEPT_AS_IS`` is only counted, never written."""
    t = Base.metadata.tables[table]
    cols = [c for c in ECHO_COLUMNS[table] if c in t.c]
    pk = list(t.primary_key.columns)
    if not cols or not pk:
        return 0
    base = select(*pk, *[t.c[c] for c in cols]).order_by(*pk).limit(PAGE)
    if pg:
        base = base.where(or_(*[_maybe(table, c, functions) for c in cols]))
    keep = table in KEPT_AS_IS
    n = 0
    last: tuple | None = None
    while True:
        q = base if last is None else base.where(tuple_(*pk) > last)
        rows = [dict(r) for r in (await db.execute(q)).mappings().all()]
        if not rows:
            break
        last = tuple(rows[-1][k.name] for k in pk)
        found = await asyncio.to_thread(_clean_rows, table, cols, rows)
        n += len(found)
        if found and not keep:
            # Straight to the table: these values are already clean.
            conn = await db.connection()
            for row, new, gone in found:
                where = [k == row[k.name] for k in pk]
                if gone:
                    await conn.execute(t.delete().where(*where))
                else:
                    await conn.execute(t.update().where(*where).values(new))
        await db.commit()
        if len(rows) < PAGE:
            break
    return n


async def scrub(session_factory: async_sessionmaker[AsyncSession] | None = None) -> int:
    """Remove every Social Security number from what the app keeps. Returns
    how many rows were touched. Never raises: a failed scrub is logged
    (without any value) and tried again at the next start."""
    if session_factory is None:
        from app.database import AsyncSessionLocal

        session_factory = AsyncSessionLocal
    n = 0
    left = 0
    failed = 0
    try:
        async with session_factory() as db:
            pg = db.get_bind().dialect.name == "postgresql"
            functions = pg and await _has_functions(db)
            # Each part is kept by itself: one table that cannot be read
            # never undoes the rest.
            parts: list[tuple[str, str | None]] = [("answers", None)]
            parts += [(t, t) for t in sorted(ECHO_COLUMNS) if t not in SKIPPED]
            for name, table in parts:
                try:
                    if table is None:
                        n += await _answers(db, pg)
                    elif table in KEPT_AS_IS:
                        left += await _echo_table(db, table, pg, functions=functions)
                    else:
                        n += await _echo_table(db, table, pg, functions=functions)
                    await db.commit()
                except Exception as exc:  # noqa: BLE001 - the next part still runs
                    failed += 1
                    await db.rollback()
                    logger.error("ssn scrub failed (%s): %s", name, type(exc).__name__)
    except Exception as exc:  # noqa: BLE001 - never stops the server starting
        logger.error("ssn scrub failed: %s", type(exc).__name__)
        return n
    global _counted
    _counted = None
    logger.info(
        "ssn scrub: %d row(s) cleaned%s%s",
        n,
        f"; {left} row(s) of saved jobs and résumés look like they hold one"
        " and were left as they are"
        if left
        else "",
        f" ({failed} part(s) failed)" if failed else "",
    )
    return n


# ── The standing proof ────────────────────────────────────────────────────
_counted: tuple[float, int] | None = None
_COUNT_EVERY_S = 600


def line(n: int) -> str:
    return f"Social Security numbers stored: {n}"


async def count_in(db: AsyncSession) -> int:
    """How many saved answers hold a Social Security number right now (the
    answer tables, by the same rule every reader uses). A count only."""
    pg = db.get_bind().dialect.name == "postgresql"
    return await _answers(db, pg, dry=True)


async def count(session_factory: async_sessionmaker[AsyncSession] | None = None) -> int:
    if session_factory is None:
        from app.database import AsyncSessionLocal

        session_factory = AsyncSessionLocal
    async with session_factory() as db:
        return await count_in(db)


async def health_line(db: AsyncSession) -> dict[str, Any]:
    """The admin health page's line (counted at most every ten minutes)."""
    global _counted
    now = time.monotonic()
    if _counted is None or now - _counted[0] > _COUNT_EVERY_S:
        try:
            _counted = (now, await count_in(db))
        except Exception as exc:  # noqa: BLE001 - a health line never breaks the page
            logger.error("ssn count failed: %s", type(exc).__name__)
            return {
                "name": "Social Security numbers stored",
                "status": "degraded",
                "detail": "Couldn't count just now.",
            }
    n = _counted[1]
    return {
        "name": line(n),
        "status": "healthy" if n == 0 else "down",
        "detail": None
        if n == 0
        else "The clean-up removes them at the next start, or within a day.",
    }
