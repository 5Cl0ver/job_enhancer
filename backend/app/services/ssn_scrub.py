"""The scrub that runs at every start (spec 092): any Social Security number
found in a saved answer is removed, again.

The migration (alembic n092a1b2c3d4) removed what was there, and the
database's own CHECK constraints refuse new ones. This job repeats the
scrub at boot all the same: for a database restored from an older backup,
for the rules the database cannot check (nine digits under an ID box's
words), and for the text that only echoes answers. It is idempotent (a
second run finds nothing), cheap (on Postgres the database finds the rows,
one look per table; only those are read) and logs only how many, never
what.

Answer rows (``profile_answers``, ``custom_answers``, ``taught_fields``,
``profile_facts``) go whole; a history row keeps its place with the value
blanked; a pending request or a cached AI reply that holds one goes; in
echo text (an apply run's notes, a bug report) only the number is replaced.

The tables and columns are the ones the write net knows
(``app.models.ssn_events``): one list, shared with the migration.
"""

from __future__ import annotations

import logging

from sqlalchemy import JSON, delete, literal_column, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Base
from app.models.ssn_events import (
    ANSWER_COLUMNS,
    ECHO_COLUMNS,
    ROWS_GO,
    removed_columns,
    scrubbed_columns,
)
from app.services.ssn_guard import PG_SSN_SHAPE, REMOVED, pg_text

logger = logging.getLogger(__name__)

# Nine digits and nothing else: the rows worth reading for the nine-digit
# rule (which needs the box's words, so Python decides).
_PG_NINE = r"^[^0-9A-Za-z]{0,3}([0-9][^0-9A-Za-z]{0,3}){8}[0-9][^0-9A-Za-z]{0,3}$"
# The whole answer is 3-2-4 with any marks between (``ssn_guard.SSN_LOOSE``).
_PG_LOOSE = (
    r"^[^0-9A-Za-z]{0,3}[0-9]{3}[^0-9A-Za-z]{1,3}[0-9]{2}[^0-9A-Za-z]{1,3}[0-9]{4}"
    r"[^0-9A-Za-z]{0,3}$"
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


def _models() -> dict[str, type]:
    return {
        m.class_.__tablename__: m.class_
        for m in Base.registry.mappers
        if getattr(m.class_, "__tablename__", None) in ANSWER_COLUMNS
    }


async def _answers(db: AsyncSession, pg: bool) -> int:
    """The answer tables: rows the load check marks (``ssn_events``) go."""
    n = 0
    for table, model in _models().items():
        cols = ANSWER_COLUMNS[table][0]
        q = select(model)
        if pg:
            # Only the rows that could be one: the database finds them.
            q = q.where(
                or_(
                    *[
                        literal_column(
                            pg_text(f"{table}.{c}", is_json=is_json(table, c))
                        ).op("~")(shape)
                        for c in cols
                        for shape in (PG_SSN_SHAPE, _PG_NINE, _PG_LOOSE)
                    ]
                )
            )
        pk = list(model.__table__.primary_key.columns)
        labels: dict = {}
        for row in (await db.scalars(q)).all():
            bad = removed_columns(row)
            if not bad and table == "profile_answers":
                # Nine digits under a custom field named like an ID box.
                from app.profile import store

                if row.user_id not in labels:
                    labels[row.user_id] = await store._labels(db, row.user_id)
                if store.holds_ssn(row, labels[row.user_id]):
                    bad = cols
            where = [c == getattr(row, c.key) for c in pk]
            fixed = scrubbed_columns(row)
            if fixed and not bad:
                # Long text that mentioned one: the number alone is replaced.
                await db.execute(
                    update(model)
                    .where(*where)
                    .values({c: getattr(row, c) for c in fixed})
                )
                n += 1
                continue
            if not bad:
                continue
            if table == "profile_answer_history":
                await db.execute(update(model).where(*where).values(dict.fromkeys(bad)))
            else:
                await db.execute(delete(model).where(*where))
            n += 1
    return n


async def _echo_table(db: AsyncSession, table: str) -> int:
    """One table of echo text (Postgres): a row that only holds one goes
    (``ROWS_GO``); elsewhere the number alone is replaced, in place."""
    shape = {"shape": PG_SSN_SHAPE}
    if table in ROWS_GO:
        where = " OR ".join(f"{pg_whole(table, c)} ~ :shape" for c in ROWS_GO[table])
        res = await db.execute(
            text(f"DELETE FROM {table} WHERE {where}"),  # noqa: S608
            shape,
        )
        return res.rowcount or 0
    cols = ECHO_COLUMNS[table]
    # One look per table; the per-column work only when it found one.
    where = " OR ".join(f"{pg_whole(table, c)} ~ :shape" for c in cols)
    found = await db.scalar(
        text(f"SELECT 1 FROM {table} WHERE {where} LIMIT 1"),  # noqa: S608
        shape,
    )
    if not found:
        return 0
    n = 0
    for col in cols:
        src = pg_whole(table, col)
        params = dict(shape)
        new = blank_sql(table, col)
        if new is None:
            new = f"regexp_replace({src}, :shape, :mark, 'g')"
            params["mark"] = REMOVED
            if is_json(table, col):
                new = f"CAST({new} AS json)"
        res = await db.execute(
            text(
                f"UPDATE {table} SET {col} = {new}"  # noqa: S608
                f" WHERE {src} ~ :shape"
            ),
            params,
        )
        n += res.rowcount or 0
    return n


async def scrub(session_factory: async_sessionmaker[AsyncSession] | None = None) -> int:
    """Remove every Social Security number from saved answers. Returns how
    many rows were touched. Never raises: a failed scrub is logged (without
    any value) and tried again at the next start."""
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
            parts = [("answers", None)]
            if pg:
                parts += [(t, t) for t in {**ROWS_GO, **ECHO_COLUMNS}]
            for name, table in parts:
                try:
                    if table is None:
                        n += await _answers(db, pg)
                    else:
                        n += await _echo_table(db, table)
                    await db.commit()
                except Exception as exc:  # noqa: BLE001 - the next part still runs
                    failed += 1
                    await db.rollback()
                    logger.error("092 scrub failed (%s): %s", name, type(exc).__name__)
    except Exception as exc:  # noqa: BLE001 - never stops the server starting
        logger.error("092 scrub failed: %s", type(exc).__name__)
        return n
    logger.info(
        "092 scrub: %d saved answer(s) removed%s",
        n,
        f" ({failed} part(s) failed)" if failed else "",
    )
    return n
