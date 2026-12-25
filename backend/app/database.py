"""Async SQLAlchemy engine and session factory (Supabase PostgreSQL)."""

from collections.abc import AsyncGenerator
from contextlib import suppress
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import settings
from app.utils.log_scrub import no_row_detail  # noqa: F401 - used by callers too

# Supavisor / PgBouncer (transaction mode) requires
# prepared_statement_cache_size=0. Pool settings only apply to Postgres —
# tests run on in-memory SQLite, which rejects them.
# hide_parameters (spec 092): a failed statement's values (a saved answer, a
# profile field) never reach an exception's text, a log line or a bug report.
_engine_kwargs: dict[str, Any] = {"echo": settings.debug, "hide_parameters": True}
if settings.database_url.startswith("postgresql"):
    _engine_kwargs.update(
        connect_args={
            "ssl": "require",
            "prepared_statement_cache_size": 0,
        },
        pool_size=5,
        max_overflow=5,
        pool_timeout=30,
        pool_recycle=1800,
        pool_pre_ping=True,
    )

engine = create_async_engine(settings.database_url, **_engine_kwargs)


def strip_row_detail(context: Any) -> None:
    """Spec 093: when the database refuses or fails a write, Postgres puts
    the whole row in the error's text ("DETAIL: Failing row contains
    (...)"), which ``hide_parameters`` does not remove. The error keeps its
    kind and its constraint's name; the row is taken out before anything can
    log it or answer with it."""
    for exc in (context.sqlalchemy_exception, context.original_exception):
        args = getattr(exc, "args", None)
        if not args:
            continue
        # Never turn one error into another.
        with suppress(Exception):
            exc.args = tuple(
                no_row_detail(a) if isinstance(a, str) else a for a in args
            )
    orig = context.original_exception
    cause = getattr(orig, "__cause__", None)
    for exc in (orig, cause):
        # asyncpg keeps the row on the error itself too.
        if isinstance(getattr(exc, "detail", None), str):
            with suppress(Exception):
                exc.detail = None
        args = getattr(exc, "args", None)
        if exc is cause and args:
            with suppress(Exception):
                exc.args = tuple(
                    no_row_detail(a) if isinstance(a, str) else a for a in args
                )


event.listen(engine.sync_engine, "handle_error", strip_row_detail)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency that yields a database session."""
    async with AsyncSessionLocal() as session:
        yield session
