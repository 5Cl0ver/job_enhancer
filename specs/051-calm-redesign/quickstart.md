# Quickstart: validating 051

These steps use invented test data only. Never use backend/.env for tests.

## 0. Before any build: the mockup gate (FR-021)
- Open the private mockup artifact on a phone and a computer. Switch light/dark and option A/B.
- The owner picks a direction or asks for changes, and says go. Nothing below starts before that.

## 1. Automated (every PR)
```bash
# frontend
cd frontend && npx tsc --noEmit && npx vitest run && npx vite build
# raw-colour guard (PR A onward): must print nothing
git grep -nE "(text|bg|border)-(red|green|emerald|amber|sky|blue|rose|teal|violet)-[0-9]" -- "src/**/*.tsx" ":!src/components/ui/**"
# backend (PR E)
cd backend && .venv/Scripts/python -m pytest -q tests/test_email_providers.py tests/test_mail_source_parity.py
# e2e, once per PR at the end
cd frontend && npx playwright test
```

**Unit tests to exist:**
- `lib/inboxSections.test.ts`: each event state lands in the right section.
- `useInstantSetting` rollback on error.
- `useSaveForm`: dirty, discard, error keeps values.
- `settingsIndex` search ("phone" → Profile, "follow" → Account).
- `MoveToDialog`: search and recent-first.
- Provider picker rendered from the API.

## 2. Manual walk-through (phone and computer, light and dark)

| Area | Do | Expect |
|---|---|---|
| Feel | Open Today → Find → My Jobs → Inbox → Me → a job | Same title style and width family; no grey paragraph before content; one filled button per screen |
| Inbox | Test inbox with 3 unsure, 6 auto-moved, 4 confirmations | Only Needs you (3) open; Yes folds to "Moved to … · Undo"; Undo restores; then "All caught up · last checked …" |
| Inbox | Check email ▾ → Look back 30 days | Runs the existing re-check; progress line shows |
| Me | Me → Account → Follow-ups 7→10 | "Saved ✓"; reload keeps 10 |
| Me | Me → Profile, edit phone, press back | "Leave without saving?"; Save → Saved |
| Me | Find a setting: "follow" | Jumps to Follow-ups, highlighted |
| Me | Old link /me/profile#answers | Lands on /me/answers |
| Folders | Phone: job ⋯ → Move to folder → Create "Test folder" | "Moved 1 job to Test folder · Undo"; ≤3 taps |
| Folders | Open the folder | Title chip "Test folder ✕"; ✕ returns to All jobs |
| Folders | Folder ⋯ → Rename, Delete | Visible without hover; delete says the jobs stay; Undo works |
| Folders | Phone: long-press a row | Select mode; pick bar uses the app's colours |
| Email | Me → Email → picker | Gmail/iCloud/Yahoo/AOL/Other show numbered steps; Outlook/Proton show the honest line, no form |
| Email | Existing test Yahoo inbox → Check email | Same results as before the change (parity) |
| No AI | Smart boost off, no AI connected | Everything above works |

## 3. Screenshot sweep (PR F)
- A Playwright screenshot of every route at 390px and 1280px, in light and dark. Compare against the mockup.
- Check for leftovers: uppercase eyebrows, shadowed buttons, nested boxes, raw colours.
