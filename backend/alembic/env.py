"""Alembic migration environment — async SQLAlchemy with Neon PostgreSQL."""

import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.config import settings

# Import all models so Alembic can detect them
from app.models import Base  # noqa: F401  # also imports all model subclasses

config = context.config
fileConfig(config.config_file_name)  # type: ignore[arg-type]

# Override sqlalchemy.url from settings (not alembic.ini plain text)
config.set_main_option("sqlalchemy.url", settings.database_url)

target_metadata = Base.metadata


def do_run_migrations(connection):  # type: ignore[no-untyped-def]
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    url = config.get_main_option("sqlalchemy.url") or ""
    # asyncpg-only options; SQLite (migration tests) takes none.
    connect_args = (
        {"ssl": "require", "prepared_statement_cache_size": 0}
        if url.startswith("postgresql")
        else {}
    )
    # A Postgres on this very machine (the migration tests' throwaway
    # database) has no TLS to ask for.
    if "@127.0.0.1:" in url or "@localhost:" in url:
        connect_args.pop("ssl", None)
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section),  # type: ignore[arg-type]
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        connect_args=connect_args,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode without a DB connection."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
