# Research: Job Catcher — why it keeps failing

Sources (private, not in the repo): four research passes on 2026-12-08 —
bug inbox (all ~175 Job Catcher reports read), architecture audit of `origin/main` (0.64.0),
live database (read-only), and the owner's own words across memory, specs and sessions.
Working notes: scratchpad `research060/{bugs,architecture,usage,owner}.md`.

## 1. What actually happens (facts)

| Fact | Number |
|---|---|
| Job Catcher bug reports | ~175 |
| …that repeat a symptom already marked fixed | ~80 (≈45%) |
| "Fixed" reports ever confirmed on a live application | **0 of 129** |
| Reports per version | 0.51: 22 · 0.59: 29 · 0.60: 21 (going up) |
| Share of reports from Workday | ~40% (≈71) |
| Releases / PRs in the last 15 days | ~33 / ~140 |
| Owner's newest installed version before 2026-12-09 | 0.58.1 |
| Tester's newest installed version | 0.60.0 |
| Normal Fill presses that report anything to the server | 0 (only outright failures) |
| Learned answers with a recorded "used" count | 0 (the extension never sends it) |
| Recordings of real pages | 32, all tester, single-page snapshots, 29 without scripts |
| Tests that run a whole multi-step real application | 0 |

Failure classes (reports / repeats): field left empty 48/~20 · wrong value 32/~17 · saved job details wrong 27/~10 · panel stale or untrue 17/~5 · file upload wrong 14/~7 · wrong job/résumé/"Not in My Jobs" 13/~10 · not moved to Applied 9/~6 · save failed 6/3 · version/update 6/5 · stops mid-steps 5/2 · slow 3/0.

Worst repeaters: Workday Skills (10 reports, 6 versions, "fixed" 4×), wrong job/résumé (13, 6 versions), how-heard (8), not-moved-to-Applied (fixed one site at a time over 4 versions), lowercase address (6), preferred/legal name (5), phone extension (5), stale panel after a step (5), salary 95000 typed (3).

Best moment on record: 0.33–0.34 on 2026-11-24, owner applying for real — "its working so well!!!". The engine was smaller and the owner was testing the version that was actually built.

## 2. Root causes and decisions

### R1 — Fixes never reach the person testing
- **Evidence**: zip installs don't update; a broken zip layout pinned the owner on 0.48 then 0.58.1; update banner reported broken 6×; 16 owner reports on 12-07 were about 0.58.1 while 0.62 was out.
- **Decision**: Chrome Web Store (unlisted) auto-update + server-published **minimum version**: older installs refuse to fill. Install check-ins keep a version **history**.
- **Rationale**: the store is the only path Chrome updates by itself; blocking old installs makes "which version?" impossible to get wrong.
- **Alternatives**: self-hosted update URL (Chrome only allows that for policy-installed extensions on Windows/Mac — not usable); keep zips + nag (already failed).

### R2 — Nobody can see whether a fill worked
- **Evidence**: no telemetry for normal fills; "fixed" judged by tests; panel shows "Done" early.
- **Decision**: a **fill record** per press with per-box outcome codes (no values), uploaded to the user's own account, shown in-app as "Fill history" and readable by Claude through the MCP. Bug-report "fixed" needs a confirming fill record.
- **Alternatives**: rely on bug reports (proven to under-report and lag); screen recordings (privacy, heavy).

### R3 — "Filled" is not verified
- **Evidence**: `widgets.js` `same()` accepts substring matches; max-length boxes count as filled if non-empty; only dropdowns re-checked; Fix path skips re-check; "didn't stick" only detects empties.
- **Decision**: one **verify phase** after the page settles: exact compare (normalized only the way the widget itself normalizes), plus `aria-invalid` / site error text / required markers. Unverified → "Check these".

### R4 — Seven write paths, each with its own guards
- **Evidence**: `fillOne`, `fix`, Workday sections ×2, point-at-a-box, `putFixes`, ADP key typing, Workday file drop.
- **Decision**: one pipeline: **scan → resolve → plan → write → settle → verify → report**. Every caller submits a plan; nothing writes the DOM outside the writer.

### R5 — Site rules smeared across the generic engine
- **Evidence**: ~345 site references in widgets/scan/session/track/panel; ~57 hard-coded waits; churn hotspots `background.entry.js` (66 commits), `autofill.entry.js` (47), `session.js` (33).
- **Decision**: **site adapters** (`detect, stepIdentity, fields, writers, verify, isNextStep, isSubmitted`), Workday first (40% of reports), then Greenhouse, Lever, iCIMS, ADP, Dayforce. Generic engine has no site names. Waits become "wait until condition" with a cap.
- **Alternatives**: keep patching in place (that is the 45% repeat rate).

### R6 — Remembered answers bring bugs back
- **Evidence**: "1234" in extension, "Indeed" for how-heard, 95000 salary, stale drafts.
- **Decision**: deny-list of categories never reused from memory (pay, phone ext, referral source, legal/EEO/sponsorship/eligibility, signature, dates, job-specific essays) → profile or "Needs you". Profile lint in Me → Profile. Send "answer used" so reuse is measurable.

### R7 — Job identity breaks on redirects
- **Evidence**: wrong résumé / "Not in My Jobs" / not moved to Applied — 28 reports combined.
- **Decision**: track the **tab's navigation chain** from the moment a saved job's Apply is opened (or a posting is saved), across redirects, sign-in and new tabs opened from it; when nothing links the page to a job, ask once. Applied detection lives in adapters (`isSubmitted`).

### R8 — Tests can't fail the way users do
- **Evidence**: 175/175 bank score while live Workday failed; Skills fix passed tests but Workday ignores synthetic keys; test bank counts resolve() decisions when a dropdown can't open.
- **Decision**: **full-flow replay bank**: record whole real applications with Playwright HAR (network + page scripts) and replay offline with `routeFromHAR`, so the site's own JavaScript runs. Release gate: 0 wrong, fill rate never drops. Plus the owner's real applications (fill records) as the acceptance test. Keep the meaning bank as a unit-level guide.
- **Alternatives**: hand-built lab pages (current — misleading); live nightly runs against real employers (blocked by sign-in walls, bot rules, and would submit-risk).
- **Note**: HAR replay of Workday needs auth/session responses captured too; recording is done by the owner or tester with "Record this application" in their own browser — private, never in the repo.

### R9 — Too much at once
- **Evidence**: ~30 fixes a night, overnight merges, bots/Apply for me/résumé builder/Ask bar while filling was ~64%.
- **Decision**: **freeze** non-core Job Catcher features; batches of ≤5 root fixes; after each release, one real application by the owner on that version before the next batch.

## 3. Scope after this plan

Job Catcher = **Save this job** + **Fill this application (every step, press-only)** + **truthful panel** + **memory that is safe**. Everything else in the extension is frozen (kept working, not extended) until SC-001..003 pass.
