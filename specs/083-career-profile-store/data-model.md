# Data model: Career profile, step one (083)

Five new tables, three new columns, one catalog file. Nothing is dropped or renamed. The old tables (`application_profiles`, `custom_answers`, `profile_facts`, `taught_fields`) stay readable and writable by the legacy code path while the switch is `off`. While it is `on`, the adapters stop writing them for migrated users (research D17).

All new tables have `user_id` FK `users.id` `ON DELETE CASCADE` (except shared wording rows), are in the data export (`GET /v1/users/me/export`, a new `profile` block) and get row-level security like `skill_inventory`. Types must work on SQLite (tests) and Postgres (production): `JSON` not `JSONB`, `UUID(as_uuid=True)`, timezone-aware `DateTime`.

## 1. Catalog (code, not a table): `backend/app/profile/catalog_v1.json`

The full contents are in [catalog-v1.json](catalog-v1.json). `catalog.py` loads and validates it at import time (pydantic, `extra="forbid"`), and a unit test fails on any bad entry.

| Key | Type | Meaning |
|---|---|---|
| `version` | int | `1`. Bumped when a field's id, type or reuse changes. Adding a field or wording doesn't bump it. |
| `sections[]` | `{id, label, order}` | 11 sections, plus `other` and `essays` for custom fields |
| `fields[].id` | str ≤ 80 | `section.name`, for example `age.over_18`. Never reused for another meaning. |
| `fields[].section` | str | One of the section ids |
| `fields[].label` | str | Shown in the app ("Over 18") |
| `fields[].type` | enum | `text`, `long_text`, `yes_no`, `choice`, `multi_choice`, `date`, `number`, `money`, `place`, `list`, `self_id`, `languages`, `file` |
| `fields[].reuse` | enum | `everywhere`, `job` (kept with the job; offered on the same company), `offer` (only offered), `never` (never saved: signatures, agreements) |
| `fields[].sensitive` | bool | Never sent to any AI, never filled on a guess, needs the user's confirm once (D14) |
| `fields[].store` | bool | `false` = derived at read time (D20); `derive` names the rule |
| `fields[].derive` | str? | `full_name`, `location`, `citizen_or_resident`, `work_unrestricted`, `salary_period`, `today`, `skills`, `years`, `age_from_birth_date` (`age.years`: with no birth date it has no value, and the form's first ask is for `age.birth_date`). `age.over_18` and `age.over_21` are stored, and recomputed with source `derived` whenever `age.birth_date` is saved. |
| `fields[].legacy` | obj | `{column?, keys?[], meanings?[], profile_keys?[], sensitive_kind?}`: where the value lives today. The import and the adapters use this mapping and nothing else. |
| `fields[].examples` | `{lang: [wording…]}` | Example wordings. They are cleaned at load time and served as catalog wordings (`linked_by="catalog"`). |
| `fields[].options` | str[]? | The standard option set (veteran, disability, race, gender) for choice fields |
| `fields[].share` | bool | The wording can be shared (D9). `true` for every catalog field. Custom fields are never shared. |

## 2. `profile_custom_fields`: the user's own questions and essays

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK users CASCADE, index | |
| `key` | String(40), NOT NULL | `custom.` + 8 lowercase base32 characters from the id. Unique per user. |
| `label` | String(500), NOT NULL | The first wording seen, shown as the field's name. The user can edit it. |
| `type` | String(16), NOT NULL | `text`, `long_text`, `yes_no`, `choice`, `number`, `date` or `essay` |
| `reuse` | String(10), NOT NULL | `everywhere`, `job` or `offer` (essays are `offer`) |
| `sensitive` | Boolean, NOT NULL, default false | True for `@own:` and health-type questions (the extension's `HEALTH` / help guards) |
| `options` | JSON? | The choice list first seen |
| `created_from` | String(10), NOT NULL | `form`, `app`, `claude` or `import` |
| `merged_into` | String(80)? | Set when merged into another field. A merged field is kept, hidden, and its wordings point to the target. |
| `created_at`, `updated_at` | DateTime tz | |

Constraint: `UNIQUE(user_id, key)`.

## 3. `profile_answers`: one row per answer

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK users CASCADE | |
| `field_key` | String(80), NOT NULL | A catalog id or a custom key |
| `scope` | String(10), NOT NULL, default `everywhere` | `everywhere` or `job` (D13) |
| `saved_job_id` | UUID FK saved_jobs SET NULL, nullable | Job scope only |
| `company_key` | String(255), nullable | Job scope only: the lowercased company name, else the site host (plus path on shared applicant hosts, as `TaughtField.site`) |
| `value` | JSON, nullable | Typed by the field: str, bool, number, `{amount,currency,period}`, `"YYYY-MM-DD"`, list, `{text,country}`, `{on, choices[]}` (self-ID), languages list. Null only when forgotten. |
| `value_text` | Text, nullable | The value as a form shows it ("Yes", "85,000 USD a year"). Used for search and the legacy adapters. |
| `source` | String(12), NOT NULL | `you` (typed in the app or chat), `form` (typed on a page through Job Catcher), `resume`, `account`, `claude`, `import`, `restore`, `derived` |
| `source_detail` | String(300), nullable | For example `custom_answers:@how_heard`, `application_profiles.min_pay`, `profile_facts:<uuid>`, or the site host |
| `confidence` | Float, NOT NULL, default 1.0 | 1.0 for anything the user typed or an exact mapping; below 1 only from a later step's matcher |
| `confirmed_at` | DateTime tz, nullable | D14 |
| `needs_look` | String(20), nullable | `import_clash`, `unconfirmed_sensitive`, `no_match`, `stale` (not used for 180 days and older than 365) or null |
| `options` | JSON, nullable | The choice list the answer was picked from (spec 060) |
| `widget` | String(20), nullable | The kind of box (spec 060) |
| `use_count` | Integer, NOT NULL, default 0 | |
| `seen_count` | Integer, NOT NULL, default 1 | How often the same answer was given again (spec 060) |
| `last_used_at` | DateTime tz, nullable | |
| `forgotten_at` | DateTime tz, nullable | D15 |
| `legacy_keys` | JSON, NOT NULL, default `[]` | Every legacy `custom_answers.question_key` this answer replaced, so `DELETE /v1/users/me/custom-answers/{key}` and Job Catcher's `markAnswersUsed` still find it |
| `created_at`, `updated_at` | DateTime tz | `updated_at` has `onupdate=now()` |

Indexes and constraints:

- `uq_profile_answers_everywhere`: unique `(user_id, field_key)` where `scope = 'everywhere'` (partial, both dialects)
- `uq_profile_answers_job`: unique `(user_id, field_key, company_key)` where `scope = 'job'`
- `ix_profile_answers_user_updated (user_id, updated_at)`, used by the bundle version
- `CHECK (scope in ('everywhere','job'))`
- `CHECK (scope = 'everywhere' OR company_key IS NOT NULL)`

## 4. `profile_answer_history`: every change, never deleted while the answer exists

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `answer_id` | UUID FK profile_answers CASCADE, index | |
| `user_id` | UUID FK users CASCADE | |
| `old_value` | JSON? | |
| `old_value_text` | Text? | |
| `old_source` | String(12)? | |
| `new_value` | JSON? | |
| `new_source` | String(12)? | |
| `changed_by` | String(12), NOT NULL | `you`, `form`, `claude`, `import`, `restore` or `system` |
| `reason` | String(20), NOT NULL | `edit`, `form_change`, `import`, `import_clash`, `forget`, `restore`, `merge`, `confirm`, `derived` |
| `created_at` | DateTime tz | |

Up to 50 history rows are kept per answer. The oldest beyond 50 are deleted when a new one is written. The import's own rows are never trimmed.

## 5. `profile_wordings`: the ways a form asked a field

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK users CASCADE, **nullable** | Null = a shared wording (D9) |
| `cleaned` | String(255), NOT NULL | `profile.clean.clean_question(original)` |
| `original` | String(500), NOT NULL | The text as the form showed it (the newest one seen) |
| `field_key` | String(80), NOT NULL | |
| `lang` | String(8), NOT NULL, default `en` | D6 |
| `linked_by` | String(10), NOT NULL | `import`, `you`, `form` (the user answered a question in Job Catcher and it was saved to this field), `rule` (later step), `ai` (later step), `shared` |
| `from_form` | Boolean, NOT NULL, default false | True only when the wording was seen on a page. Only these can be shared. |
| `sites_seen` | JSON, NOT NULL, default `[]` | Up to 20 hosts, newest last |
| `times_seen` | Integer, NOT NULL, default 1 | |
| `people` | Integer, nullable | Shared rows: the number of distinct people who agreed |
| `created_at`, `updated_at` | DateTime tz | |

Constraints:

- `uq_profile_wordings_user`: unique `(user_id, cleaned)` where `user_id IS NOT NULL`. One field per wording per user; re-linking moves it.
- `uq_profile_wordings_shared`: unique `(cleaned)` where `user_id IS NULL`
- index `(field_key)`

Catalog example wordings are not stored here. They come from the catalog file.

## 6. `profile_import_runs`: the dry run and the real import

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | |
| `user_id` | UUID FK users CASCADE, nullable | Null = a run over all users (one row per user is still written) |
| `mode` | String(8), NOT NULL | `dry_run`, `apply` or `rollback` |
| `catalog_version` | Integer, NOT NULL | |
| `code_version` | String(40), NOT NULL | `app.version` |
| `counts` | JSON, NOT NULL | `{moved, joined_field, custom, essays, needs_look, skipped_secret, skipped_junk, facts, taught_hints, wordings}` |
| `report` | JSON, NOT NULL | One entry per legacy row: `{from, to_field, scope, action, reason}`. Values are never included; for a sensitive field the entry says only that it moved. |
| `started_at`, `finished_at` | DateTime tz | |
| `error` | Text, nullable | |

## 7. New columns on existing tables

| Table | Column | Type | Why |
|---|---|---|---|
| `users` | `profile_store_since` | DateTime tz, nullable | Set by an `apply` import, cleared by `rollback`. Readers use the store only when the switch is `on` and this is set (D18). |
| `taught_fields` | `field_key` | String(80), nullable | The field the box fills. The import fills it in: `profile_key` → its catalog field; a typed `answer` → the matched or custom field. Job Catcher keeps reading `profile_key` and `answer` until step 2. |
| `saved_jobs` | none | | Job scope uses `profile_answers.saved_job_id`; nothing to add |

The switch is the `AppSetting` row `profile_store` (`{"mode": "off" | "shadow" | "on"}`). A missing row means `off`.

## 8. Alembic migration

One revision: `g083a1b2c3d4_profile_store.py`, `down_revision = "f082a1b2c3d4"`.

- `upgrade()` creates tables 2 to 6 with their indexes (partial indexes with both `postgresql_where` and `sqlite_where`) and adds the two columns. It enables RLS on Postgres only, the same way `e072d4a1b2c3` does for `meaning_votes`. No data is written.
- `downgrade()` drops the two columns and the five tables, in reverse order. No data in the old tables is touched either way.
- Test: `backend/tests/test_migration_profile_store.py`, written in the style of `test_migration_meaning_votes.py`. It covers upgrade, columns and indexes, an insert that breaks each unique index, downgrade, and that offline Postgres SQL renders.

## 9. Mapping legacy data to the store (used by the import, the adapters and the write-back)

| Legacy | Field(s) | Rule |
|---|---|---|
| `application_profiles.<column>` | The field whose `legacy.column` names it | One answer per non-null column. Source `import`, `source_detail = "application_profiles.<column>"`, confirmed, because the user saved it in Settings. |
| `application_profiles.min_pay` / `desired_salary` | `pay.expected` | D10 |
| `application_profiles.sensitive_answers[kind]` | `selfid.<kind>` or `consent.sms` | `value = {on, choices}`, confirmed |
| `application_profiles.search_*`, `remote_rule`, `avoid_words`, `skip_companies` | `wants.*` | As they are |
| `application_profiles.email` empty | `contact.email` | `users.email` with source `account`, unconfirmed (D11) |
| `application_profiles.first_name` / `last_name` empty | `contact.first_name` / `contact.last_name` | Split from `users.name` with source `account`, unconfirmed |
| `custom_answers` with key `@<profile_key>` | The field whose `legacy.profile_keys` holds it | If it differs from the profile column's answer, the newer `updated_at` wins (the profile row's `updated_at` stands for every column), the other goes to history, and `needs_look = import_clash` |
| `custom_answers` with key `@<kind>` (how_heard, background_check, drug_test, license, years_experience, education_level) | The field whose `legacy.keys` holds it | As above |
| `@m:<meaning>[#detail]` | The field whose `legacy.meanings` holds the meaning | With a `#detail`, a custom field is made with the original question as its wording |
| `@own:<question>` | Exact catalog wording match, else a sensitive custom field | Confirmed |
| `@sensitive_<kind>` | `selfid.<kind>` | Confirmed. If the profile's `sensitive_answers` also has it, the profile value wins and the other goes to history. |
| `@authorized_to_work`, `@requires_sponsorship` | `auth.authorized`, `auth.sponsorship` | As `@<profile_key>` |
| `site|<question>` | The matched field, or a custom field | Becomes `everywhere` unless the field's reuse is `job` or the question matches `_COMPANY`. Then it is `job` scope with `company_key = <site>`. |
| `essay|<question>` | A custom field with type `essay` | Reuse `offer` |
| A plain cleaned question | An exact match on user, shared or catalog wordings (cleaned), else a custom field | Its wording row is written in every case |
| `source = "claude"` | Same as above | Source `claude`, unconfirmed |
| `profile_facts` | Same as a plain question | D22. `source_detail = "profile_facts:<id>"`. With `saved_job_id` and a company-specific question, `job` scope. |
| `taught_fields` | Unchanged, plus `field_key` | A typed `answer` also becomes an answer if the field has none. If it differs, it goes to history. |
| `users.forgotten_answers` | `forgotten_at` on the matching answer, or a forgotten empty answer | So Claude never learns it again |
| A secret answer (`secret_answers.is_secret_answer`) or junk (`has_page_break_words`) | Not moved | Counted in the report as `skipped_secret` / `skipped_junk`. The legacy row stays as it was. |

"Exact match" in step one means: the cleaned question equals a cleaned wording (the user's own, then shared, then catalog examples), or a legacy key in the catalog. Anything else becomes a custom field. Nothing is guessed. The matcher in step 2 can offer to merge custom fields into catalog fields later, through Needs a look.
