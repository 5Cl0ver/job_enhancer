# Implementation Plan: Job Bots (046)

**Branch**: `046-job-bots` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

## Summary

The app runs its own job-hunting bots. A **bot engine** on the server plans each run and owns the **brain** (data-driven rules + rule scoring). **Server sources** (company job feeds, job APIs) run on the server. **Browser sources** (Indeed, ZipRecruiter, LinkedIn off by default) run in Job Catcher in the user's own browser, one visible tab, steady pace, daily limits; a site check pauses that site and asks the user. Every source and every site reader is its own module behind one interface, so one breaking never stops a run. Results flow into the existing Scout runs, results and history (driver = bot), so the user-facing flow stays the one people already know.

## Technical Context

**Language/Version**: Python 3.11 (FastAPI, SQLAlchemy async, Alembic, httpx); JS ES2022 MV3 extension (esbuild) + React panel; React/TS app
**Primary Dependencies**: existing only — httpx (feeds/APIs), rapidfuzz (repeats/title match), chrome.alarms/tabs (already permitted)
**Storage**: Supabase Postgres — `bots`, `bot_sources` (per-bot settings), `site_health`, `company_feeds`, `scout_drops`; reuse `scout_runs`, `scout_findings`, `scout_run_events`
**Testing**: pytest (rules, scoring, each source with recorded JSON fixtures, engine with fakes); Vitest (each site reader on saved pages, pacing/limits/check detection pure logic); Playwright (browser bot on lab pages: results → postings → next page, check page pauses, broken page skips); frontend Vitest
**Target Platform**: Render (API + a scheduled runner), Vercel (app), Chrome (Job Catcher)
**Performance Goals**: row rules < 200 ms per 30 rows; a feed company fetch < 3 s; browser pacing ≥ the set minimum waits
**Constraints**: no AI required; no detection evasion; LinkedIn off by default; keep when in doubt; no field/country hard-coding; API terms respected; no personal data in logs or bug reports
**Scale/Scope**: owner + friends now, built to grow; free API tiers

## Constitution Check

| Principle | Fit |
|---|---|
| I. Portfolio quality | Clear layers (engine, brain, sources, readers), interfaces, test banks per layer |
| II. User-centric | Bots page, visible reasons, pause-and-ask instead of silent failure |
| III. AI | AI optional; app fully works without it (owner direction) |
| IV. Security/privacy | Runs in the user's own session; nothing evasive; keys server-side; no personal data in logs/reports; owner-only data |
| V. Test-driven | Saved-page/recorded-feed tests written before each reader/source |
| VI. Clean architecture | One interface per layer; site/source modules isolated |
| VII. Simplicity | Reuse Scout runs/results UI; no new libraries; no geocoding service in v1 |

Gate: PASS.

## Architecture

```text
                ┌──────────── Bot engine (server) ────────────┐
 Bots page ───▶ │ plan run → sources in order → brain → save   │ ──▶ Scout runs / results / history
 schedule  ───▶ │ (scout_runs, scout_findings, scout_drops)     │
                └───────┬───────────────────────────┬──────────┘
                        │ server sources            │ browser work orders
              ┌─────────▼─────────┐        ┌────────▼──────────────────────┐
              │ feeds: greenhouse, │        │ Job Catcher bot runner         │
              │ lever, ashby, sr,  │        │ pacing · limits · check detect │
              │ recruitee, workday │        │ readers: indeed, ziprecruiter, │
              │ apis: adzuna, …    │        │ linkedin (off) — one module    │
              └────────────────────┘        │ each, results + next + posting │
                                            └────────────────────────────────┘
```

- **Engine** (`backend/app/services/bots/engine.py`): creates a run (Scout run, driver `bot`), walks sources in order, sends row facts through the brain, stores drops, asks for postings, scores, stores findings, finishes. Browser work is handed to Job Catcher as **work orders** (search URL, limits, what to read); Job Catcher returns rows and postings; the engine decides.
- **Brain** (`backend/app/services/scout_rules/`): pure — `decide_row`, `decide_posting`, `score`, `flags`; data tables `levels.json`, `regions.json`; parsers `pay.py`, `place.py`, `years.py`.
- **Server sources** (`backend/app/services/bots/sources/`): one module each implementing `fetch(query) -> list[RowFacts|Posting]`, with timeouts, retries with backoff, and per-source health.
- **Browser runner** (`extension/src/bot/`): `runner.js` (work-order loop in one labeled tab), `pace.js` (pure: waits, daily counts), `checks.js` (pure: detect captcha/verify/sign-in/429 pages), `readers/<site>.js` (results rows, next page, posting — reusing `src/extract/*`), reporting to `/v1/bots/runs/{id}/…`. Side panel shows "Bot running: Indeed, page 2 — Stop".
- **Repeats** (`backend/app/services/bots/dedupe.py`): source ids → canonical link → normalized key (existing `scout_dedupe` extended).

## Project Structure

```text
specs/046-job-bots/  spec.md plan.md research.md data-model.md quickstart.md contracts/{bot-api.md,work-orders.md}
backend/app/services/scout_rules/      # brain (pure) + data tables
backend/app/services/bots/             # engine.py, dedupe.py, schedule.py, health.py, sources/{greenhouse,lever,ashby,smartrecruiters,recruitee,workday,adzuna,jsearch,...}.py
backend/app/api/v1/bots.py             # bots CRUD, start/stop, work orders, rows/postings in, continue after check
backend/app/models/bots.py             # Bot, SiteHealth, CompanyFeed, ScoutDrop
backend/alembic/versions/<new>.py
backend/tests/{bots,scout_rules}/ + fixtures/{feeds,rows,postings}/
extension/src/bot/{runner,pace,checks}.js + readers/{indeed,ziprecruiter,linkedin}.js
extension/test/bot/ (saved results/posting/check pages) + e2e/bot.spec.js + test/lab/bot/*
extension/panel/src/views/Bot.tsx      # running / needs you / stop
frontend/src/routes/bots/*, components/bots/*  # Bots page, bot editor, site health, run view (reuses Scout history/results)
```

## Delivery (PRs, in order)

| PR | Content |
|---|---|
| A | Brain: `scout_rules` (levels, pay, place, years, row/posting decisions, rule scoring) + data tables + row/posting test banks. Pure, no wiring. |
| B | Bot engine + data model + API + server sources (feeds first, then APIs) + dedupe + scheduler + logging + site health; bot runs show in Scout history/results. |
| C | Browser bot in Job Catcher: runner, pacing/limits, check detection + pause/continue, Indeed and ZipRecruiter readers, LinkedIn reader (off by default), broken-reader detection + bug report; panel view. |
| D | Local companies by code: nearby employers (open map data + search-engine API), careers-page and applicant-system detection; company feeds grow every run. |
| E | Experience: bot card + templates + live first run, mission control, live run view, swipe sorting, filtered-out bin, learning from skips, morning summary, run receipt, freshness and still-live; résumé-type level words editor. |
| F | Chrome Web Store disclosure text, help page, LinkedIn opt-in note, Job Catcher release; Claude Scout unchanged and documented as optional. |

Each PR: tests first, one review + one re-check, merge only with no open Scout/apply run.

## Groundwork this spec adds (found missing)

- **Notifications**: the app has no email sending or web push today. The morning summary needs both: web push (the app as an installable PWA, VAPID keys) and email through a free-tier sender, with an unsubscribe link and per-user times. Built in PR E, reused by 045 and 048.
- **Scheduling**: bot schedules run on the existing in-process APScheduler (main.py), kept awake by the existing 10-minute keep-alive; a run missed while the server slept starts on wake, once.
- **Action layer**: each bot action (create, start, stop, keep, skip, change rule) is one service call used by the API now and by the Ask bar and AI tools in 048.
- **Roadmap**: see [../ROADMAP-assistant.md](../ROADMAP-assistant.md) — 046 → 045 → 047 → 048.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Boards change markup | Reader per site + saved-page tests + broken-reader detection + skip-and-continue |
| Boards block/limit | Feeds/APIs first; steady pace; daily limits; pause and ask on checks; LinkedIn off by default |
| Account risk for users | Never evade detection; user's own session at human pace; clear disclosure; easy Stop |
| Chrome Web Store review | Single purpose (job search help), disclosed behavior, user-started/scheduled only |
| Free API limits | Feeds first; per-API budgets; skip with a note when spent |
| Rule scores miss nuance | Score parts shown; "possible" band kept wide; optional Claude re-read later |

## Complexity Tracking

| Item | Why needed | Simpler option rejected because |
|---|---|---|
| Work-order split between server and extension | Boards must be read in the user's browser; decisions must stay in one tested place | Deciding in the extension would duplicate the brain in JS and split testing |
