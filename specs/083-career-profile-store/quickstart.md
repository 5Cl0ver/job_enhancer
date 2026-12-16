# Quickstart and test plan: Career profile, step one (083)

## 1. Run it locally

```bash
cd backend
alembic upgrade head                      # adds g083a1b2c3d4
python -m app.profile.migrate --mode dry_run --user <owner uuid>
python -m app.profile.migrate --mode apply   --user <owner uuid>
# switch on (admin): PUT /v1/admin/profile-store {"mode": "on"}
uvicorn app.main:app --reload
cd ../frontend && npm run dev
# extension: load extension/ unpacked in Chrome, point it at the local API as in extension/README
```

Use a copy of the owner's data. Never run `apply` on production before the dry-run review (plan.md, Rollout).

## 2. Automated tests

| File | What it proves |
|---|---|
| `test_migration_profile_store.py` | The upgrade, indexes and downgrade work; the offline Postgres SQL renders |
| `test_profile_catalog.py` | The catalog is valid (unique keys, types, options, legacy columns exist, derived rules) |
| `test_profile_clean.py` | The cleaner vectors pass, including non-English text; `legacy_key` equals the extension's `normalizeQuestion` |
| `test_profile_store.py`, `test_profile_write.py` | The 9 write rules; history; forget, restore and confirm; secrets and junk refused; Claude never overwrites the user; job scope stays with its job |
| `test_profile_read.py` | Derived age fields; `ai_safe_answers` and `master_profile_text` never hold a sensitive or forgotten answer; `personal_details` covers every name, email, phone and address |
| `test_profile_search.py` | "how old", "address", "salary" and "veteran" land on the right field; the user's own wordings rank first |
| `test_profile_legacy.py` | Every row of data-model section 9, including the pay merge, the email and the `@key`, `@m:#detail`, `site\|` and `essay\|` keys |
| `test_profile_migrate.py` | The dry run writes nothing; apply places 100% and is idempotent; clashes go to Needs a look; reports hold no values; the legacy → store → legacy round-trip is lossless |
| `test_profile_golden.py` | Every old endpoint with the switch off is identical to today; with it on, it is identical apart from the intended differences (plan.md) |
| `test_api_profile.py` | Every `/v1/profile` route: shapes, 409 while off, ownership, Job Catcher's pass sets source `form`, and the US4 acceptance |
| `test_profile_shared.py` | Shared promotion follows D9 and never stores a value |
| Extension vitest and Playwright e2e | Unchanged suites pass against a backend with the store on |
| Frontend vitest | Unchanged suites pass |

Run: `cd backend && pytest -q`, `cd frontend && npm test`, `cd extension && npm test && npm run e2e`.

## 3. Chrome test: Job Catcher fills from the new store

Use Claude in Chrome on a local or staging server where the owner's data was imported and the switch is `on`. Record a GIF of each part and attach it to PR 3.

**Before**: with the switch `off`, open each test form below and fill it with Job Catcher. Write down how many boxes it filled and what went in the pay, email and work-history boxes. This is the baseline.

**Set up the store**:
- Me › Profile: set the contact email to an address different from the sign-in email, for example `test+profile@…`.
- Me › What you want: set pay to 90,000 a year.
- In Claude, `add_fact` "Earliest start date?" → "June 1", then confirm it in the app.
- In Résumés, make sure the master résumé and the usual résumé are different files, with different latest jobs.

**Test forms**: a Greenhouse posting and a Lever posting (the extension's e2e fixtures, or live public postings), plus a Workday-style page if one is at hand. Fill each with Job Catcher. Pass when all of these hold:

1. The number of boxes filled is at least the baseline (SC-004).
2. Email boxes show the profile contact email, not the sign-in email.
3. The salary or pay box shows 90000 (or 90,000), never 95000 or any old site answer.
4. "Earliest start date" or "When can you start" shows "June 1".
5. Work-history boxes show the master résumé's jobs, and the résumé upload is the usual file.
6. Change the city in a box on the form and save it in Job Catcher. Me › Profile then shows the new city, and `GET /v1/profile/fields/address.city` shows the old one in history.
7. Fill an "Are you 18 or older?" box. It shows Yes from the confirmed `age.over_18`, or stays empty with a hint if no answer is confirmed. It is never filled from a Claude guess.
8. Fill a "Why do you want to work at {company}?" box, save it, then open a second company's form. The first company's answer is not offered there.

**Me pages check**: with the switch `on`, open each page and compare it with a screenshot taken before the import (switch `off`). The values must be identical, apart from the intended differences.
- Me › Profile (every field)
- Me › What you want (pay is one figure)
- Me › My answers (every answer, with the same source labels)
- Résumés › facts list (the facts, including the one added above)
- Settings › Export data (the download includes the `profile` block)

**Claude check**: call `get_master_profile` from Claude. It shows the profile email, 90,000 pay and master history, and no self-ID, age, legal or SMS consent values.

## 4. Rollback drill (once, on staging)

1. With the owner migrated and the switch on, change two answers in the app.
2. Run `rollback` for the owner.
3. With the switch on or off, the old screens show both changes, and the bundle matches the store-on bundle for the old fields.
4. Run `apply` again: the store is unchanged (idempotent), and the changes are not doubled in history.
