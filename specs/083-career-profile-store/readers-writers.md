# Every reader and writer, and what step one changes (083)

Read from the repo at commit `aaae2d4` on 2026-12-15. Line numbers can drift. When one is off, find the function by name (Serena `find_symbol`). "Adapter" means: keep the function, and when `uses_store(user)` is true, call the profile service instead of the old table (contracts/api.md section 3). "Swap" means: always call the profile service, because the service itself falls back to the legacy read when the store is off for that user.

## A. Writers (backend)

| # | Where | What it writes today | Step one |
|---|---|---|---|
| W1 | `api/v1/users.py:107` `update_application_profile` (PUT application-profile) | `application_profiles` columns | Adapter → `set_answer` per field |
| W2 | `api/v1/users.py:131` `fill_profile_from_resume` | Empty profile columns, from the active résumé (`:141`) | Adapter. Source `resume`. Reads the master résumé (D12). |
| W3 | `api/v1/looking_for.py:54` `put_looking_for` | `min_pay`, `search_*`, `remote_rule`, `avoid_words`, `skip_companies` | Adapter → `wants.*`, `pay.expected` |
| W4 | `api/v1/users.py:192` `upsert_custom_answers` (PUT custom-answers) | `custom_answers`; `apply_learn.unforget` | Adapter → `legacy.key_to_field` + `set_answer` |
| W5 | `api/v1/users.py:275` `mark_answers_used` | `custom_answers.use_count`, `last_used_at` | Adapter → `mark_used(legacy_keys)` |
| W6 | `api/v1/users.py:303` `delete_custom_answer` | Deletes the row; `apply_learn.forget` → `users.forgotten_answers` | Adapter → `forget_answer` |
| W7 | `services/apply_learn.py:234` `learn` (from `apply_runs.py:1560` `decide`) | `custom_answers` with source `claude` | Swap → `set_answer(source="claude")` |
| W8 | `services/apply_learn.py:273` `forget` / `:282` `unforget` | `users.forgotten_answers` | Swap → `forget_answer` / implied by `set_answer` |
| W9 | `services/apply_runs.py:585` `_remember`; `:602` `record_answers` (insert `:585`, delete `:641`, update `:656`) | `profile_facts` | Swap → `set_answer(source="you", saved_job_id, wording)` / `forget_answer`. The run question's `fact_id` stores the answer id. |
| W10 | `services/actions/profile.py:49` `add_fact` (confirmed action) | `profile_facts` upsert | Swap → match or custom field, `set_answer(source="you")` |
| W11 | `services/actions/profile.py:100` `edit_fact` | `profile_facts.answer` | Swap → `set_answer(source="you")` by answer id or old fact id |
| W12 | `api/v1/apply.py:712` `edit_fact` / `:726` `delete_fact` (PATCH / DELETE profile-facts) | `profile_facts` | Adapter |
| W13 | `api/v1/autofill.py:139` `teach`; `:222` `edit_taught`; `:243` `forget_taught` | `taught_fields` | Keep, and also set `taught_fields.field_key`. A typed answer also goes to `set_answer(source="form")`. |
| W14 | `api/v1/autofill.py:434` `promoted` | `users.learn_promoted_at` | Unchanged |
| W15 | `services/fill_rules/votes.py:43` `record` | `meaning_votes` (hashes) | Unchanged. Shared wordings are separate (D9). |
| W16 | `services/skill_inventory.py:103` `set_level`; `:125` `remove` | `skill_inventory` | Unchanged. It is already one store, and `exp.skills` is derived from it. |
| W17 | `services/resume_choice.py:110` `make_usual`; `:132` `take_over`; `api/v1/ai.py:263` `set_master_resume`; `:308` `set_usual_resume`; `:101` `upload_resume`; `:333` `delete_resume` | `resumes.is_active` / `is_master` | Unchanged (one master already). History reads change instead (R5). |
| W18 | `services/scout_tracks.py:152`, `:164`; `services/bots/service.py:127`, `:595`; `services/scout_runs.py:194`, `:214` | `min_pay` overrides on types, bots, missions | Unchanged (D10) |
| W19 | `services/users.py:21` `create_user`; `api/v1/users.py:66` `update_profile` | `users.email`, `users.name` | Unchanged. They are read only as the `account` fallback. |

## B. Readers (backend)

| # | Where | Reads today | Step one |
|---|---|---|---|
| R1 | `api/v1/users.py:93` `get_application_profile` | The profile row | Adapter |
| R2 | `api/v1/users.py:179` `get_custom_answers` | `custom_answers` | Adapter |
| R3 | `api/v1/apply.py:701` `list_facts`; `:690` `_fact` | `profile_facts` | Adapter |
| R4 | `api/v1/looking_for.py:27` `_out` / `get_looking_for` | Search columns | Adapter |
| R5 | `services/autofill_bundle.py:41` `bundle_version`; `:85` `build_bundle` (profile `:88`, answers `:91`, taught `:98`, active résumé `:66` / `:108`) | Profile, answers, taught, active résumé, `users.email` | Swap → `read.bundle_version` / `read.autofill_bundle`. `api/v1/autofill.py:45-86` calls the new functions. |
| R6 | `services/master_profile.py:61` `profile_text` (email from `users.email` `:91`, answers `:67`, facts `:76`, résumé `:75`) | Everything | Swap → `read.master_profile_text`. Keep `master_resume()` (`:33`) where it is; it is already the one master. |
| R7 | `services/master_profile.py:47` `facts` (used by `apply_runs.py:2031`, `api/v1/apply.py:701`) | `profile_facts` | Swap → `read.ai_safe_answers` for the brief; the adapter for the route |
| R8 | `services/effective_settings.py:345` `load_profile`; `:196` `resolve`; `:366` `effective_settings` | Profile search columns, `min_pay` | `load_profile` returns a namespace built from `read.values(wants.*, pay.expected, address.*)` when the store is on. `resolve` is unchanged (it accepts rows or simple namespaces, `:205`). Every caller below is then covered with no edit of its own. |
| R8a | `services/about_me.py:311` `about_me` / `:195` `build` | via R8 | Covered by R8 |
| R8b | `services/bots/service.py:323` `bots_out`; `:575`; `:600`; `:677` `offers` | via R8 | Covered by R8 |
| R8c | `services/bots/engine.py:177` `bot_criteria` (from `:432` `start_run`) | via R8 | Covered by R8 |
| R8d | `services/scout_runs.py:710` `_with_state` (city, state); `:729` `_criteria` | Profile via R8; city and state directly | `_with_state` → `read.values(address.city, address.state)` |
| R8e | `api/v1/jobs.py:73` `search_country` → `home_country` | `search_place`, `country` | Covered by R8 (`home_country` in effective_settings `:285`) |
| R9 | `services/cover_letters.py:399` `_profile`; `:405` `_name`; `:414` `signer_name`; `:419` `file_name`; `:442` `_header` (`users.email` `:465`) | Names, city, state, phone, email, links | Swap → `read.tailoring_context`. The header email becomes `contact.email` (D11). |
| R10 | `services/person_names.py:13` `goes_by`, `:22` `for_file` | Pure, given a row | Unchanged. `tailoring_context` hands it a namespace with the same attribute names. |
| R11 | `services/apply_resume.py:73` `person_name`; `:82` `_file_name` | Names | Swap → `tailoring_context` |
| R12 | `services/apply_driver.py:764` `_profile` (`_NAMES` `:279`; sensitive_answers) for `_final` `:774` | Names, `sensitive_answers` | Swap → `read.values(contact.*, selfid.*, consent.sms)` with the same attribute names |
| R13 | `services/ai_boost.py:311` `_personal`; `:339` `personal_details` | `users.name`, `users.email`, profile names, email, phone, address | Swap → `read.personal_details`. It must also include `contact.email` and `account` values, so nothing personal reaches NVIDIA. |
| R14 | `services/smart_helpers.py:478` `answer_draft` → `services/boost_rules.py:134` `profile_answer` (sponsorship, authorization `:144`, over_18 `:150`, desired_salary `:156`, sensitive `:163`) | Profile columns, plus a custom-answers key check `:501` | `answer_draft` passes `legacy.profile_row(store)` to `profile_answer` (same attributes). The key check uses the adapter. `desired_salary` is `pay.expected` (D2). |
| R15 | `services/fill_assist.py:832` (`POST /v1/answers/fill-assist`) | via R13 | Covered by R13 |
| R16 | `services/answer_suggest.py:191` `never_sent` (the never-send-to-AI check); `:243` `suggest` (retired, always "off") | No answer store | Unchanged. The step-2 `FieldSuggester` must call `never_sent` before any wording leaves the server (contracts section 5). |
| R17 | `api/v1/users.py:376` `export_data` (profile `:544`, answers `:566`, taught `:583`, votes `:594`, skills `:606`, facts `:634`) | All | Add the `profile` block. Build the legacy blocks through the adapters when on. |
| R18 | `api/v1/skill_inventory.py:114`; `api/v1/cover_letters.py:177`, `:184`; `api/v1/resume_pieces.py:56`, `:76`, `:89`, `:118`, `:154`; `services/actions/prepare.py:64`, `:89`, `:212`, `:224`, `:258`; `services/apply_tailor.py:76`, `:94`, `:114`; `services/apply_resume.py:195`; `services/apply_driver.py:589`; `services/resume_blocks.py:655`; `services/resume_choice.py:150`, `:166`; `services/about_me.py:236`, `:273` | `master_resume()` and skills | Unchanged (already the master). `apply_tailor.py:94` and `:114` take names from `tailoring_context`. |
| R19 | `services/resume_history.py:105` `upgrade_active`; `api/v1/ai.py:198` `download_active_resume_file`; `:479` `work_history`; `api/v1/jobs.py:118` `get_match`; `services/scout_runs.py:1320` `resume_ready` | `is_active` directly | `work_history` (`ai.py:479`) and `get_match` (`jobs.py:118`) read `read.experience` (master). The file download and `resume_ready` stay on the usual file (D12). |
| R20 | `services/fill_rules/service.py:99` `build_map`; `votes.py:74`–`:161` | `meaning_votes` | Unchanged |
| R21 | `mcp_server.py` tools, see contracts/api.md section 4 | | As listed there |
| R22 | `services/onboarding.py:77`, `:136` (`profile_reviewed_at`) | Onboarding only | Unchanged |

## C. Callers outside the backend (no code change in step one; served by the adapters)

**Job Catcher (extension)**

| Call (file:line) | Endpoint | Served by |
|---|---|---|
| `src/background/autofillCopy.js:97` | GET `/v1/autofill/bundle` | R5 |
| `src/background.entry.js:2100` `saveCustomAnswers` (from `autoSaveAnswers` `:1361`, `learnAnswer` `:1786`, `editSavedAnswer` `:3132`, `undoSavedAnswer` `:3139`, `promoteOnce` `:909`) | PUT `/v1/users/me/custom-answers` | W4 |
| `background.entry.js:1800` `forgetCustomAnswer`; `:3199` | DELETE `/v1/users/me/custom-answers/{key}` | W6 |
| `background.entry.js:2131` (from `autofill.entry.js:848`) | POST `/v1/users/me/custom-answers/used` | W5 |
| `background.entry.js:1945` `profileFieldNow` | GET `/v1/users/me/application-profile` | R1 |
| `background.entry.js:1960` `saveProfileFields` (from `autoSaveProfile` `:1474`, `addToProfile` `:3218`, `undoProfileAnswer` `:3257`, `fillPicked` `:3655`) | PUT `/v1/users/me/application-profile` | W1 (source `form`) |
| `background.entry.js:1865` `saveTaught`; `:1892` `taughtApi` | POST / GET / DELETE `/v1/autofill/taught` | W13 |
| `background.entry.js:924` | POST `/v1/autofill/promoted` | W14 |

The key formats Job Catcher sends are built in `classify/answers.js:11` (`normalizeQuestion`), `:337` (`answerKey`), `:349` (`ownKey`), `:354` (`ownSensitiveKey`); `classify/learnMeaning.js:57` (`meaningKeyFor`); `resolve.js:196` (`learnKeyFor`); and `background.entry.js:1406` (the final `site|` / `essay|` key). `legacy.key_to_field` must accept every one of these formats (data-model section 9).

**Web app (frontend)**

| Page (route) | Hook (file:line) | Endpoint | Served by |
|---|---|---|---|
| Me (`/me`, `routes/MePage.tsx:209`) | several | read-only | R1, R2, R4 |
| Me › Profile (`/me/profile`, `MeSectionPage.tsx:94`) | `hooks/useApplicationProfile.ts:74`, `:83` | GET / PUT application-profile | R1 / W1 |
| Me › What you want (`/me/wants`, `MeSectionPage.tsx:117`) | `hooks/useLookingFor.ts:48`, `:56`; `ApplicationProfileCard` part `pay` | looking-for; application-profile | R4 / W3; R1 / W1 |
| Me › My answers (`/me/answers`, `routes/AutofillMemoryPage.tsx:34`–`:43`) | `hooks/useCustomAnswers.ts:32`, `:42`, `:51`; `useTaughtBoxes.ts:23`, `:33`, `:41`; `MoreAnswersCard.tsx:93` | custom-answers; taught | R2 / W4 / W6; W13 |
| Me › Résumés (`/me/resumes`, `ResumesPage.tsx:26`) | `hooks/useApply.ts:330`, `:336`, `:344` (facts, in `ResumesCard.tsx:233`) | profile-facts | R3 / W12 |
| Welcome (`/welcome`, `ResumeStep.tsx:185`, `:218`; `WantsStep.tsx:96`) | application-profile, from-resume, looking-for | | W1, W2, W3 |
| Draft answer (`components/answers/DraftAnswer.tsx:170`) | PUT custom-answers | | W4 |

## D. Coverage check

Every store in the proposal's "How questions find answers today" table maps here:

- Application profile: W1–W3, R1, R4, R5, R6, R8–R14.
- Saved answers: W4–W8, R2, R5, R6, R14.
- Taught boxes: W13, R5.
- Facts: W9–W12, R3, R6, R7.
- Résumé: W17, R18, R19.
- Résumé types: W18, R8.
- Shared fill rules and votes: W15, R20.

The duplicates the proposal names each end in one field:

- Pay: `min_pay`, `desired_salary` and `@desired_salary` (site-scoped) → `pay.expected`.
- Email: profile email and account email → `contact.email`.
- Name: `users.name` and the profile names → `contact.*`.
- Master vs active for history → the master (R5, R19).
- Legal and self-ID: profile columns and `@authorized_to_work`, `@requires_sponsorship`, `@sensitive_*` → `auth.*`, `selfid.*`.
- How heard: column and `@how_heard` → `app.how_heard`.
