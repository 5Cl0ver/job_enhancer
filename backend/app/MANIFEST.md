# Backend Application Manifest (`backend/app/`)

The FastAPI application — the backend's root. It's **layered**: requests enter
through `api/`, which calls `services/` (business logic), which read/write
`models/` (the database). `schemas/` define the typed request/response contract;
`middleware/` handles auth. Each layer has its own `MANIFEST.md`.

See [docs/architecture.md](../../docs/architecture.md) for the end-to-end request
lifecycle.

## Top-level files
| File | Purpose |
|---|---|
| `main.py` | Builds the FastAPI app: CORS, rate limiting, exception handlers (the last-resort 500 handler also keeps the error in Bugs & ideas, spec 032, and can never raise or loop), mounts the `/v1` routers, `/health` (`{status, version}`), and starts the APScheduler background jobs (in the lifespan; `health_watch` every 15 min; spec 084: `profile_matcher_shadow_purge` daily) |
| `version.py` | `api_version()`: the deployed commit (Render's `RENDER_GIT_COMMIT`, 7 characters) or `dev`; on `/health` and every caught report |
| `config.py` | Settings loaded from `.env` (Pydantic `BaseSettings`): `DATABASE_URL`, `SUPABASE_URL`, external API keys, CORS origins, `ADMIN_EMAIL`, `AI_MATCH_RPM` (spec 084: the AI fallback's server-wide requests a minute, default 30) |
| `database.py` | Async SQLAlchemy engine + session factory; `get_db` dependency (Supabase Postgres, SSL, pooler-safe) |
| `__init__.py` | Package marker |

## Layers (each folder has its own MANIFEST)
| Folder | Responsibility |
|---|---|
| `api/` | HTTP endpoints (FastAPI routers), grouped under `/v1` |
| `schemas/` | Pydantic request/response models — the API contract |
| `services/` | Business logic (async functions). `services/sources/` = pluggable job-source adapters |
| `models/` | SQLAlchemy ORM models (database tables) |
| `profile/` | The career profile (spec 083): field catalog, the one answer store, search, legacy adapters and the import. Every profile read and write goes through it. |
| `middleware/` | Auth dependency — verifies Supabase JWTs via JWKS |
| `utils/` | Small helpers (e.g. `rate_limit.py`; `web_address.py`: a link the app keeps must be on a public host, spec 040) |

## How a request flows
```
HTTP request
  → api/ router        (validates with schemas/, auth via middleware/)
  → services/ logic    (may call services/sources/ for external job data)
  → models/ via database.py   (read/write Postgres)
  → schemas/ serialize the response → JSON
```

## Sibling directories (outside `app/`)
| Dir / file | Purpose |
|---|---|
| `alembic/` | Database migrations (`versions/`); run `alembic upgrade head` |
| `tests/` | pytest suite (runs on in-memory SQLite) |
| `scripts/` | Dev utilities (e.g. `seed_dev.py` loads sample jobs) |
| `pyproject.toml` | Dependencies + tooling (ruff, pytest) |
| `Dockerfile` | Container image for the Render deploy |

## Feature switches (spec 088)

Every Job Catcher feature is on for every account by default. Admin can turn each one off on the Admin page.
