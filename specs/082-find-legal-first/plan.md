# Implementation Plan: Find, legal first

**Branch**: `082-find-legal-first` (not created yet) | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)
**Status**: decided (option A; boards off for everyone with a one-time note); building.

## Summary
Split Find into a main part that only uses sources that are fine to use (companies' public job lists, licensed APIs, public feeds), plus one optional, clearly labeled extra, "Job boards in your browser" (Indeed, ZipRecruiter, LinkedIn through Job Catcher). The extra is off by default. Rebuild Find around three tabs: For you, Search and Bots. Fix the tester's bugs along the way: the dead "press Continue", counts that disagree, foreign and off-target results, misses shown as fits, and Second look looking like a filter.

## Technical Context
- **Language/Version**: Python 3.11 (FastAPI backend); TypeScript, React 19, Vite (frontend); MV3 JavaScript (Job Catcher panel).
- **Primary Dependencies**: SQLAlchemy 2 async, Alembic, TanStack Query, Tailwind v4, shadcn/ui (the 061 redesign components).
- **Storage**: Supabase Postgres: 1 new column `users.browser_boards`, no new tables.
- **Testing**: pytest (rules, counts, sources gate), Vitest and Testing Library (Find components), Playwright (390 px phone and desktop screenshots; the extension's bot e2e for the check).
- **Target Platform**: web app (phone and desktop) plus the Chrome extension panel.
- **Project Type**: web application (frontend + backend + extension).
- **Performance Goals**: Find tabs render cached data at once; no skeleton longer than 1 s on a warm server (the tester saw about 5 s on the run page).
- **Constraints**: $0 hosting; the JSearch monthly cap; the phone does everything the computer does (phone parity); no buttons on job pages; AI optional.
- **Scale/Scope**: owner plus friends; about 6 Find screens; 1 migration.

## Constitution Check
| Principle | Check | Status |
|---|---|---|
| I. Portfolio quality | A legal-by-default source policy, explained in the UI and README, is a strong portfolio point | Pass |
| II. User-centric | Three plain tabs, labeled settings, honest costs, phone parity | Pass |
| III. AI | Unchanged; Second look stays optional and shows its cost | Pass |
| IV. Security and privacy | Less third-party scraping by default; no new data collected | Pass |
| V. Tests | Each bug gets a failing test first (counts, place, reasons, gate, check buttons) | Pass |
| VI. Clean architecture | One count function and one source-gate check in `start_run`; UI reads `sources_view` | Pass |
| VII. Simplicity | One switch, no new tables, reuses the existing health/continue flow | Pass |

No violations, so nothing goes in Complexity Tracking.

## Project Structure

### Documentation
```
specs/082-find-legal-first/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
└── contracts/api.md
```

### Source code touched
```
backend/app/models/user.py                     + browser_boards
backend/alembic/versions/<new>.py              add column
backend/app/models/bots.py                     DEFAULT_SOURCES: indeed/zip off
backend/app/services/bots/engine.py            start_run: gate browser boards on user.browser_boards
backend/app/services/bots/service.py           sources_view (where/ready), needs_you on the card
backend/app/services/scout_results.py          count_new_for_you (no long shots)
backend/app/api/v1/attention.py                use it
backend/app/api/v1/scout_runs.py               last run by driver
backend/app/services/scout_rules/place.py      drop named-foreign places when the search has a country
backend/app/services/scout_rules/score.py      reasons as fit/gap
backend/app/services/scout_rules/decide.py     not_your_kind drop
frontend/src/routes/FindPage.tsx               3 tabs: For you / Search / Bots
frontend/src/components/find/*                 ForYou, SearchNow (+ "Keep finding these"), BotsList
frontend/src/components/bots/BotCard.tsx       source rows with Anywhere/Computer tags, needs-you Open/Continue
frontend/src/components/bots/BotEditor.tsx     labeled rows replace the sentence; real titles as chips
frontend/src/components/bots/SecondLookButton.tsx  moved, names its cost
frontend/src/lib/bots.ts                       defaults mirror
extension/panel/src/views/*                    needs-you row on the panel home
```

**Structure decision**: the existing web app layout. Changes stay inside the files above.

## Delivery (4 PRs, each reviewed once, merged after a go)
1. **A, legal by default (backend):** the `browser_boards` switch, the gate, the defaults, `sources_view`, hiding sources that aren't set up. Tests: 0 board orders with the switch off; a bot's choices are kept when it's turned back on.
2. **B, results that fit (backend):** place rule, fit/gap reasons, `not_your_kind`, one count. Tests from a fixture made from the test account's last run (personal details stripped).
3. **C, the new Find (frontend):** three tabs, For you, Search with "Keep finding these", Bots with labeled rows, the extra's section and explanation, Second look and live-search buttons that name the cost. Phone and desktop screenshot tests.
4. **D, the check (extension + card):** Open and Continue on the computer's bot card, words only on the phone, needs-you on the Job Catcher panel home. Extension e2e with the existing lab check page.

The owner sets the API keys in Render at any time (quickstart).

## Owner decisions (final, 2026-12-13)
1. Existing bots with Indeed/ZipRecruiter/LinkedIn on: the extra is **off for everyone**, with a one-time note: "Job boards in your browser are now off. Turn them back on in Bots › Sources." One tap brings it back; each bot's own board choices are kept.
2. Mockup **option A** (three tabs: For you / Search / Bots).

## Complexity Tracking
None.
