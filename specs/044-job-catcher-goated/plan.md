# Implementation Plan: Job Catcher, done right (044)

**Branch**: `044-job-catcher-goated` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/044-job-catcher-goated/spec.md`

## Summary

Make saving, filling and learning measurably right, then keep them right. First a **test bank**: the Tester Bot's real saved pages (names replaced with invented ones), each with written right answers, scored per site in CI. Then fix by *kind of problem*, not by site: saving stops guessing from the tab title and reads the job data each big site really has; filling puts the profile first and flags wrong pre-filled values; one press fills the whole application; learning matches questions by meaning and maps answers to each site's choices; the big systems' repeating sections and dropdowns are filled; the panel stops moving under the cursor.

## Technical Context

**Language/Version**: JavaScript (ES2022, MV3 extension, esbuild), TypeScript + React (panel and web app), Python 3.11 (FastAPI backend)
**Primary Dependencies**: existing only — Vitest + jsdom (pure extract/fill tests), Playwright (extension e2e), React/TanStack Query, FastAPI/SQLAlchemy/Alembic
**Storage**: Supabase Postgres (profile fields added to the existing autofill profile), chrome.storage (keep-filling state)
**Testing**: Vitest test bank over saved pages (`extension/test/bank/`), Playwright e2e for multi-step fills, pytest for profile fields
**Target Platform**: Chrome MV3 (Windows/Mac), web app (desktop + phone)
**Project Type**: web app + browser extension
**Performance Goals**: a step fills in under 10 s on the big systems, under 5 s on simple forms; the whole test bank runs in under 60 s
**Constraints**: no AI; never store site passwords; fill only from a press (a press covers every step of that one application); repo is public — no real names, companies, cities or emails in test pages
**Scale/Scope**: 22 saving pages + 19 form steps to start, 9 application systems

## Constitution Check

| Principle | How this plan meets it |
|---|---|
| I. Portfolio quality | A scored test bank is a strong, visible engineering story; code fixed by kind, not by special cases |
| II. User-centric | Every change comes from a real tester's failed task; panel stops moving; one-press save |
| III. AI-powered | Not used (owner rule: works fully without AI) — justified, not a violation |
| IV. Security/privacy | Test pages scrubbed to invented data; profile stays the user's own; no passwords |
| V. Test-driven | The bank is written first; each fix lands with the pages that prove it |
| VI. Clean architecture | Extraction stays pure (`src/extract/*`), filling stays pure (`resolve.js`, `classify/*`); site readers are small modules |
| VII. Simplicity | No new libraries; no live crawling robot in this spec |

Gate: PASS.

## Project Structure

### Documentation (this feature)

```text
specs/044-job-catcher-goated/
├── spec.md
├── plan.md            # this file
├── research.md        # decisions + root causes
├── data-model.md      # test page / answer key / score / profile fields
├── quickstart.md      # how to run and read the bank
└── contracts/
    └── test-bank.md   # page + answer-key file format and scoring rules
```

### Source Code (repository root)

```text
extension/
├── src/extract/           # saving: index.js (orchestrator), util.js (mergeJob), new site readers
├── src/autofill/          # filling: resolve.js, session.js, promote.js, classify/*, sections/*, widgets.js
├── src/autofill.entry.js  # keep-filling scope (per application, not per site)
├── panel/src/             # Needs-you list, Remember, Save flow, Report for all users
└── test/bank/             # NEW: pages/, answers/, bank.spec.js, score report
backend/app/               # profile fields (schemas/models + Alembic migration)
frontend/src/              # Autofill memory profile fields; My Jobs list/phone fixes
```

**Structure Decision**: existing layout; the only new folder is `extension/test/bank/`.

## Delivery (PRs, in order)

| PR | Stories | Content |
|---|---|---|
| A | US1 + bank | Test bank (saving + filling pages, scorer, CI), saving fixes, one-press save |
| B | US2, US3, US5 | Profile-first filling, "check this" for wrong pre-filled values, name rule, keep filling per application, résumé every press, learning by meaning, Remember message, profile fields |
| C | US4 | Big systems: repeating sections, searchable/Yes-No dropdowns, follow-up questions, phone codes |
| D | US6 | Panel layout, Needs-you list, Report for all users, My Jobs list/phone fixes |
| E | — | Job Catcher release (manifest bump + release notice) |

B and C share the filling code: C works in `sections/*`, `widgets.js` and site drivers; B in `resolve.js`, `session.js`, `promote.js`, `classify/*`, the entry's keep-filling. Each PR: one review, one re-check, merged only when CI is green and no application run is open.

## Complexity Tracking

None.
