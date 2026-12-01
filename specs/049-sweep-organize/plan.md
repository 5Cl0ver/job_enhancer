# Implementation Plan: Knows you, organized (049)

**Branch**: `049-sweep-organize` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

## Summary

Make the app actually know the user (one "About me" read model fed by the master résumé; honest, field-aware scoring; title suggestions; auto-tailoring) and reorganize the whole product into **Find · My Jobs · Apply · Me + Today** with full phone parity. Tester Bot's 0.55.0 findings are triaged in before building.

## Technical Context

**Language/Version**: Python 3.11 (FastAPI, SQLAlchemy, Alembic); React/TS (Vite, TanStack Query, shadcn); MV3 extension panel (React)
**Primary Dependencies**: existing only
**Storage**: Supabase Postgres — new per-field data files (JSON, in repo), `title_links` (anonymous title↔field counts), user setting `follow_up_days` exposed; settings consolidated (min pay/place/skills/avoid words single source with type overrides — migration moves existing values)
**Testing**: pytest (about_me, scoring bank with nurse/welder/teacher/IT résumés + postings, title suggestions, learning offers, migrations); vitest for every reorganized screen + redirects; Playwright smoke for nav and folders on phone viewport; the 044 test bank unchanged
**Target Platform**: web (desktop + phone), Job Catcher panel
**Constraints**: no AI; no lost data during consolidation (migration copies, never drops, with a dry-run test); old routes redirect; plain words; phone-first
**Scale/Scope**: whole app IA; backend scoring core

## Constitution Check

User-centric (scenario tap targets), Simplicity (fewer places, one source per fact), Test-driven (field banks), Clean architecture (about_me read model), Security/privacy (shared title links anonymous, counts only). PASS.

## Structure

```text
backend/app/services/about_me.py            # single read model (résumé, titles, years, skills, certs, place, pay, avoid)
backend/app/services/skills_data/<field>.json   # per-field skills, certs/licenses, related titles, level words hints
backend/app/services/scout_rules/score.py   # blend skills; title cap; certs flag
backend/app/services/bots/engine.py         # all-source title filter; about_me; field-aware sources
backend/app/services/bots/titles.py         # title suggestions (past titles + related + level from years)
backend/app/services/apply_driver.py        # auto-build files at start
backend/app/services/bots/learn.py          # reason→setting offers; keep/apply credit; title_links
frontend/src/components/layout/nav.ts       # Find · My Jobs · Apply · Me; phone Today · Find · Ask · Inbox · Me
frontend/src/routes/{find,me,today}/*       # merged areas; redirects from /search?tab=scout, /bots, /matches, /autofill, /settings, /ai-apply
frontend/src/components/today/TodayCard.tsx # one Today
frontend/src/components/jobs/ApplyChooser.tsx, folders (phone create/rename/delete/bulk move)
extension/panel/src/App.tsx                 # tabs This page · My Jobs · Write · Me; Open app → /jobs
```

## Delivery (PRs)

| PR | Content |
|---|---|
| A | about_me + per-field skills data + honest scoring (all-source title filter, title cap, unknown skills 0, certs/degree/max-years flags) + field banks + profile_text update |
| B | Title suggestions + setup prefill (place/country/currency) + field templates as data + field-aware sources |
| C | Apply for me auto-tailor (résumé + letter) |
| D | Settings consolidation (single source per fact, type overrides) — migration with dry-run test |
| E | Organization 1: Find (bots + Claude bot type + saved-search bots + board search, one Results/History), Today (one card), redirects |
| F | Organization 2: Me area, Apply chooser, job page layout, glossary, page layout rule, phone nav, folders on phone + bulk move, follow-up days, panel tabs |
| G | Learning: reason→setting offers, keep/apply credit, anonymous title links |
| I | Smart boost core: one `ai_boost` module (model list + fallbacks, timeouts, caps via allowance kinds, app budget, cache, PII strip, strict parsing, silent fallback), replace the retired model id, model health check that really calls the model, consent switch under Me → My AI |
| J | Smart boost helpers: titles from résumé (bot setup, résumé types), second look on top results (note + nudge, never drops), answer drafts for new questions (blocked for self-ID/consent/legal/salary), bullet reword with no-new-facts check — each a tap-to-accept suggestion |
| H | Tester Bot 0.55.0 fixes (triaged when the report arrives; may fold into A–F) + release |

One review + one re-check per PR; merge only with no open apply/Scout/bot run.

## Complexity Tracking

| Item | Why | Simpler option rejected |
|---|---|---|
| Settings consolidation migration | Same fact in 3–4 places causes wrong behavior | Leaving duplicates keeps the bugs and confusion |
