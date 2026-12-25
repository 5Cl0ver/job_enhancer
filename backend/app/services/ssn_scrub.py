"""The scrub that runs at every start and once a day (specs 092, 093): any
Social Security number found in what the app keeps is removed, again. And
the count behind the admin's line "Social Security numbers stored: 0".

The migrations (alembic n092a1b2c3d4, o093a1b2c3d4) removed what was there,
and the database's own CHECK constraints refuse new ones. This job repeats
the scrub all the same: for a database restored from an older backup, for
the rules the database cannot check (a box's words in another table, the
last four digits under "SSN"), and for the text that only echoes answers.
It is idempotent (a second run finds nothing), cheap (on Postgres the
database finds the rows worth reading; only those are read) and logs only
how many, never what.

Answer rows (``profile_answers``, ``custom_answers``, ``taught_fields``,
``profile_facts``) go whole; a history row keeps its place with the value
blanked; a pending request or a cached AI reply that holds one goes; in
every other guarded text column (a note, a bug report, an apply run, a
résumé's text) only the number is replaced, by the same Python rule the
write net uses, so every other character stays as it was.

The tables and columns are the ones the write net knows
(``app.models.ssn_events``): one list.

Not read at rest: the text of job postings and e-mail subjects taken from
outside (``SKIPPED``: large, and never an answer of the user's; they are
scrubbed as they are written and again on their way out), and saved pages
(packed bytes: scrubbed before they are kept and again when handed out).
"""

from __future__ import annotations

import logging
import time
from typing import Any

from sqlalchemy import JSON, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Base
from app.models.ssn_events import (
    ANSWER_COLUMNS,
    ECHO_COLUMNS,
    ROWS_GO,
    clean_value,
    row_holds_ssn,
)
from app.services.ssn_guard import is_long_text, pg_json, pg_text, scrub_ssn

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
# What could be one: four digits in a row, a character that is not plain
# ASCII (a digit of another script, a dash look-alike), or two mask marks.
# The database finds these rows; the app's own rule decides.
_PG_MAYBE = r"[0-9]{4}|[^[:ascii:]]|[xX*#_?]{2}|[0-9][^0-9A-Za-z]{1,3}[0-9]"
# In free text: digits enough for one, or a mask and four digits.
_PG_TEXT_MAYBE = (
    r"([0-9][^0-9A-Za-z]{0,3}){8}[0-9]|[xX*#_?\u2022]{2}[^0-9A-Za-z]{0,3}[0-9]{4}"
    r"|[^[:ascii:]]{2}"
    r"|(last|final|ending|ends)[^0-9]{1,40}[0-9]{4}"
)


def blank_sql(table: str, column: str) -> str | None:
    """A profile field that held one goes blank (NULL), never "[removed]":
    it is filled into forms as it is. None: replace in place instead."""
    if table != "application_profiles" or is_json(table, column):
        return None
    return "NULL" if Base.metadata.tables[table].c[column].nullable else "''"


def is_json(table: str, column: str) -> bool:
    return isinstance(Base.metadata.tables[table].c[column].type, JSON)


def pg_whole(table: str, column: str) -> str:
    """A column as the whole text to search and replace in (Postgres)."""
    return pg_text(column, is_json=is_json(table, column), whole=True)


def _as_text(table: str, column: str) -> str:
    """A column read as text, whatever its type (Postgres). A JSON column
    through jsonb, which undoes its escapes (a dash look-alike is stored as
    its escape, whose own digits would hide the number)."""
    if is_json(table, column):
        return pg_json(f"{table}.{column}", whole=True)
    return f"CAST({table}.{column} AS text)"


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
        for row in (await db.execute(q)).mappings().all():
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


async def _echo_table(db: AsyncSession, table: str, pg: bool) -> int:
    """One table of guarded text: the database finds the rows that could
    hold one; the app's rule rewrites them (the number alone)."""
    t = Base.metadata.tables[table]
    cols = [c for c in ECHO_COLUMNS[table] if c in t.c]
    pk = list(t.primary_key.columns)
    if not cols or not pk:
        return 0
    q = select(*pk, *[t.c[c] for c in cols])
    if pg:
        q = q.where(
            or_(
                *[
                    literal_column(_as_text(table, c)).op("~*")(_PG_TEXT_MAYBE)
                    for c in cols
                ]
            )
        )
    n = 0
    for row in (await db.execute(q)).mappings().all():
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
        if not gone and not new:
            continue
        where = [k == row[k.name] for k in pk]
        # Straight to the table: these values are already clean.
        conn = await db.connection()
        if gone:
            await conn.execute(t.delete().where(*where))
        else:
            await conn.execute(t.update().where(*where).values(new))
        n += 1
    return n


async def scrub(session_factory: async_sessionmaker[AsyncSession] | None = None) -> int:
    """Remove every Social Security number from what the app keeps. Returns
    how many rows were touched. Never raises: a failed scrub is logged
    (without any value) and tried again at the next start."""
    if session_factory is None:
        from app.database import AsyncSessionLocal

        session_factory = AsyncSessionLocal
    n = 0
    failed = 0
    try:
        async with session_factory() as db:
            pg = db.get_bind().dialect.name == "postgresql"
            # Each part is kept by itself: one table that cannot be read
            # never undoes the rest.
            parts: list[tuple[str, str | None]] = [("answers", None)]
            parts += [(t, t) for t in sorted(ECHO_COLUMNS) if t not in SKIPPED]
            for name, table in parts:
                try:
                    if table is None:
                        n += await _answers(db, pg)
                    else:
                        n += await _echo_table(db, table, pg)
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
        "ssn scrub: %d row(s) cleaned%s",
        n,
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
