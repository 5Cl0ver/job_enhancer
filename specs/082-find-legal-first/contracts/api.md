# API contract changes (082)

## The user's switch (same routes that read and write `smart_boost` today)
- Read: adds `browser_boards: boolean`.
- Write: accepts `{ "browser_boards": true | false }`.

## GET /v1/attention (existing)
`scout_review` is now `count_new_for_you` (Best + Possible, new, no long shots).

## GET /v1/bots/{id} and list (existing): each bot adds
```
sources_view: [
  { key: "feeds", label: "Company job lists", where: "anywhere", on: true },
  { key: "apis", label: "Job APIs", where: "anywhere", on: true, ready: true },
  { key: "indeed", label: "Indeed", where: "computer", on: false, needs_you: false }
]
```
- `where`: `anywhere` | `computer`.
- `ready: false` (the server is missing keys) appears only for admins. For users, the source is left out.

## GET /v1/scout/results (existing): each finding adds
`gaps: string[]`. `why` keeps only fits.

## GET /v1/scout/runs/last?driver=claude (new, small)
The Claude card's last run, or null.

## Job Catcher panel (extension, internal)
The bot view's needs-you row stays the same. It's also shown on the panel home when any check is waiting (Open / Continue).
