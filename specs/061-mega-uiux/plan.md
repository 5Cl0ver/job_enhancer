# Implementation Plan: The whole app, redesigned (061)

**Branch**: `061-mega-uiux`, created from `main` at build time | **Date**: 2026-12-09 | **Spec**: [spec.md](spec.md)
**Mockup**: https://claude.ai/artifact/G92hmSvQGJNubMd9Niy4Q8

> Plan only. Nothing is built, committed or merged until the owner picks a direction on the mockup and says go.

## Summary

Build one shared look and kit first, then move every page onto it, starting with the pages people see most:
- Today;
- a job's page;
- Find;
- Welcome;
- Me.

051's research and kit (Page, Section, Row, SettingRow, SaveBar, StatusChip, ActionMenu) are reused; only the values change to the new look. Each PR is seen working on phone and computer before the next one starts.

## Technical Context

**Language/Version**: TypeScript 5 / React 19 (app), JS + React (Job Catcher panel), Python 3.11 (only for the cover-letter upload and the sign-up name)
**Primary Dependencies**: no new libraries. These are existing: Vite, react-router-dom 7, TanStack Query 5, Tailwind v4 tokens, shadcn/ui, sonner. Added: the Geist and Instrument Serif fonts from Google Fonts.
**Storage**: no migration. Cover letters already have rows and Supabase Storage; this only adds an upload path.
**Testing**: Vitest + Testing Library; a Playwright screenshot sweep on every route at 390 px and 1280 px, light and dark; pytest for the upload.
**Target Platform**: phone (390 px) and computer (1280 px+); Vercel + Render.
**Constraints**:
- $0 hosting.
- Works with no AI.
- The phone has the same features as the computer.
- Taps ≥44 px, inputs ≥16 px.
- WCAG AA contrast in both themes.
- The repo is public: invented data in tests and screenshots.
- API and MCP names stay; only the words shown change.

**Scale/Scope**: ~45 routes, the Job Catcher side panel, the welcome flow, and the sign-up page and email.

## Constitution Check

| Principle | Status |
|---|---|
| I. Portfolio quality | ✅ The most visible upgrade the project can make; one kit and a CI guard against raw colours keep it consistent |
| II. User-centric | ✅ Driven by the owner's words and a real new-user test; AA contrast and 44 px targets |
| III. AI optional | ✅ Nothing requires AI; AI-only buttons explain what they need |
| IV. Security/privacy | ✅ No new data except a letter upload on the existing storage path; the confirmation email changes only its sender name |
| V. Test-driven | ✅ Each kit part unit-tested; screenshot sweep per PR; each fix seen failing first |
| VI. Clean architecture | ✅ One token source, one kit, one name list (`lib/names.ts`) used by app, panel and MCP descriptions |
| VII. Simplicity | ✅ No new libraries or migration; 051's kit reused, not reinvented |

**Gate: PASS.**

## Phase 0: Research
See [research.md](research.md). 051's research (the inventory of current styles, the patterns) still applies.

## Phase 1: Design
- **Data**: none new. These are the only changes:
  - `POST /v1/cover-letters/upload` (same storage and limits as résumé upload);
  - a sign-up `name`, which goes to the existing user name field.
- **Contracts**: the kit's component props are listed in [quickstart.md](quickstart.md); no API changes beyond the upload.
- **Words**: `frontend/src/lib/names.ts` is the one list of names (US7). A test fails if an old name appears in what the user sees.

## Build order (each PR small, seen working, owner looks between A and B)

| PR | What | Proves |
|---|---|---|
| **A** | Look + kit: tokens (paper, ink, lime, meaning colours), fonts, Page/Section/Row/Tile/StatusChip/SaveBar/ActionMenu, one-name list, raw-colour CI guard | Kit storybook page matches the mockup |
| **B** | Today (US2) + a job's page (US3) | Owner's daily screens look like the mockup |
| **C** | Find with Save (US4) + Welcome + sign-up name + "check your inbox" (US5) | A new tester gets through first visit |
| **D** | Me grouped list + split Profile and Résumés (US6) + cover-letter upload and no-story draft (US9) | Any setting in 2 taps; a letter on day one |
| **E** | Inbox + Folders + email picker (051 US2/US4/US5) | 051's tests |
| **F** | Job Catcher panel look + install/update in pictures (US10) | Panel matches; owner updates without help |
| **G** | Dark mode pass + full sweep of remaining pages (Analytics, Admin, bots) | Screenshot sweep clean |

## Not in this plan
- The Job Catcher AI fill layer (its own spec next).
- Gmail/Outlook sign-in connectors.
- The Chrome Web Store.

## Open questions for the owner (answer on the mockup)
1. Is the look right: warm paper, black ink, lime? Or would you rather start dark?
2. Should Today and My Jobs stay on one page (as now), or become two items in the menu (as drawn)?
3. On a job's page, should "Open application" also start Job Catcher filling?
