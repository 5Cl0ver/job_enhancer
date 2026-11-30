# Data Model: Job Catcher, done right (044)

## Test page (file, `extension/test/bank/pages/<site>-<n>[-step<k>].html`)
- Reduced, scrubbed HTML of one job posting or one form step.
- Kind: `save` or `fill` (from its answer file).

## Answer key (file, `extension/test/bank/answers/<same name>.json`)
- `save`: expected `title`, `company`, `location`, `is_remote`, `url` (and optional `description_starts`).
- `fill`: the test profile name (`alex`) and one entry per box: label, expected value, or `"needs_you"` (agreements, demographics) / `"leave"` (optional extras).
- See [contracts/test-bank.md](contracts/test-bank.md).

## Score (generated, not stored)
- Per page: right / wrong / empty. Per site and overall: totals.
- A baseline file `extension/test/bank/baseline.json` holds the last accepted totals; CI fails when any site's right count drops or any wrong count rises.

## Profile fields (backend, existing autofill profile)
New optional fields: `middle_name`, `preferred_name`, `email` (application email, defaults to the account email), `phone_country` (ISO country), `start_date` (date or text like "2 weeks notice"), `how_heard`, `over_18` (yes/no), `gender`, `race`, `hispanic`, `veteran`, `disability` (each with "Decline to answer"), and school `start_month`/`end_month`.
Validation: all optional; months 1–12 stored as numbers and shown "03"; country change never clears state.

## Learned answer (existing, changed meaning)
- Key becomes the **question kind** when one matches (else the cleaned label).
- Value stores the user's meaning (e.g. `LinkedIn`), mapped to the closest choice when filled.
- A user's hand fix replaces the value at once.

## Keep-filling state (chrome.storage.session)
- Was: per tab + site. Now: per tab + application key (saved job id, else the apply URL without its step part). Ends when the key changes.
