# Contract: Test bank

## Files
```text
extension/test/bank/
├── pages/<name>.html          # scrubbed page
├── answers/<name>.json        # its answer key
├── profile-alex.json          # the invented test profile (fill pages)
├── baseline.json              # accepted scores per site
└── bank.spec.js               # runs everything, prints the score table
```

## Save answer file
```json
{ "kind": "save", "site": "greenhouse", "url": "https://job-boards.greenhouse.io/acme/jobs/1",
  "title": "Manager, Corporate Security - Platform Security", "company": "Acme",
  "location": "Remote, United States", "is_remote": true }
```
A field set to `null` is not scored. Comparison is case- and space-insensitive; location matches if the expected text is contained.

## Fill answer file
```json
{ "kind": "fill", "site": "taleo", "step": 3, "profile": "alex",
  "boxes": [
    { "label": "City", "expect": "Cedar Falls" },
    { "label": "Address Line 2", "expect": "Apt 12B" },
    { "label": "Gender", "expect": "needs_you" },
    { "label": "Work Phone", "expect": "leave" }
  ] }
```
Boxes are found by label (as the fill engine reads it). Scoring per box: **right** (value matches, or correctly left), **wrong** (any value that isn't the expected one — a wrong pre-filled value left unflagged counts as wrong), **empty** (expected a value, got none).

Optional (spec 052): `"answers": [{question_key, answer}]` — what the applicant remembered elsewhere, added to the profile's; `"pay": {min, max, period}` — the linked saved job's pay. `profile-alex.json`'s `years_experience` is the bundle's years value.

## Rules
- A page is added only after scrubbing: no real employer, person, city, street, phone or email.
- `baseline.json` only moves up; lowering it needs a note in the PR.
- The bank runs in the normal extension unit test job.
