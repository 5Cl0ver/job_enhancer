# Implementation Plan: Job Catcher — fix the roots, not the sites

**Branch**: `060-job-catcher-root-fix` (from `main`) | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)
**Input**: [spec.md](spec.md), evidence in [research.md](research.md)

> Plan only. Nothing is built, committed or merged until the owner says go.

## Summary

Job Catcher fails because of how we build and ship it, not because of any one site: fixes don't reach the owner, nobody can see whether a fill worked, "filled" isn't verified, seven code paths write values, site rules are mixed through the engine, remembered answers leak bad values, the job is lost on redirects, and tests can't fail the way real sites do. The plan fixes those in order — **delivery and measurement first**, then **one verified fill pipeline**, then **site adapters (Workday first)**, then **safe memory and job identity** — with a hard freeze on new extension features and a real application by the owner between every batch.


## Rework 2026-12-09 — what Job Catcher is for (owner's words, this supersedes the phase order below)

> "You open any application, press one button, it fills the whole thing the way you would have. Any question they throw at me. It only stops on what it has never seen; I answer once on a quick card and it never asks again."

Facts from the code map (main, 0.64.0) that explain the owner's veteran example:
- Learning **skips legal and health questions** entirely and only learns boxes the user edited **on pages where Job Catcher already filled something** (`session.typedAnswers`, `watchForAdvance`).
- Options are **not stored**, so an answer can't be mapped to differently-worded options later.
- Reuse needs ≥0.85 word overlap or one of 3 hand-written meanings.
- The AI path exists but is switched off twice (`AI_IN_AUTOFILL=false`, `ai_writing_on=False`), and `/v1/boost/answer` ignores past answers.
- `markAnswersUsed` is never sent.

### Build order (tonight)

**PR A — Learn every answer, reuse it anywhere (no AI)**
1. Capture at Next/Submit/leave: every answered question on an application page — typed by the user *or* filled by Job Catcher and left unchanged — with its **options** and widget kind. Not gated on "Job Catcher filled here". Still never: passwords, codes, card/SSN-like numbers, files, secret answers (055 rules).
2. The user's **own** choices on veteran / disability / gender / race / eligibility / sponsorship questions are now kept (source `you`); answers Claude or AI produced are never auto-reused for those.
3. Store: `custom_answers` gains `options` (JSON), `widget`, `host`, `seen_count`. One row per question meaning/key as today.
4. Reuse: map the kept answer to the page's options by meaning (exact text → yes/no polarity → known kind meaning → "prefer not to say" family). No match ⇒ Needs you with reason `no_option_match`.
5. Wire `markAnswersUsed`.
6. App: "My answers" shows every kept answer with its question and options, editable/deletable (extend the existing saved-answers UI; phone too).

**PR B — Quick cards + AI suggestions grounded in your answers**
1. `POST /v1/answers/suggest`: questions the rules couldn't fill (text + options) → for each, the best answer **only from the user's kept answers + profile**, with the id of the past answer it came from. Server validates: source exists; option answers are exactly one of the page's options; never pay/SSN/codes; no source ⇒ no suggestion. Built on Smart boost (per-user opt-in, caps, cache, PII strip, silent fallback).
2. Panel: **quick cards** at the top of Apply — one card per open question: the question, the options as tap buttons (or a short text box), the suggested answer pre-highlighted with "from your answer to '…'". One tap = fill + verify + remember. "Use all suggestions" for the confident ones. Works with no AI (cards then show the rule-based closest answer or just the options).
3. Accepted/corrected cards are saved as the user's own answers, so the rules fill them next time without AI.

**PR C — Truth**
1. Verify: exact compare after settle for every widget (no substring pass, no "maxLength ⇒ ok"), site invalid signals; unverified ⇒ Check these.
2. Fill records (no values) + install version history + `fill_history` for Claude.
3. Panel: "You're on X — newest is Y" always visible when behind; Fill refuses below `min_fill_version`.

**Release** Job Catcher 0.65.0.

**Not tonight (kept in this plan, next batches):** site adapters / one write pipeline refactor (Phases B2/C below), tab job link (Phase D3), HAR replay bank. They restructure the engine and need the owner's real applications between steps.

## Technical Context

**Language/Version**: JavaScript (MV3 extension, esbuild), React panel; Python 3.11 FastAPI backend; React/Vite app
**Primary Dependencies**: existing — no new runtime libraries. Playwright `routeFromHAR` for replay tests.
**Storage**: Supabase Postgres (new: fill_records, box_outcomes, extension_install_versions; bug_reports columns); chrome.storage.session/local in the extension
**Testing**: Vitest + Playwright (extension), pytest (backend), new full-flow HAR replay bank (private recordings, outside the repo)
**Target Platform**: Chrome (Windows + Mac), delivered via Chrome Web Store (unlisted)
**Project Type**: web app + browser extension
**Performance Goals**: a step filled and verified in ≤ 5 s after settle on Workday; panel updates live
**Constraints**: press-only, never submit, panel-only UI, no AI required, no evasion, no values/PII in fill records, $0 hosting
**Scale/Scope**: 2 accounts; 6 named systems + generic

## Constitution Check

| Principle | Status |
|---|---|
| I Portfolio quality | ✅ Adapter registry + one pipeline is cleaner, documentable architecture |
| II User-centric | ✅ Driven by the owner's real applications and measured outcomes |
| III AI | ✅ Not involved; works with no AI |
| IV Security/privacy | ✅ Fill records forbid values/labels (schema `extra=forbid`, enum-only strings); RLS per user |
| V Test-driven | ✅ Strengthened: replay bank with real site scripts gates releases; live confirmation required for "fixed" |
| VI Clean architecture | ✅ Removes 345 site references from the generic engine |
| VII Simplicity | ⚠️ Adds an adapter layer and telemetry — justified below |

**Complexity tracking**

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| Site adapters | Site rules are 40% of churn; each fix breaks another site | In-place patches = the 45% repeat rate |
| Fill records | Only way to know the real fill rate | Bug reports under-report and lag by versions |
| Replay bank | Static pages pass while live sites fail | Hand-made lab pages already proven misleading |

Gate: **PASS** (re-checked after design: no change).

## Phases (each = one small PR set, ≤5 root fixes, then the owner does one real application)

### Phase A — Delivery + truth (no fill behaviour changes)
1. ~~Chrome Web Store~~ — dropped (owner decision 2026-12-08). Panel always shows "You're on X — newest is Y — Update" when behind.
2. `min_fill_version` + panel "Update Job Catcher" block.
3. Install version history.
4. Fill records + box outcomes (extension sends; backend stores; app "Fill history"; MCP `fill_history`). Includes `changed_by_user` detection and `answer_used`.
5. Bug inbox: `symptom_key`, auto "came back", "confirmed live".
**Exit**: owner on the newest version; first real application visible in Fill history.

### Phase A2 — Your answers, mapped right (owner's top example: veteran status)
1. "My answers" page in the app: every question the owner answered, by meaning, editable.
2. Option mapping by meaning for the common categories (veteran, disability, gender, race/ethnicity, work authorization, sponsorship, relocation, how-heard, years of experience, degree): each option on the page is read for its meaning and matched to the owner's answer's meaning — not by word overlap.
3. When mapping fails, the box goes to "Needs you" with the reason and the options seen (and the fill record logs `no_option_match`), so every miss is visible and fixable once for all sites.
4. Replay check: the veteran/EEO questions across all recordings map to the owner's answer, 0 wrong.
**Exit**: owner answers veteran status once; it fills correctly on the next applications that ask it.

### Phase B — One verified pipeline
1. Verify phase (settle → exact read-back → site invalid signals).
2. Route all 7 write paths through `plan → write → verify`.
3. Panel lists/status driven only by verify (Filled / Check these / Needs you; no early "Done").
4. Full-flow HAR replay harness + first recordings (owner/tester record 2 Workday, 1 Greenhouse, 1 iCIMS, 1 ADP whole applications, privately).
**Exit**: replay bank 0 wrong; owner's next real application — panel matches reality.

### Phase C — Site adapters
1. Registry + generic adapter; move Workday code into `sites/workday.js` (steps, skills via its own flow, files, isSubmitted).
2. Greenhouse, Lever, iCIMS adapters.
3. ADP, Dayforce adapters.
4. Replace fixed sleeps with adapter `settle()`.
5. Grep gate: no site names in `src/autofill/`.
**Exit**: replay bank green per system; owner's Workday application ≥85% verified, 0 wrong.

### Phase D — Safe memory + job identity
1. Deny-list for *guessed / one-job* values only (pay, phone extension, essays, dates, signatures, values the extension inferred). The owner's own answers — including veteran/EEO/sponsorship — are always reused.
2. Profile lint in Me → Profile (address casing, unit line, phone shape, preferred vs legal name).
3. Tab job link across redirects/new tabs; ask-once when unsure; Applied via `isSubmitted`.
4. Retire duplicate "Not saved yet?" logic in favour of the tab link.
**Exit**: inbox repeaters (extension 1234, salary, how-heard, lowercase address, wrong résumé, not Applied) can't reproduce on replay; owner confirms live.

### Phase E — AI helper (agent-style), only after the no-AI filler hits SC-001/SC-002/SC-007
1. After the rules finish a step, the AI (whatever the owner has connected — bring your own, optional) gets: each box the rules left empty (question + options), plus the owner's past answers and profile.
2. It picks an answer **only when a past answer or profile fact supports it**, and returns which one. No support → "Needs you". Never pay/legal guesses, never new facts.
3. Its picks go through the same write → verify pipeline; panel shows "AI — from your answer to '<old question>'" under Check these; fill records log `source: ai`.
4. When the owner accepts or corrects an AI pick, it becomes a normal saved answer, so next time the rules fill it without AI.
5. Never submits; whole app works with no AI.

### Phase F — Thaw
Only after the above hold: decide with the owner which frozen features (bots, Apply for me, Ask bar…) come back, each re-using the pipeline.

## Freeze (until Phase D exit)
No new Job Catcher features; no new site systems; bots / Apply for me / résumé builder / Ask bar / Smart boost kept running but not extended. Bug fixes in frozen areas only if they block saving or filling.

## Working rules for this plan
- Each batch: see it fail on a recording first → fix → replay green → release → owner's real application → only then "confirmed".
- One review + one re-check per PR; no overnight multi-PR merges.
- Build from `main` (local checkout is the stale `051-calm-redesign` at 0.57.0).

## Project Structure

```text
specs/060-job-catcher-root-fix/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
└── contracts/ (api.md, site-adapter.md)

extension/src/
├── sites/            # NEW: registry.js, generic.js, workday.js, greenhouse.js, lever.js, icims.js, adp.js, dayforce.js
├── fill/             # NEW: pipeline.js (plan/write/settle/verify/report), verify.js, record.js
├── autofill/         # scan/classify/resolve kept; site branches moved out; widgets become generic writers
├── background/       # tabJobLink.js (new), fillPresence.js (min version), split of background.entry.js by message group
└── panel/            # lists from verify outcomes; Update block
extension/test/replay/   # harness only; recordings live outside the repo

backend/app/
├── models/fill_record.py, extension_install_version.py
├── api/v1/extension.py (fill-records, status), bug_reports.py (confirm-live, came-back)
└── mcp/ fill_history tool
frontend/src/routes/… Fill history view (under Job Catcher settings), Profile lint
```

**Structure decision**: keep the existing web app + extension layout; add `sites/` and `fill/` in the extension, and new backend models.
