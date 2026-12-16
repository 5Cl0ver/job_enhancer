# Implementation Plan: Career profile, step one: one profile and one answer store

**Branch**: `083-career-profile-store` (not created yet) | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Status**: Ready for the owner's approval. Not built.

## Summary

Add a profile service (`backend/app/profile/`) with a fixed field catalog and one answer store: five new tables and two new columns, in one Alembic revision. A lossless import moves `application_profiles`, `custom_answers`, `profile_facts` and typed `taught_fields` answers into the store. It has a dry run, an apply and a write-back rollback, per user or for all users.

Every backend reader and writer moves behind the service when the store is on for a user. The old endpoints keep their exact shapes, so Job Catcher and the web app need no code change in this step. New `/v1/profile` endpoints serve search-and-fix, and later steps plug into the `Matcher`, `FieldSuggester` and `LearningEvent` interfaces. A switch (`off` / `shadow` / `on`) and a per-user cutover mark make each step reversible.

## Technical Context

- **Language/Version**: Python 3.11 (FastAPI backend). No frontend or extension code changes in this step, apart from tests.
- **Primary Dependencies**: SQLAlchemy 2 async, Alembic, Pydantic v2. No new packages. The cleaner uses only the standard library (`unicodedata`, `re`).
- **Storage**: Supabase Postgres:
  - 5 new tables: `profile_custom_fields`, `profile_answers`, `profile_answer_history`, `profile_wordings`, `profile_import_runs`.
  - 2 new columns: `users.profile_store_since` and `taught_fields.field_key`.
  - 1 `AppSetting` row: `profile_store`.
  - Legacy tables are kept and never emptied.
- **Testing**:
  - pytest on in-memory SQLite. Use the JSON type, and give partial indexes both `postgresql_where` and `sqlite_where`.
  - The extension's vitest suite and Playwright e2e, run unchanged against the store.
  - A Chrome test by hand ([quickstart.md](quickstart.md)).
- **Target Platform**: the web app, the Job Catcher MV3 extension and the Claude connector (MCP). All three read through the backend.
- **Project Type**: web application (backend, frontend and extension).
- **Performance Goals**:
  - The bundle's `changed: false` reply takes under 50 ms.
  - A full bundle for 1,000 answers builds in under 400 ms.
  - `/v1/profile/search` answers in under 150 ms for 1,000 answers and 94 fields.
- **Constraints**:
  - $0 hosting.
  - Nothing sensitive goes to any AI.
  - Old endpoints answer byte-for-byte the same when the switch is off.
  - No legacy data is deleted in this step.
- **Scale/Scope**: the owner plus friends (fewer than 100 users, each with up to a few thousand answers). One migration, about 14 new backend modules and about 20 changed call sites.

## Constitution Check

| Principle | Check | Status |
|---|---|---|
| I. Portfolio quality | A typed catalog, a lossless migration with a dry run, a strangler-pattern cutover and a round-trip test are strong portfolio points | Pass |
| II. User-centric | Fixes the fills the owner reports (pay, email, history, facts) with no new screens to learn. Search-and-fix lands as an API for the step-3 screens. | Pass |
| III. AI | No new AI calls. The AI fallback is an interface only (`NullSuggester`). `ai_safe_answers` is the one list AI code may read. | Pass |
| IV. Security and privacy | Sensitive fields never reach AI or Claude text. Secrets are refused and never imported. Shared rows hold wordings only, never answers. Import reports hold no values. RLS is on the new tables. The export includes them, and deleting an account deletes them (CASCADE). | Pass |
| V. Tests | Every task starts with a failing test. Golden tests compare the old endpoints off and on. A legacy → store → legacy round-trip test and a migration test are included. | Pass |
| VI. Clean architecture | One package owns the store, and nothing else imports its models. Routers call the service. Adapters keep old contracts. | Pass |
| VII. Simplicity | The catalog ships as a code file, not a table. Matching is exact only (rules come in step 2). There is no dual write: rollback is a write-back. One switch. | Pass |

No violations, so Complexity Tracking stays empty.

## Project Structure

### Documentation
```
specs/083-career-profile-store/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md  handoff.md
├── catalog-v1.json            (copied to backend/app/profile/catalog_v1.json)
├── readers-writers.md         (every reader and writer, file:line, what changes)
└── contracts/api.md
```

### Source code
```
backend/app/profile/                     NEW package (contracts section 1)
  __init__.py catalog.py catalog_v1.json clean.py synonyms_en.json models.py
  store.py read.py write.py search.py legacy.py migrate.py shared.py switch.py
  interfaces.py MANIFEST.md
backend/app/api/v1/profile.py            NEW router /v1/profile (contracts section 2)
backend/app/api/v1/admin.py              + profile-import, profile-store routes
backend/app/main.py                      mount router; daily job shared.promote
backend/app/models/__init__.py           import profile.models so Alembic sees them
backend/app/models/user.py               + profile_store_since
backend/app/models/taught_field.py       + field_key
backend/alembic/versions/g083a1b2c3d4_profile_store.py   NEW
backend/app/api/v1/users.py              application-profile, custom-answers, export → adapters
backend/app/api/v1/looking_for.py        → adapters
backend/app/api/v1/apply.py              profile-facts → adapters
backend/app/api/v1/autofill.py           bundle → read.autofill_bundle; taught → also field_key and answer
backend/app/services/autofill_bundle.py  branch on uses_store
backend/app/services/master_profile.py   profile_text → read.master_profile_text
backend/app/services/apply_learn.py      learn/forget/unforget → write API
backend/app/services/personal_answers.py → read.personal_details
backend/app/services/apply_runs.py       brief, record_answers → read/write API
backend/app/services/actions/profile.py  add_fact/edit_fact confirm → set_answer
backend/app/services/effective_settings.py  profile pay → read.search_settings
backend/app/services/cover_letters.py    header → tailoring_context
backend/app/services/person_names.py, apply_resume.py, apply_driver.py  name/contact → tailoring_context
backend/app/services/ai_boost.py, boost_rules.py, fill_assist.py  → personal_details / ai_safe_answers
backend/app/services/onboarding.py       "profile reviewed" tick reads the store
backend/app/mcp_server.py                tool docs mention the store; signatures unchanged
backend/tests/…                          see quickstart.md, "Automated tests"
```
Every line above is listed with its file:line in [readers-writers.md](readers-writers.md). That file is the checklist: each row is a task in [tasks.md](tasks.md).

## Delivery: four pull requests, each safe to merge alone

| PR | Contents | Switch after merge |
|---|---|---|
| 1. Store and catalog | The migration, models, catalog, cleaner, store/write/read/search, `/v1/profile` routes (they answer 409 while off), interfaces, and their tests | `off`. Nothing reads the store yet. |
| 2. Import | `legacy.py` mapping, `migrate.py` (dry run, apply, rollback), admin routes, round-trip and idempotence tests | `off`. The admin can dry-run on production. |
| 3. Readers and writers | Every row in readers-writers.md behind `uses_store`, the bundle rules, shadow mode, golden tests (off = today; on = today plus the intended differences) | `off`, then `shadow` |
| 4. Shared wordings and code map | `shared.py` and its daily job, the code-map updates, the README line | `shadow` |

Each PR is opened as a draft, reviewed (`/code-review`), and fixed until green, then marked ready. None is merged until the owner says okay (handoff.md).

## Intended differences (store on vs today)

These are the only differences the golden tests allow. Everything else must match.

1. Bundle `email` and the master-profile Email line are `contact.email`, not the sign-in email, when they differ (D11).
2. Bundle `profile.desired_salary` comes from `pay.expected`. No `site|` answer carries pay (D2, D10).
3. Bundle `history` and `years_experience` come from the master résumé (D12).
4. Bundle `answers` gains one entry per confirmed fact and per extra user wording (D22).
5. The bundle gains `catalog_version` and `fields`, and `BUNDLE_SHAPE` becomes `"083"`.
6. An `@key` custom answer that duplicated a profile column is served from the one answer, so both readers see the same value.
7. `GET /v1/profile-facts` ids are answer ids for new facts (old ids still resolve).
8. The master profile text leaves out sensitive lines (work authorization, sponsorship, citizenship; US3.5) and shows one pay line instead of two (research, Notes from the build 9).

## Rollout

1. Merge PR 1 and PR 2. Deploy with the switch `off`.
2. Run the admin dry run for all users. Read the reports:
   - every legacy row is placed;
   - `skipped_secret` and `skipped_junk` look right;
   - the `needs_look` items make sense.

   Fix the mapping and repeat until the reports are clean.
3. Merge PR 3. Set the switch to `shadow` for a day. Read the logged differences (keys only); each one must be in "Intended differences".
4. `apply` the import for the owner only. Run the Chrome test ([quickstart.md](quickstart.md)) with the switch `on` (the store serves only users with `profile_store_since`, so only the owner moves).
5. After the owner's okay, `apply` for all users. Watch the bundle error rate and the fill records' `verified_rate` (spec 060) for a week, and compare it with the week before.
6. Merge PR 4. Removing the legacy tables is a later spec, at least one release after step 5.

## Rollback

There are three levels. Each is quick, and none needs a deploy.

1. **One user**: `POST /v1/admin/profile-import {mode: "rollback", user_id}`. This rewrites that user's legacy rows from the store, including every change made since the import, and clears `profile_store_since`. The user is then served by today's code at once.
2. **Everyone**: `PUT /v1/admin/profile-store {mode: "off"}` stops all store reads and writes immediately. Then run `rollback` for all users, so changes made while it was on reach the legacy tables.
3. **The schema**: `alembic downgrade f082a1b2c3d4` drops the new tables and columns. Run it only after level 2, because it deletes the store.

The write-back is safe because:
- the import never deletes or changes legacy rows;
- the round-trip test proves legacy → store → legacy is lossless;
- the write-back covers every legacy column and key in data-model section 9.

Values that exist only in the store and have no legacy home are left in the store and listed in the rollback report: wording links, history beyond the newest value, and custom-field merges. They are not lost, and they come back if the store is switched on again.

## Code map update (part of PR 4; the exact text to add)

**New `backend/app/profile/MANIFEST.md`**: one table row per module from contracts section 1, with the rule "Only this package imports the profile models; routers and services call `read`/`write`/`search`."

**`backend/app/MANIFEST.md`**, in the Layers table, add the row:
`| profile/ | The career profile (spec 083): field catalog, the one answer store, search, legacy adapters and the import. Every profile read and write goes through it. |`

**`backend/app/models/MANIFEST.md`**: add rows for the five tables and the two new columns. Mark `application_profiles`, `custom_answers` and `profile_facts` as "legacy since 083: read and written through `app/profile/legacy.py` when the store is on; removed in a later spec".

**`backend/app/services/MANIFEST.md`**: in the rows for `autofill_bundle`, `master_profile`, `apply_learn`, `personal_answers`, `apply_runs`, `effective_settings` and `actions/profile`, add "(083: reads/writes through `app/profile` when the store is on)".

**`backend/app/api/MANIFEST.md`**: add the `/v1/profile` routes and the two admin routes.

**`backend/app/schemas/MANIFEST.md`**: add `schemas/profile.py` (ProfileView, FieldView, Hit, AnswerOut, HistoryOut, WordingOut).

**`docs/architecture.md`**:
- In section 4 (data flow), add a paragraph: "Career profile (spec 083): one answer per field in `profile_answers`, typed by a fixed catalog that ships with the code. Job Catcher, Claude, cover letters, résumés and search read the same answers through `app/profile`; old endpoints are adapters. A changed answer applies everywhere unless it belongs to one job."
- In section 8 (key decisions), add the line: "**One answer store behind a fixed catalog** → every reader sees the same value; the strangler switch (`profile_store`) and a write-back rollback make the move reversible."

**`extension/MANIFEST.md`**: add one line, "The bundle's `answers` and `profile` are served from the 083 store; shape unchanged."

The coding chat keeps these current with Serena as it edits (handoff.md).
