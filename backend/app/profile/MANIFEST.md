# Profile Manifest (`backend/app/profile/`)

The career profile (spec 083, step one): a fixed field catalog, the one
answer store, search, the legacy adapters and the import.

**Rule:** only this package imports the profile models
(`app.profile.models`). Routers and services call `read` / `write` /
`search`. Functions only `flush`; the caller owns the commit.

| Module | Does | Depends on |
|---|---|---|
| `__init__.py` | Package doc only. Kept import-light: `app.models` imports `profile.models` while it is still loading. | — |
| `catalog_v1.json` | The 94 fields in 13 sections (11 plus `other` and `essays` for custom fields), each with its type, reuse rule, sensitive flag, legacy mapping and example wordings. Versioned with the code (research D7). | — |
| `catalog.py` | Loads and validates the catalog at import time (pydantic, `extra="forbid"`; one owner per legacy column, key, meaning and profile key). Lookups: `field`, `by_column`, `by_legacy_key`, `by_meaning`, `by_profile_key`, `by_sensitive_kind`, `example_field` (cleaned example → field). | `clean` |
| `clean.py` + `synonyms_en.json` | `clean_question` (the store's Unicode-safe key: accents folded, non-Latin kept, filler dropped, synonyms met, pivot words kept) and `legacy_key` (exactly Job Catcher's `normalizeQuestion`). Vectors: `tests/data/clean_vectors.json`. | — |
| `models.py` | `ProfileCustomField`, `ProfileAnswer`, `ProfileAnswerHistory`, `ProfileWording`, `ProfileImportRun` (data-model sections 2 to 6). | `app.models.Base` |
| `store.py` | The only writer of the tables: `save_answer` (history, 50 kept; Claude never overwrites the user; confirm on typing; forgotten stays forgotten for Claude), `forget`, `restore`, custom fields, wordings. | `models`, `clean` |
| `write.py` | The write API: `set_answer` and its nine rules (scope from the field, secrets and junk refused, typed values, birth date → over 18/21), `forget_answer`, `confirm_answer`, `restore`, `mark_used`, `link_wording` / `relink_wording` / `unlink_wording`, `create_custom_field`, `merge_fields`, `resolve_needs_look`. | `store`, `catalog`, `services.secret_answers`, `services.resume_reader` |
| `read.py` | The read API: `get_profile`, `answer_for`, `values` (derived fields worked out, D20), `profile_row` (an `ApplicationProfile`-shaped view), `experience` (master résumé, D12), `ai_safe_answers` / `personal_details` (the only lists AI code may use; `private_question` also keeps out legal, age, self-ID and SMS-consent questions and answers that sit in custom fields), `master_profile_text`, `tailoring_context`, `search_settings`. | `store`, `catalog`, `services.effective_settings`, `services.master_profile` |
| `search.py` | `search(q)`: labels, examples, shared and own wordings and values, cleaned alike; one hit per field. | `read`, `store` |
| `legacy.py` | Legacy shapes ↔ the store (data-model section 9): `key_to_field` (where an old key lands; nothing guessed, anything without an exact home becomes a custom field), the adapters' views (`profile_schema`, `custom_answer_rows`, `fact_rows`, `answer_for_fact`) and `write_back` (the rollback: the old tables rewritten from the store, later changes kept). `legacy_keys` entries starting with `=` are the import's own references, never served. | `read`, `store`, `catalog` |
| `migrate.py` | The import (research D16, D17): `plan` (every old row and its place), `decide` (the clash rule: newer wins, min_pay always wins for pay, the profile's own self-ID wins), `run_user` (`dry_run` writes only its run row; `apply` moves rows and sets `profile_store_since`, idempotent through the `=` references; `rollback` = `legacy.write_back`), `run_all` and the CLI `python -m app.profile.migrate --mode dry_run\|apply\|rollback [--user UUID]`. The report never holds a value. | `legacy`, `write`, `store` |
| `shared.py` | Shared wordings (research D9): `promote` (daily, `promote_daily`) shares a wording once 3 people with accounts at least 7 days old linked it on a form to the same catalog field, with no rival field at 2 or more; withdraws rows that no longer qualify. A shared row has no user, site or answer. | `store`, `catalog` |
| `switch.py` | `mode` / `set_mode` (`AppSetting` `profile_store`: off, shadow, on) and `uses_store(user)` (on AND `users.profile_store_since`). | `models.usage` |
| `matcher.py` + `data/` | The rules matcher (spec 084, data-model section 2). `load` / `data` read the six data files (`concepts_en`, `patterns_en`, `attributes`, `option_sets_en`, `type_compat`, `seed_wordings_en`; copied from the spec, reviewed by pull request) once per process into `MatchData`, cleaned with 083's frozen cleaner, and raise `DataError` on any broken rule (unknown field or concept, duplicate rule id, a seed wording that is a catalog example…). `version` is the SHA-256 of the six files. | `catalog`, `clean`, `write.CUSTOM_TYPES` |
| `interfaces.py` | `Matcher` (`ExactMatcher`), `FieldSuggester` (`NullSuggester`, `may_suggest` guard), `emit` (learning events, a debug log in step one). | `store`, `catalog` |
