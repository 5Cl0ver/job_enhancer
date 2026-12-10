# Quickstart: checking 061

## Before building
1. Open the mockup at https://claude.ai/artifact/G92hmSvQGJNubMd9Niy4Q8 and look at all 7 screens.
2. The owner answers the 3 open questions in [plan.md](plan.md) and says go.

## Each PR
- **Run the checks:** `cd frontend && npx tsc --noEmit && npx vitest run && npx vite build`
- **Screenshot sweep:**
  - `npx playwright test e2e/look-sweep.spec.ts` (added in PR A) takes every route at 390 px and 1280 px, light and dark, with invented data.
  - Compare the shots against the mockup.
- **Names test:** `npx vitest run tests/lib/names.test.ts` fails if a retired name ("master résumé", "AI booster", "collection"…) shows in what the user sees.

## Kit parts (PR A)
| Part | Props | Used for |
|---|---|---|
| `Page` | title, subtitle?, action?, width: "read" \| "wide" | every page |
| `Section` | label, action? | the small grey caps headings |
| `Row` | icon?, title, detail?, trailing? | lists: Needs you, jobs, Me |
| `Tile` | kind ("résumé" \| "letter"), state, actions | a job's files |
| `StatusChip` | stage or meaning | stages, fit, new |
| `SaveBar` | dirty, onSave, onDiscard | typed settings |
| `ActionMenu` | items | ⋯ menus |

## What done looks like
- **New-user walk-through:** a brand-new test account goes through Welcome, saves a job from Find, sees its résumé and letter tiles, and opens the application, without help.
- **Owner check:** the owner opens Today, the job page and Me on phone and computer, and says it looks amazing.
