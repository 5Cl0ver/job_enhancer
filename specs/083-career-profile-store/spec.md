# Feature Specification: Career profile, step one: one profile and one answer store

**Feature**: `083-career-profile-store`
**Created**: 2026-12-16
**Status**: Ready for the owner's approval. Not built.
**Input**: The Claude Doc "Career profile: proposal" (plan and research, 2026-12-15). The owner's answers on 2026-12-15: "Obviously, this is gonna be for every job"; one pay figure; shared wordings; "we're going to be using my NVIDIA key"; "You make these decisions, go for it." Build order step 1: "Profile service and the one answer store, with existing data merged."

## Why

An answer can sit in seven places today, and Job Catcher, Claude, search and the résumé builder each read a different mix. That causes the bad fills the owner keeps seeing:

- **Pay:** onboarding saves minimum pay, Job Catcher fills desired salary, and a stale 95000 comes back. A per-site pay answer even beats the profile (`resolve.js:679`).
- **Email:** Claude and cover letters print the sign-in email and ignore the profile email (`master_profile.py:91`, `cover_letters.py:465`).
- **Work history:** Claude reads the master résumé, but Job Catcher reads the usual one (`autofill_bundle.py:66`).
- **Facts:** what the user tells Claude never reaches Job Catcher (`autofill_bundle.py:87`).
- **Duplicates:** legal, self-ID and how-heard answers live twice and drift apart.

Step one puts every answer in one store, typed by a fixed catalog of fields. It moves all existing data across without losing any, and makes every part of the app read and write through one profile service. Job Catcher and the web app keep their code in this step: the old endpoints are served from the new store. So the first visible result is that the wrong pay, email, history and missing facts are fixed, with nothing else changing. Steps 2 to 4 (rules matcher and Job Catcher rebuild, intake screens, learning loop) build on the service and the interfaces this step leaves.

All design decisions are in [research.md](research.md) (D1 to D22). Only one item there waits on the owner (O1), and it does not block this step.

## User Scenarios & Testing

### User Story 1: One answer, used everywhere (P1)

As a user, when I change an answer anywhere (Me pages, Job Catcher, Apply with Claude), every later fill uses the new value, and the old one is kept in history.

**Acceptance**

1. Given my pay is 85,000 USD a year, when I change it on Me › What you want to 90,000, then:
   - the next Job Catcher bundle's `profile.desired_salary` is 90000, and no `site|` pay answer exists in the bundle;
   - `get_master_profile` shows 90,000;
   - the history of `pay.expected` holds 85,000.
2. Given Job Catcher saves a changed city typed on a form (PUT application-profile with the Job Catcher pass), then `address.city` has the new value with source `form`, confirmed, and the old one is in history.
3. Given a company-specific question ("Why do you want to work here?") is answered for a job, then that answer is kept with that job, and the bundle offers it only as a `site|` entry for that company.
4. Given Claude learns an answer during Apply with Claude for a field I already answered, then my answer is not changed.
5. Given I delete an answer, then Claude's learning never adds it back, and saving it myself brings it back.

### User Story 2: My existing data moves across, nothing lost (P1)

As the owner, I can run a dry run that shows exactly where every existing row would go, then run the real import for my account, then for everyone, and undo it if needed.

**Acceptance**

1. A dry run writes nothing but one `profile_import_runs` row per user. Its report lists every legacy row with its target field, scope and action.
2. After `apply`, every non-secret, non-junk row of `application_profiles`, `custom_answers` and `profile_facts`, and every typed `taught_fields` answer, is an answer or a history entry. The report's counts add up to the number of legacy rows.
3. Running `apply` twice gives the same store (no duplicate answers, wordings or history rows).
4. Where two old values disagree (`min_pay` and `desired_salary`; a profile column and its `@key` answer), the rule in data-model section 9 picks one, the other goes to history, and the answer shows in Needs a look.
5. `rollback` for a user rewrites the legacy tables from the store and clears the cutover mark. Old screens then show every value the store held, including changes made after the import.
6. Legacy tables are never deleted or emptied by this step.

### User Story 3: Every reader gets the same data (P1)

As a user, Job Catcher, Claude, cover letters, the résumé builder and search all show the same name, email, pay and work history.

**Acceptance**

1. With the store on, these all equal `contact.email`: the bundle's `email`, `get_master_profile`'s Email line and the cover-letter header.
2. The bundle's `history` and `years_experience` come from the master résumé, while `resume` stays the file sent with applications.
3. A confirmed fact ("Earliest start date?" → "June 1") appears in the bundle's `answers` under its wording, so Job Catcher can fill it.
4. Bots and Scout use `pay.expected` as the floor when no bot or type override is set, and `search_settings()` says where the floor came from.
5. No sensitive field (`auth.*`, `selfid.*`, `age.*`, `legal.criminal_record`, `consent.sms`) and no forgotten answer appears in `get_master_profile`, `get_apply_brief` or anything handed to an AI. `personal_details` covers every name, email, phone and address value.

### User Story 4: Find any field and fix it (P1, API only in this step)

As a user (through the app in step 3 and Job Catcher in step 2), I can search "address", "how old" or "veteran", land on the one field, see where its value came from and when it was last used, and fix, restore, confirm, relink or merge it.

**Acceptance**

1. `GET /v1/profile/search?q=how old` returns `age.years` first. "address" returns `address.line1` first, and "salary" returns `pay.expected` first.
2. `PUT /v1/profile/fields/pay.expected` with a new value changes the one answer. `GET /v1/profile/fields/pay.expected` then shows it, its source, and history with the old value.
3. `POST /v1/profile/history/{id}/restore` puts an old value back.
4. Linking the wording "What is your age?" to `age.years` makes `POST /v1/profile/resolve` return `age.years` for that wording on any site.
5. Merging two custom fields keeps every wording and the newer answer, with the other in history.

### User Story 5: Nothing changes that I didn't ask for (P1)

**Acceptance**

1. With the switch `off`, every existing test passes and every endpoint answers byte-for-byte as before.
2. With the switch `on` and my account migrated, the Me pages (Profile, What you want, My answers, Résumés' facts list) show the same values as before the import. The only differences are the ones listed in the plan's "Intended differences".
3. Job Catcher fills a Greenhouse and a Lever test form from the new store with at least the same boxes filled as before (Chrome test, quickstart).

### Edge cases

- **A user with no profile row:** the import creates only the `account` answers (email and name). The bundle still works.
- **An answer whose legacy key fits no field:** it becomes a custom field with its wording. It is never dropped.
- **A `@m:` key with a `#detail` part** ("lift 50 lbs" vs "lift 25 lbs"): each detail is its own custom field, since the numbers are pivots.
- **A sensitive answer from Claude:** it is never filled until the user confirms it once (it is in Needs a look).
- **Taught box with a profile key:** it stays a site hint. Its `field_key` is set, and nothing else changes.
- **A wording linked to two fields by different people:** it is not shared (D9).
- **The bundle cap is reached (2,000 entries):** the least recently used entries are left out, and a warning is logged.
- **Account email changes at sign-in provider:** `contact.email` keeps the user's choice. An `account`-sourced email is refreshed at the next import or bundle build only while it is still unconfirmed.
- **A secret** (one-time code, password, card, SSN): it is refused on write and never imported, as today.

## Requirements

- **FR-001**: One catalog file, `backend/app/profile/catalog_v1.json`, with the 94 fields in [catalog-v1.json](catalog-v1.json). It is validated at import time and tested.
- **FR-002**: Five new tables and three new columns exactly as [data-model.md](data-model.md), in one Alembic revision on top of `f082a1b2c3d4`, with upgrade and downgrade tested.
- **FR-003**: One profile service package, `backend/app/profile/`, with the read, write, search, cleaner, legacy-adapter, import and shared-promotion functions in [contracts/api.md](contracts/api.md) section 1. Nothing else imports the new models.
- **FR-004**: Every reader and writer in [readers-writers.md](readers-writers.md) goes through the service when the store is on for that user. Old endpoints keep their shapes.
- **FR-005**: New REST endpoints under `/v1/profile` and the admin import endpoints, as in contracts section 2.
- **FR-006**: The import has `dry_run`, `apply` and `rollback` modes per user or for all users, writes a report, is idempotent, and never deletes legacy rows.
- **FR-007**: The `profile_store` switch (`off` / `shadow` / `on`) plus `users.profile_store_since` decide which path serves each user. `shadow` runs the store path after the legacy one on bundle and master-profile reads, logs any difference (keys only, never values), and serves the legacy answer.
- **FR-008**: `set_answer` enforces D1, D13, D14, D15, the secret and junk refusals, and type validation.
- **FR-009**: Shared wordings are promoted by D9's rule in a daily job (`shared.promote`) and are served by `POST /v1/profile/resolve`. No answer value is ever in a shared row.
- **FR-010**: Sensitive fields and forgotten answers never reach any AI or Claude text. `ai_safe_answers` and `personal_details` are the only lists AI code may use.
- **FR-011**: The data export includes the new tables.
- **FR-012**: The code map is updated: `backend/app/MANIFEST.md`, `backend/app/models/MANIFEST.md`, `backend/app/services/MANIFEST.md`, `backend/app/api/MANIFEST.md`, a new `backend/app/profile/MANIFEST.md`, and `docs/architecture.md` (section 4 data flow, section 8 key decisions). The text is in [plan.md](plan.md).
- **FR-013**: The interfaces in contracts section 5 exist, with the step-one implementations (`ExactMatcher`, `NullSuggester`, a logging `emit`).

## Success Criteria

- **SC-001**: On a copy of the owner's data, the dry run places 100% of non-secret legacy rows (catalog field, custom field, or history). 0 rows are dropped.
- **SC-002**: Round-trip: for every test fixture user, legacy → `apply` → `rollback` → legacy gives the same values (normalized as the plan lists).
- **SC-003**: With the store on, the owner's bundle has one pay figure, `contact.email` as email, master-résumé history, and every confirmed fact as an answer entry.
- **SC-004**: In the Chrome test, Job Catcher fills the test forms with at least as many boxes as the legacy path, and the pay and email boxes show the profile values.
- **SC-005**: The bundle answers `{"changed": false}` in under 50 ms on a warm server (timestamps only, as today). A full bundle builds in under 400 ms for a user with 1,000 answers.
- **SC-006**: All existing backend, frontend and extension test suites pass with the switch off and on.

## Out of scope (later steps)

- The rules matcher (layers 3 to 8), the AI fallback, and Job Catcher's rebuild around `fields` and `/v1/profile/resolve` (step 2).
- The new Profile page, intake screens, Needs a look screen and import summary screen (step 3). This step only serves their APIs.
- The learning loop from outcomes and kept résumés (step 4).
- Removing the legacy tables. That happens one release after every user is migrated, in its own spec.
- Bot, résumé-type and Scout-search pay overrides (D10).
