# Research and decisions: Career profile, step one (083)

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-15 | **Repo read at**: commit `aaae2d4`

The owner handed every product and design decision to Claude on 2026-12-15 ("You make these decisions, go for it"). Each decision below is final for this step. Each one says why, so the coding chat never has to ask. The only item left for the owner is the NVIDIA plan (O1), because it needs their account.

## Owner's answers (2026-12-15), as settled

| # | Question | Decision |
|---|---|---|
| D1 | A form answer differs from the profile | It replaces the profile value for every future fill. No "just this job" prompt. The old value goes to history. Only questions that are really about one company keep a per-job answer (catalog `reuse: "job"`: why this company, worked here before, relatives here, referred by, applied before, cover letter). |
| D2 | Pay | One pay figure in the profile, `pay.expected` (`{amount, currency, period}`), used by every form and as the default search floor. It is never per site or per job. |
| D3 | Shared wordings | Links from a question's wording to a field are shared across users once enough people agree (D9). Answers are never shared. |
| D4 | AI | The owner's NVIDIA key powers the AI fallback for all users. Only the question's wording and its choice labels are sent, never an answer. The fallback itself is built in a later step; step one only leaves the interface (`FieldSuggester`). |
| D5 | Age | Store `age.over_18` (yes/no). `age.birth_date` is a separate sensitive field, asked only the first time a form needs it, then kept. When a birth date exists, `over_18` and `over_21` are worked out from it. |
| D6 | Languages | English first. The cleaner is Unicode-safe from day one (folds accents, keeps non-Latin letters), and every wording row carries `lang`. Adding a language means adding wordings and a synonym file, not new code. |

## Decisions Claude made for step one

**D7. One store, typed by a fixed catalog.** Every answer belongs to one field, either from the catalog (shipped as code, `backend/app/profile/catalog_v1.json`) or a per-user custom field. *Why:* the seven stores today disagree, which is the root of the bad fills (proposal, "Why Job Catcher keeps going wrong"). A versioned file in the repo is reviewed by pull request, works offline in tests, and Job Catcher can ship the same file in step 2.

**D8. Old endpoints stay, and read and write the new store through adapters (strangler pattern).** The extension and frontend change no code in step one. *Why:* the owner uses the app every day. Changing the store and every caller at once is how a release breaks. Adapters let each caller move in its own later step, and the Chrome test proves the switch is invisible except for the fixes.

**D9. A wording becomes shared when 3 different people link the same cleaned wording to the same catalog field**, with accounts at least 7 days old and not deleted, and no other field getting 2 or more people for that wording. These are the same rules as today's meaning votes (`services/fill_rules/votes.py` `judge`). Custom fields and wordings typed in the app, rather than seen on a form, are never shared. *Why:* that rule already guards against one bad actor poisoning shared data, and the owner already accepted it in spec 072. A shared link only identifies a question. Sensitive fields still fill only from the user's own confirmed answer, so sharing their wordings is safe.

**D10. Pay merge rule for the migration.** `pay.expected` takes `application_profiles.min_pay` when it is set, because that is what onboarding and Me › What I want save today. Otherwise it takes `desired_salary` (USD a year). When both are set and differ, `min_pay` wins, `desired_salary` goes to history, and the answer is flagged Needs a look (`import_clash`). Bot, résumé-type and Scout-search `min_pay` overrides are left as they are. They are search filters on those objects, not profile answers, and bots are out of scope here. `search_settings()` returns where the floor came from, so the step-3 screens can offer "use your profile pay" on a bot. *Why:* the onboarding value is the user's most recent stated figure. `desired_salary` was never asked by onboarding, and the proposal names a stale 95000 coming back.

**D11. One email.** `contact.email` is the profile email. When the profile email is empty, the migration copies the account email with source `account`, which the app labels "from your sign-in". The bundle, the master profile and the cover-letter header all read `contact.email`. *Why:* today `master_profile.py:91` and `cover_letters.py:465` print `users.email` and ignore the profile email.

**D12. One master résumé for work history.** The bundle's `history` and `years_experience` come from the master résumé (`master_resume()`: master, else usual). The file Job Catcher uploads is still the one picked for the job, else the usual one. *Why:* the proposal names "Claude reads master, Job Catcher reads active" as a cause of wrong history. The file uploaded is a separate choice the user makes per job, and that choice already works.

**D13. Scope is `everywhere` or `job`.** A job-scoped answer has `saved_job_id` when the job is saved, and always has `company_key` (the normalized company name, else the site). It fills for that job and is only offered for another job at the same company. Legacy `site|question` answers become `everywhere` answers, unless the question is company-specific by the catalog or by the existing company-question pattern (`apply_learn._COMPANY`, `apply_learn.py:96`). *Why:* D1. Per-site saving was the cause of "taught on 3 sites, wrong on the 4th" (spec 020).

**D14. Confirmation.** A value the user typed (in the app, in Job Catcher, in Apply-with-Claude chat) is confirmed when saved. A value from Claude, from the résumé, from the account, or from a fact the user never confirmed is unconfirmed. Unconfirmed values fill ordinary fields but never sensitive ones. A sensitive value needs one tap the first time; later changes the user types are confirmed by typing them. *Why:* this answers the proposal's "always or only the first time" question with "only the first time". Asking every time trains people to tap without reading.

**D15. Delete is a soft "forget".** Deleting an answer clears its value, sets `forgotten_at`, and writes the old value to history. Claude's learning never re-adds a forgotten field. Saving it yourself un-forgets it. *Why:* this keeps today's `users.forgotten_answers` promise (spec 029) inside the store, and nothing is ever lost.

**D16. The data import is a script and an admin endpoint, not an Alembic data migration.** Alembic creates the tables and columns only. The import runs per user, has a dry run, writes a report row, and can be re-run without making duplicates. *Why:* the import needs the catalog and the cleaner, which are app code that will change. Alembic data steps that import app code break when that code moves, and they can't do a dry run.

**D17. Rollback is a write-back, not a dual write.** While the switch is on, only the new store is written. Rollback runs `write_back` per user: it regenerates the legacy rows from the store, using the same adapters the old endpoints already use, then clears the user's cutover mark. *Why:* writing to two stores is where bugs hide. The adapters must produce legacy shapes anyway, so the rollback reuses tested code. A round-trip test (legacy → import → write-back → equal) proves nothing is lost.

**D18. A per-user cutover behind one switch.** The `AppSetting` key `profile_store` is `off`, `shadow` or `on`, and `users.profile_store_since` marks a migrated user. Readers use the store only when the switch is `on` and the user is migrated. *Why:* the owner's account goes first and is checked in Chrome before anyone else moves.

**D19. Custom questions and essays are custom fields.** A question outside the catalog becomes a custom field named `custom.<8-char id>` with its wording linked. Essays are custom fields with type `essay` and reuse `offer`: offered, never filled by themselves. *Why:* one mechanism for both, searchable and mergeable in the same way.

**D20. Derived fields are never stored.** `full_name`, `location`, `citizen_or_resident`, `work_unrestricted`, the `not_*` flips, `salary_period`, `today_date`, `skills` and `years` are worked out at read time, as Job Catcher does today in `profileValues`. *Why:* a stored copy goes stale.

**D21. Focused or exploring.** Stored as `wants.mode`. The intake screen (step 3) guesses it from how many different roles the user picks and offers a one-tap switch. Step one stores and serves it, defaulting to null. *Why:* asking outright adds a question to onboarding. A wrong guess costs one tap.

**D22. Facts merge.** Every `profile_facts` row becomes an answer. An exact catalog wording or legacy key match joins that field; anything else becomes a custom field with the fact's question as its wording. Facts added through a confirmed `add_fact` are confirmed. Facts saved from Apply-with-Claude chat answers are confirmed too, because the user typed them. *Why:* the owner said yes to merging, keeping all of them.

## What stays open

**O1 (owner action, before AI goes live in a later step).** The NVIDIA key appears to be on the free trial. The trial terms don't allow production use, and the trial is limited to about 40 requests a minute. Before the AI fallback is switched on for other users, the owner needs a paid NVIDIA plan, or the fallback uses the in-browser model instead. Step one sends nothing to NVIDIA, so it does not wait on this.

## Facts this rests on (read from the code at `aaae2d4`)

- The Alembic head is `f082a1b2c3d4` (`backend/alembic/versions/f082a1b2c3d4_browser_boards.py`).
- Tests run on in-memory SQLite (`backend/tests/conftest.py`), so new tables use `JSON`, not `JSONB`, and partial unique indexes give both `sqlite_where` and `postgresql_where`.
- Migration tests follow `backend/tests/test_migration_meaning_votes.py`: stamp the previous revision on a temp SQLite file, upgrade, check columns, downgrade, plus offline Postgres SQL.
- The server's key cleaner (`apply_learn.normalize`, `apply_learn.py:118`) differs from Job Catcher's (`classify/answers.js:11`): it skips `cleanQuestion`'s numbering step, and both wipe non-ASCII. Step one adds one Unicode-safe cleaner (`app/profile/clean.py`) with shared test vectors. Legacy keys keep being computed the old way, so existing keys still match.
- Shared fill-rule meanings today exclude legal, pay, age and self-ID (`services/fill_rules/schema.py:37`). Those rules decide what a box is filled with. Shared wordings under D9 only identify a question, so they don't weaken that guard. `ALLOWED_MEANINGS` is not changed.
- The answer stores today, with their line numbers, are in [readers-writers.md](readers-writers.md).

## Notes from the build

Things the code showed while building, and the choice made in each case to keep the decision's intent.

1. **Serena can't read the build worktree.** The build ran in `.claude/worktrees/083`, which is git-ignored, so Serena's language server skips it. Code was found and edited with the built-in search and edit tools there instead.
2. **Two new columns, not three.** data-model.md's first line says "three new columns", and FR-002 repeats it. Section 7 and plan.md list two (`users.profile_store_since`, `taught_fields.field_key`). Two were built.
3. **Field ids don't always start with their section.** For example `age.over_18` sits in the `legal` section, and `consent.sms` too. The catalog check requires a dotted id and a known section, not a matching prefix.
4. **The catalog's `legacy` block has `also_columns`.** `pay.expected` uses it for `desired_salary`, and `wants.radius` for `search_radius_unit`. data-model.md doesn't list the key; it is allowed and validated (one owner per column).
5. **Legacy values wider than the contract's types (lossless import, US2).**
   - `avail.start_date` is a `date` field, but the column holds words too ("2 weeks", "ASAP"). An ISO date is checked; words are kept as typed.
   - Money periods: `PER_YEAR` today also has `day` and `week` (bots, Scout). All of them are accepted, not only `year`, `hour` and `month`.
   - `wants.radius` is a `number` with a unit: its value is `{value, unit}` (for example `{"value": 25, "unit": "mi"}`), so the write-back restores `search_radius_unit`.
6. **The cleaner also drops Job Catcher's "Note:" blocks.** `clean_question` starts from the same `cleanQuestion` step as `legacy_key`, so "11) Do you require a visa? NOTE: …" cleans to the question only. The `legacy_key` vectors were produced by running the extension's own `normalizeQuestion` with node.
7. **Coded errors keep their shape inside `detail`.** FastAPI wraps them as `{"detail": {"code": "BAD_VALUE", "field": …, "expected": …}}`. The app's 422 handler used to flatten every 422 to a string; it now keeps a dict detail as it is (no existing 422 sent one).
8. **The catalog route needs a sign-in.** Every `/v1/profile` route accepts the app session or Job Catcher's pass (contracts section 2), so they are all in `tests/api/test_pass_routes.py`'s allowlist. `GET /catalog` skips only the switch check.
9. **The master profile leaves out the work-authorization lines.** US3.5 says no `auth.*` field reaches Claude's text, so "Authorized to work", "Needs visa sponsorship" and "Citizen of their country" are gone when the store is on. plan.md's "Intended differences" didn't list this; it is added there as item 8. The two pay lines (desired salary, minimum pay) become one, "Pay I'm after" (D2).
10. **`personal_details` returns `(names, private)`.** contracts.md says `list[str]`, but its only callers (`ai_boost._personal`, `fill_assist`) take the two lists apart, so the store version keeps that shape.
11. **Import references live in `legacy_keys`.** Each old row leaves a reference on its answer (`=col:…`, `=ca:…`, `=fact:<id>:…`, `=taught:…`, `=sens:…`, ending in a short hash of the old value). That is what makes `apply` idempotent: a row already moved is skipped, and a row changed since (after a rollback) is taken again. Fact ids are kept this way, so old fact ids still resolve and a rollback rewrites the same fact rows. A real `custom_answers` key never starts with `=`, and the adapters never serve these.
12. **Pay and the company-question pattern.** `apply_learn._COMPANY` matches "salary" and "pay". A catalog field's own reuse rule decides the scope (D13), so a per-site pay answer joins `pay.expected` everywhere (D2), and the pattern only scopes questions with no catalog field. "Why do you want to work at Acme?" matches neither the pattern nor a catalog example, so it becomes an everywhere custom field (the catalog's own "Why do you want to work here?" is job-scoped).
13. **Round-trip normalizations (SC-002).** legacy → apply → rollback → legacy gives the same values, except where a decision means it shouldn't:
    - a fact or answer that joined a catalog field with a column fills that column on write-back (the fact itself is kept);
    - where two old values clashed, both keys come back with the winning value, and the other value stays in history;
    - with only `desired_salary` set, write-back also fills `min_pay` (one pay figure, D2);
    - a key's question text comes back as the wording it was asked with, or the field's newest wording for `@`-keys;
    - an answer the user forgot after the move is deleted from `custom_answers` and added to `forgotten_answers`, as the old delete route did.
14. **Rows that don't fit their field's type.** If an old answer can't be read as its field's type (for example a pay answer in words), it goes into that field's history when the field has an answer, or else into a custom field of its own marked `no_match`. Nothing is dropped.
15. **Shadow mode compares moved users only.** Rollout step 3 turns shadow on before the owner's `apply`. A user with nothing in the store would differ everywhere, so shadow compares only users with `profile_store_since` set: apply for the owner while the switch is `shadow`, read the log, then switch `on`. The bundle comparison covers the email, the profile, each answer key's text and the history; the master profile compares line labels. Only key paths are logged.
16. **Old one-site keys on an everywhere answer aren't served.** The golden test found it: a per-site pay key ("careers.acme.com|desired salary") had joined `pay.expected` and was being listed under that site's key with the profile pay figure. Per-site keys are now served (bundle and My answers) only for job-scoped answers, as bundle rule 4 says. An everywhere answer is served by its everywhere keys.
17. **Claude's learning skips any question already known.** That includes a forgotten one. Claude's answers don't link a wording (only typed answers do), so without this a deleted answer would come back as a new custom field and break D15. `learn_from_claude` checks every key the user's answers are known by, forgotten ones included.
18. **Taking back a fact forgets only what was the fact's.** If a chat answer joined a field that holds more than that fact (for example "Earliest start date" with the profile column), taking it back removes the fact's reference and keeps the field's answer. Deleting the only thing an answer held forgets it (D15).
19. **The export always has the `profile` block.** It is empty for users not moved. The legacy blocks come from the store when it serves the user.
20. **The bundle never carries an unconfirmed sensitive value.** D14: such an answer is left out of `profile`, `answers` and `fields` until the user confirms it once.
21. **`FastAPI` dependencies need typed parameters.** `switch.source_of(request: Request)` tells a Job Catcher pass (`form`) from the app (`you`) by the token's prefix, the same rule the auth middleware uses.
22. **Review of PR 1 (#238): fixed.**
    - A merge can't target the field it would merge into (no cycle), nor a field that can't hold it (derived, never saved, or kept per job versus everywhere).
    - A derived sensitive value (work unrestricted, age) is only as confirmed as the answers it comes from (D14).
    - An unconfirmed birth date never overrides the user's own over-18/21 answer.
    - `forget_answer` finds what `set_answer` saved: the same company-key normalization, the field's own scope, and merged keys followed.
    - A saved job that isn't the user's is never linked; `company_of` checks the owner.
    - `restore` goes through `set_answer`'s rules; an empty old value means "forgotten then".
23. **Review of PR 1: left for later, on purpose.**
    - Two first saves of the same new field at the same moment can still 500 on the unique index (the client retries). Fixing it needs an upsert per dialect, which is better done once step 2 moves Job Catcher onto `/v1/profile`.
    - `GET /fields/{key}` builds the whole profile, and `/resolve` reads answers twice. This is fine at today's sizes; tune it in step 2, where these routes become hot.
    - Stored over-18/21 flags can go stale as the user ages. That follows data-model.md (D5: stored, recomputed when the birth date is saved). Deriving them at read time is a later decision.
24. **Review of PR 2 (#239): fixed.**
    - A fact is listed once, however many times it was imported.
    - A refused row (a secret, a field that can't be saved, a company question with no company) is counted as skipped and never stops the user's import; taught boxes are checked for secrets too.
    - Rollback keeps self-ID kinds the store has no field for, and gives each rewritten answer row the store's own stamp.
    - A second apply uses the user's existing custom field again (found by its wording) instead of making a duplicate.
    - One run for everyone at a time (409 while one is going); a failing user is logged and the next one still runs.
    - A taught box with no label is never named after its answer.
    - A dry run after an apply marks rows already moved as `already`.
25. **Review of PR 2: kept as decided.** Rollback writes `desired_salary` from the one pay figure (D2), rather than keeping the old column value. The old value is in the pay answer's history.
26. **Review of PR 3 (#240): fixed.**
    - A refused value (a secret, page-break junk, a field never saved) is left out quietly, as the old endpoints did. It never fails the whole batch or the user's Submit with a 500.
    - Shadow mode can't break what is served: a failure on the store path is logged and the legacy answer goes out.
    - A key the store already knows (an essay, an `@m:…#detail` key) goes back to its own answer, never a new custom field.
    - Deleting a learned key that sits on a profile field (phone, how heard) removes only that key; the profile's answer stays, as the old delete never touched the column.
    - Taking back a chat fact forgets the answer only when it was a question of the user's own that only that fact answered; on a catalog field only the fact goes.
    - A typed taught-box answer joins its field only when the field has no answer (else it goes to history, the import's rule); a box with no label is a site hint only.
    - Smart helpers don't treat a forgotten answer as known; About me reads the store; a renamed or merged custom field moves the bundle version.
27. **Review of PR 3: left for later.** A changed bundle request still loads the user's answers about three times. That's fine at today's sizes; tune it in step 2, when Job Catcher reads `fields` directly.
28. **Review of PR 4 (#241): fixed.**
    - A wording moved to another field in the app stops counting as a form vote.
    - A shared wording never overrides the catalog's own example of another field: three accounts can't redirect "First name".
    - A shared row's original text and language come from the winning field's rows, with ties broken in a fixed order.
    - The daily job takes the session factory like the other jobs, and never runs twice at once.
29. **Review of PR 4: for later.**
    - An owner "block this shared wording" switch needs an Admin screen (step 3).
    - A deleted account's votes stop counting at the next daily run, not at once.
    - The daily count could be one SQL group-by once the table is large.
    - `_aware` exists twice in the package.
30. **T031, how each suite was covered.**
    - Backend: the full pytest suite on each PR. Switch off and on are both run by `test_profile_golden.py` and `test_profile_adapters.py`, since every old endpoint is exercised in both modes there.
    - Frontend and extension: no code of theirs changed in step one (only `extension/MANIFEST.md`). Their suites mock the API, so the switch can't affect them, and they are green on `main` at `aaae2d4`, the base of this stack.
31. **T032, the Chrome test, is not done.** The build session had no Claude in Chrome tools. It needs a local or staging server holding a copy of the owner's data, with Job Catcher pointed at it. Quickstart sections 3 and 4 are still to run, and the GIFs are still to attach to PR 3.
32. **The live test (2026-12-16) and its fixes.** T032 ran on a fresh local copy of the owner's data. The real Job Catcher build was driven by Playwright on 6 real, open application forms, against the local server, and never submitted. Every box filled the same with the store off and on. The dry run placed all 319 rows; the Me pages and the rollback drill passed. Fixed afterwards:
    - **Legal and personal answers in custom fields reached Claude** (conviction, citizenship, visa, SMS consent): the import had kept them as ordinary custom fields because no catalog wording matched exactly. Now `read.private_question` (the app's own never-draft rule, plus SMS consent, also checking the answer for a vague question) keeps them out of `ai_safe_answers`, Claude's text and the tailoring context, and new custom fields with such questions are created sensitive (US3.5).
    - **Re-applying after a rollback logged noise:** the write-back's own copy of the pay figure came back as an "80,000 → 80,000" clash and re-flagged a settled answer. A row that holds the answer's own value is never a clash now.
    - **A timestamp without a timezone** from the database broke `profile_row`'s newest-stamp step when mixed with fresh ones; stamps are made timezone-aware first.
    - Outside 083, the run also found Job Catcher 0.82.0 using `ADVANCE` without importing it (a ReferenceError on every button press while a fill record was open). Fixed in 0.82.1, with a unit test that fails on any undefined name in an entry file.
33. **Left for step 2:** Job Catcher leaves salary boxes "for you" (pay_range / unknown), so the one pay figure never reaches a form. Email, start date and work history showed no visible change on these forms (the owner's profile email is their sign-in email).
34. **Review of the live-test fixes (#242).**
    - Fixed:
      - The privacy rule checks each of the never-draft patterns on its own (a "certify that I am 18" question is still about age).
      - An answer is checked only when it is short, and only for legal or self-ID words, so "built a fraud model for a bank" or "18 years" stay.
      - Re-apply clashes are judged against the answer as it was before the run.
      - Every wording sort uses timezone-aware stamps.
      - Job Catcher's click listener uses `capture.js`'s `advanceButtonIn`.
    - Kept as designed: a legal custom field is now sensitive, so Claude's unconfirmed guess for it isn't filled until the user confirms once (D14).
    - For later: marking existing custom fields sensitive in the database. The step-3 screens show it; the read-time rule already keeps them from AI.
35. **Why part one never deployed.** `main`'s CI failed after each 083 merge on one Job Catcher test, `votes-072` (a real Ashby page). PR runs skip Job Catcher's tests when only the backend changed; `main` always runs everything. Render deploys only a commit whose checks pass, so production stayed on `ba15f41` and the 083 migration never ran. The test fills with fake timers while the fill also waits on a real `crypto.subtle` hash; on a busy CI machine the fake clock ran the fill's time budget out first. Each fake step now gives real work its turn first (`setImmediate`), in `votes-072`, `fill-rules-072` and `precedence-053`. Test-only: no product change.
