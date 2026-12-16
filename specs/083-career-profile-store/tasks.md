# Tasks: Career profile, step one: one profile and one answer store

**Input**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md), [readers-writers.md](readers-writers.md), [catalog-v1.json](catalog-v1.json)

Rules for every task:
- Write the failing test first, then make it pass.
- Paths are from the repo root. `[P]` means the task can run in parallel with the others marked `[P]` in its phase.
- `W`/`R` numbers point to rows in readers-writers.md, which give the file:line and the change.
- When a task changes what a module does, update that folder's `MANIFEST.md` in the same commit.

## Phase 1: Setup (PR 1)

- [X] T001 Create the folder specs/083-career-profile-store/ with these spec files. Copy catalog-v1.json to backend/app/profile/catalog_v1.json.
- [X] T002 Write the migration test backend/tests/test_migration_profile_store.py, then the revision backend/alembic/versions/g083a1b2c3d4_profile_store.py (data-model section 8). The test covers upgrade, the five tables, the two columns, each unique index rejecting a duplicate, downgrade, and offline Postgres SQL rendering.
- [X] T003 Add the models in backend/app/profile/models.py. Add `users.profile_store_since` in backend/app/models/user.py and `taught_fields.field_key` in backend/app/models/taught_field.py. Import the profile models in backend/app/models/__init__.py.

## Phase 2: Foundation: catalog, cleaner, store (PR 1)

- [X] T004 [P] Write tests/test_profile_catalog.py, then backend/app/profile/catalog.py. The test checks that every key is unique and dotted, every section exists, types and options are valid, every `legacy.column` exists on ApplicationProfile, `derived` fields have a rule, and sensitive fields have no examples shared beyond the catalog.
- [X] T005 [P] Write tests/test_profile_clean.py against backend/tests/data/clean_vectors.json, then backend/app/profile/clean.py and synonyms_en.json (contracts section 1.4). The vectors cover accents, full-width characters, non-Latin scripts kept as-is, punctuation, required-star stripping, and "How old are you?" and "Age" giving the same text. Also check that `legacy_key` equals today's `normalizeQuestion` on the extension's own test strings.
- [X] T006 Write tests/test_profile_store.py, then backend/app/profile/store.py and switch.py. Covered: insert, update with history (50 kept), soft forget, restore, the partial unique indexes, and `uses_store` (setting × `profile_store_since`).
- [X] T007 Write tests/test_profile_write.py, then backend/app/profile/write.py: `set_answer` with its 9 rules (contracts section 1.2), plus `forget`, `confirm`, `restore`, `mark_used`, wording link and unlink, custom fields and `merge`. Each rule gets its own test, including: secrets refused; junk refused; Claude never overwrites a user answer; a sensitive answer from Claude is unconfirmed and needs a look; a job-scope answer never changes the everywhere answer; a forgotten answer is not re-added by `claude`.
- [X] T008 Write tests/test_profile_read.py, then backend/app/profile/read.py: `get_profile`, `answer_for`, `values`, `experience`, `ai_safe_answers` (no sensitive or forgotten answer), `personal_details`, `master_profile_text`, `tailoring_context` and `search_settings`. The derived fields `age.years`, `age.over_18` and `age.over_21` are computed from `age.birth_date` (D5, D20).
- [X] T009 Write tests/test_profile_search.py, then backend/app/profile/search.py. "how old" gives `age.years`, "address" gives `address.line1`, "salary" gives `pay.expected`, "veteran" gives `selfid.veteran`, and the user's own wordings rank first.
- [X] T010 Add backend/app/profile/interfaces.py: `Matcher` with `ExactMatcher`, `FieldSuggester` with `NullSuggester` (the docstring requires `answer_suggest.never_sent` and the sensitive check), and `LearningEvent` with a logging `emit`. Test that `ExactMatcher` gives the same result as `/resolve`.
- [X] T011 Write tests/test_api_profile.py, then backend/app/schemas/profile.py and backend/app/api/v1/profile.py (contracts section 2). Mount the router in backend/app/main.py. Each route answers 409 while off, gives the shapes in the contract while on, rejects other users' ids (404), and accepts Job Catcher's pass, which sets source `form`.

## Phase 3: US2, the import (PR 2)

- [ ] T012 Write tests/test_profile_legacy.py, then backend/app/profile/legacy.py: `key_to_field` and every row of data-model section 9, including the pay merge (D10), the email (D11), the `@key` duplicates, `@m:` keys with a `#detail` part, `site|` and `essay|` keys, facts (D22), and typed taught answers.
- [ ] T013 Write tests/test_profile_migrate.py, then backend/app/profile/migrate.py. A fixture user has every kind of legacy row. The test checks that:
  - a dry run writes only the run row;
  - apply places 100% of rows, and the counts add up;
  - apply twice gives an identical store;
  - a clash goes to history and Needs a look;
  - legacy rows are untouched;
  - the report holds no values;
  - rollback rebuilds the legacy rows, including changes made after apply (the round-trip test, SC-002).
- [ ] T014 Add the admin routes in backend/app/api/v1/admin.py (`profile-import`, `profile-store`) and the CLI `python -m app.profile.migrate --mode dry_run|apply|rollback [--user UUID]`. Test that admin access is enforced and that the background run writes one row per user.

## Phase 4: US1 and US3, every reader and writer (PR 3)

Golden tests come first: backend/tests/test_profile_golden.py records today's responses for one fixture user and checks them with the switch off (identical) and on (identical, apart from the intended differences in plan.md).

- [ ] T015 Write the golden test harness, then the shadow mode in backend/app/profile/switch.py. Shadow mode runs the store path after the legacy one on the bundle and master profile, and logs differing keys, never values.
- [ ] T016 [US1] W1, W2, W3, R1, R4: the application-profile and looking-for routes become adapters (backend/app/api/v1/users.py, backend/app/api/v1/looking_for.py).
- [ ] T017 [US1] W4, W5, W6, R2: the custom-answers routes become adapters (backend/app/api/v1/users.py).
- [ ] T018 [US1] W7, W8, W9: `apply_learn.learn`/`forget`/`unforget` and `apply_runs._remember`/`record_answers` go through the write API (backend/app/services/apply_learn.py, backend/app/services/apply_runs.py).
- [ ] T019 [US1] W10, W11, W12, R3, R7: `add_fact`/`edit_fact` confirm and the profile-facts routes go through the store; old fact ids still resolve (backend/app/services/actions/profile.py, backend/app/api/v1/apply.py, backend/app/services/master_profile.py).
- [ ] T020 [US1] W13: taught saves also set `field_key`, and a typed answer is saved with source `form` (backend/app/api/v1/autofill.py). W14 and W15 are unchanged; confirm this with a test.
- [ ] T021 [US3] R5: the bundle from `read.autofill_bundle`, with the bundle rules 1 to 8 (backend/app/services/autofill_bundle.py). Tests cover: one pay figure; no pay `site|` entry; email; master history with the usual file; facts in `answers`; `BUNDLE_SHAPE "083"`; `changed:false` still cheap; the 2,000-entry cap.
- [ ] T022 [US3] R6, R21: `get_master_profile` and `get_apply_brief` read `master_profile_text` and `ai_safe_answers` (backend/app/services/master_profile.py, backend/app/services/apply_runs.py:2012, backend/app/mcp_server.py tool docs). A test proves that no sensitive field appears.
- [ ] T023 [US3] R8: pay and search settings from `search_settings` in backend/app/services/effective_settings.py. Bot and type overrides are unchanged, and the "where from" label is added.
- [ ] T024 [US3] [P] R9, R10, R11, R12: names and contact details from `tailoring_context` (backend/app/services/cover_letters.py, person_names.py, apply_resume.py, apply_driver.py).
- [ ] T025 [US3] [P] R13, R14, R15, R16: AI helpers read only `personal_details` and `ai_safe_answers`, and still call `never_sent` (backend/app/services/ai_boost.py, boost_rules.py, fill_assist.py).
- [ ] T026 [US3] [P] R17: the export adds the `profile` block and builds the legacy blocks from the store (backend/app/api/v1/users.py:376). R22: the onboarding tick reads the store.
- [ ] T027 Check that W16 to W19, R18, R19 and R20 need no change. Each gets a test that runs with the store on and gives the same result.

## Phase 5: US4, search and fix (PR 3)

- [X] T028 [US4] Write end-to-end API tests for the US4 acceptance (search, fix, history, restore, link wording, resolve, merge, Needs a look) in backend/tests/test_api_profile.py.

## Phase 6: Shared wordings and code map (PR 4)

- [ ] T029 Write tests/test_profile_shared.py, then backend/app/profile/shared.py `promote`, and add the daily job in backend/app/main.py. The test checks D9: 3 people with accounts at least 7 days old, no rival field with 2 or more, never a value, sensitive wordings only as links, and deletion with the account.
- [ ] T030 Code map: write backend/app/profile/MANIFEST.md and the edits listed in plan.md "Code map update" to backend/app/MANIFEST.md, models/, services/, api/, schemas/, extension/MANIFEST.md and docs/architecture.md.
- [ ] T031 Run every suite: backend pytest, frontend vitest, and the extension's vitest and Playwright e2e, with the switch off and on.
- [ ] T032 Run the Chrome test and the Me pages check in quickstart.md on a local or staging server with the owner's data copy. Save the screenshots to the PR.

## Dependencies

- T002 and T003 come before everything else.
- T004 and T005 come before T006, which comes before T007 and T008, then T009, T010 and T011.
- T012 comes before T013, then T014.
- T015 comes before T016 to T027.
- T021 needs T012, because the bundle uses the legacy key rules.
- T029 needs T007.
- T031 and T032 come last.
