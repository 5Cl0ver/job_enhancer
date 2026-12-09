# Data model — 060

All new server tables are per-user, RLS-protected, and hold **no field values or personal data**.

## ExtensionInstall (extend existing install/check-in row)
- `id`, `user_id`, `install_id` (random per install), `browser`, `first_seen`, `last_seen`
- `version` (current) — unchanged
- **new** `ExtensionInstallVersion`: `install_id`, `version`, `first_seen` — one row per version an install ran (history is no longer overwritten)
- **new** server setting `min_fill_version` (env/config, not per user)

## FillRecord (new)
One per Fill press (or automatic next-step fill).
- `id`, `user_id`, `install_id`, `version`, `created_at`
- `saved_job_id` (nullable) and `job_confidence` (`linked` | `asked` | `none`)
- `system` (`workday` | `greenhouse` | … | `generic`), `host` (domain only), `step_index`, `step_kind` (e.g. `contact`, `questions`, `eeo`, `review`)
- `trigger` (`press` | `next_step`)
- counts: `boxes_seen`, `answer_known`, `verified`, `did_not_stick`, `invalid`, `left`, `changed_by_user`
- `duration_ms`

## BoxOutcome (new, child of FillRecord)
- `fill_record_id`, `meaning` (e.g. `address.line1`, `work_auth.us`, `custom`), `widget` (`text` | `select` | `combobox` | `radio` | `checkbox` | `file` | `date` | `chips`)
- `source` (`profile` | `learned` | `job_files` | `none`)
- `outcome` (`verified` | `did_not_stick` | `invalid` | `left_no_answer` | `left_risky` | `left_unsure` | `changed_by_user`)
- `reason_code` (short enum, e.g. `site_reformatted`, `site_error`, `no_option_match`, `deny_list`)
- **Never**: the value, the label text, the option text.

State: `changed_by_user` replaces the original outcome if the user edits a box Job Catcher touched before leaving the step.

## BugReport (extend)
- `came_back_of` (nullable FK to an earlier report with the same symptom key; set automatically)
- `symptom_key` (system + step_kind + meaning + outcome)
- `live_confirmed_at`, `live_confirmed_by_fill_record_id`
- Status flow: `open → fixed (needs live check) → confirmed` ; `fixed/confirmed → came back` reopens.

## Extension-local (chrome.storage, not server)
- **TabJobLink**: `tab_id → { saved_job_id, origin_url, chain: [urls], opened_at }` — survives service-worker restarts (storage.session), cleared when the tab closes or leaves the chain.
- **FillQueue**: pending FillRecords when offline.
- **LearnedAnswer** gains `deny_category` check at read time and sends `answer_used` (handler exists server-side).

## SiteAdapter (code contract, not stored) — see contracts/site-adapter.md

## Kept answers — PR A as built (rework 2026-12-09)

`custom_answers` (one row per user + `question_key`, as before) gains, in migration `f060a1b2c3d4`:
- `options` (JSON list of strings, nullable): the list the answer was chosen from, at most 40 choices of 120 characters.
- `widget` (≤20, nullable): the kind of box (`select`, `radio`, `buttons`, `combobox`).
- `host` (≤255, nullable): the site it was answered on.
- `seen_count` (int, default 1): raised when the same question is answered the same way again, or when Job Catcher filled it and the user left it (a `confirmed` save: nothing else changes, `source` stays).

Keys of the user's own personal answers (never matched by a near wording; never given to Claude or an AI model — `services/personal_answers.py`):
- `@sensitive_veteran` · `@sensitive_disability` · `@sensitive_gender` · `@sensitive_race` · `@sensitive_hispanic`: self-identification, by what the question asks.
- `@own:<normalized question>`: work authorization, sponsorship, any other legal fact, a conviction, a health or accommodation question — that very question only ("currently require sponsorship" is never "now or in the future").
- `@authorized_to_work` · `@requires_sponsorship` (existing kind keys, from pointing at a box): not written by capture and never used to fill a legal question (only the profile's fact or an `@own:` row is). Personal too.

`source`: null = the user's own (the plan's "you"); `claude` = an answer Claude gave. Personal questions are only ever filled from the user's own.
