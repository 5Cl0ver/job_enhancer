# Feature Specification: Job Catcher — fix the roots, not the sites

**Feature Branch**: `060-job-catcher-root-fix` (create from `main` when building starts)
**Created**: 2026-12-08
**Status**: Draft — plan only, nothing built
**Input**: "the job catcher is trash as much as we test and keep building — research it, think about all our fails and what I want"

## Why this exists (the evidence, short)

Full evidence is in [research.md](research.md). In short:

- ~175 Job Catcher bug reports; **~45% are a symptom that was already marked fixed**. Reports per version went *up* (0.51: 22 → 0.59: 29).
- **0 of 129 "fixed" reports were ever confirmed on a live application.** "Fixed" meant "a test passed".
- The owner's own Chrome ran **≤0.58.1 until 2026-12-09**; 0.59–0.64 were only ever tried by the tester. Fixes never reached the person reporting.
- An ordinary Fill press **sends nothing back**. Nobody — not the app, not Claude — knows the real fill rate.
- The engine **never really checks that a value stuck** (loose compare, no re-check after the page settles), so the panel says "Done" / "Filled" when it isn't.
- Values enter boxes through **7 different code paths**, with ~345 site-specific branches spread through the generic code. Every fix is one site × one field; there are thousands of combinations.
- Tests run on hand-made or script-less pages, one page at a time. **No test runs a whole real application.**
- Meanwhile bots, Apply for me, résumé builder and Ask bar shipped on top of an unproven base.

## What the owner wants (in priority order)

1. **One press fills the whole application** I'm on — every step — with what it knows.
2. **Never wrong.** Leaving a box empty is OK; putting the wrong thing in is not. Never guess pay, eligibility, sponsorship, EEO, legal name, signatures.
3. **Teach once, works on every site.**
4. **The panel tells the truth**: what was filled, what to check, what needs me. Stupid simple.
5. **The right files** for this job, only in a box that clearly takes them.
6. **I always have the newest version** without reinstalling.
7. **Saving a job just works** and the job is recognized on its apply pages.
8. Fast. Phone parity for anything in the app.

Hard rules kept: fill only on press; never submit; panel-only UI; no AI required; no bot-detection evasion; no values or personal data leave the browser except to the user's own account.

## User Scenarios & Testing

### User Story 1 — I know I'm on the newest Job Catcher (P1)

**Owner decision 2026-12-08: no Chrome Web Store work.** Job Catcher stays installed the way it is today. The fix is only that an out-of-date copy can't go unnoticed: the panel says plainly "You're on 0.58 — newest is 0.64 — Update", and Fill refuses on a copy older than the minimum.

**Acceptance**:
1. Given an install older than the newest release, Then the panel shows the version gap and how to update, every time it opens.
2. Given an install older than the minimum supported version, When the user presses Fill, Then nothing is filled and the panel shows "Update Job Catcher".

### User Story 1b — It uses my past answers, mapped right (P1)

If I've answered a question before (veteran status, disability, gender, race, work authorization, sponsorship, relocation, how-heard, years of experience…), every later application with the same question gets **my** answer — even when the options are worded differently ("I am not a protected veteran" / "No" / "I don't wish to answer" → picks the one that means what I said). If it can't map, it says exactly why ("no option meant 'not a veteran'") instead of silently skipping.

**Why**: the owner's own example — veteran status answered on one application, then on another application "auto doesn't map to it even though it's really clear".

**Acceptance**:
1. Given I answered veteran status once, When another application asks it with different option wording, Then my meaning is selected and verified.
2. Given no option matches my meaning, Then the box is under "Needs you" with the reason and the options it saw.
3. My answers are visible and editable in one place in the app ("My answers").

### User Story 2 — Every fill is measured (P1)

Every Fill press records, per box, what happened — filled and verified / filled but didn't stick / left for you (with reason) / you changed it afterwards — **never the values**. The owner (and Claude) can see the true rate per site and per version.

**Independent test**: do one application; the app's "Fill history" shows that application with counts that match what was on screen.

**Acceptance**:
1. Given a fill on any site, Then one fill record exists with a per-box outcome list, site system, step number, and version.
2. Given the user edits a box Job Catcher filled, before moving on, Then that box is counted as "changed by you".
3. Given any fill record, Then it contains no typed values, no names, no addresses.

### User Story 3 — Filled means filled (P1)

After a fill, Job Catcher waits for the page to settle and re-reads every box. Only boxes that hold exactly the intended value and that the site did not flag as invalid count as filled. Everything else moves to "Check these" with the reason.

**Independent test**: on a recorded page whose script rewrites one value after typing, the panel shows that box under "Check these", not "Filled".

**Acceptance**:
1. Given the site re-formats or clears a value after the fill, Then the box is listed in "Check these".
2. Given the site marks a box invalid (error text or invalid state), Then it is listed in "Check these" with the site's message.
3. The panel never shows "Done" while any box Job Catcher touched is unverified.

### User Story 4 — One press fills the whole application (P1)

On a supported system (Workday first, then Greenhouse, Lever, iCIMS, ADP, Dayforce), one press fills the current step; when the user presses the site's Next, the next step fills by itself (same application only). Unknown sites use the general filler.

**Independent test**: a full recorded Workday application, replayed with the site's own scripts running, fills every step it has answers for, with 0 wrong.

**Acceptance**:
1. Given the user pressed Fill on step 1, When they press the site's Next, Then step 2 fills without another press, and the panel shows the step.
2. Given a different application or job opens in the tab, Then nothing fills until the user presses Fill again.

### User Story 5 — Remembered answers are safe (P2)

Answers it learned are only reused when the question means the same thing. **The owner's own stated answers (including veteran/EEO/sponsorship/how-heard) are always reused — that's the point.** What is never reused is a *guess* or a one-job value: pay, phone extension, job-specific essays, dates, signatures, and anything the extension inferred rather than the owner chose. Profile values that look broken (all-lowercase address, unit in wrong line) are flagged in Me → Profile before they are typed anywhere.

**Acceptance**: the known-bad reuses from the inbox (extension "1234", salary 95000, "Indeed" for how-heard, lowercase address) cannot happen on the recorded pages.

### User Story 6 — It knows which job I'm applying to (P2)

When the user opens an application from a saved job (or saves the posting and then clicks Apply), Job Catcher keeps knowing it's that job through sign-in pages, redirects and new tabs. If it isn't sure, it asks once ("Is this the <title> at <company>?") — it never silently picks another job's files.

**Acceptance**: on the recorded redirect chains, the right job is shown on every step; "Not in My Jobs" never appears for a saved job; after Submit the job moves to Applied.

### User Story 7 — "Fixed" means seen working live (P2)

A bug report can be "Fixed — needs a live check" or "Confirmed working". Only a fill record from a real application on the fixed version (or the owner's press) confirms it. If the same symptom is reported again, the old report is marked "came back" automatically.

### User Story 8 — An AI helper for what rules can't fill (P3, after the rules work)

Once the no-AI filler meets SC-001..SC-002, an optional AI layer works like an agent on the current step: for boxes the rules left empty, it reads the question and the options and **fills from my past answers and profile only** (never invents experience, pay, or legal answers). Every AI-filled box is marked "AI — from your answer to '<old question>'" in the panel so I can check it; it never submits. With no AI connected, everything else still works.

**Acceptance**:
1. Given a new wording of a question I answered before, Then the AI fills it and shows which past answer it used.
2. Given a question with no related past answer, Then it goes to "Needs you" — the AI does not make one up.
3. AI-filled boxes go through the same verify step and count separately in fill records (`source: ai`).

### Edge Cases

- Owner offline / server asleep: fill still works; outcomes are queued and sent later.
- Site with iframes or shadow DOM: verify reads the same frame it wrote.
- Two tabs of the same application: only the tab the user pressed Fill in fills.
- Site that throttles typing or rejects synthetic events (Workday Skills): adapter uses the site's own add flow; if verify fails, it goes to "Check these" — never "Done".

## Requirements

### Functional

- **FR-001** Job Catcher MUST report its version on every check-in, keep a history of versions per install, and show the gap to the newest release in the panel. (No Chrome Web Store — owner decision.)
- **FR-001b** Answers the owner gave MUST be stored by meaning and re-applied by mapping to the option that means the same thing; a failed mapping MUST give a reason.
- **FR-015** (later) An optional AI helper MAY fill boxes the rules left empty, only from the owner's past answers and profile, marked as AI with the source answer shown; never pay/legal guesses; never submit; app fully works without it.
- **FR-002** The server MUST publish a minimum supported version; older installs MUST refuse to fill and show an update action.
- **FR-003** Every fill MUST produce a fill record with per-box outcomes (filled-verified, didn't-stick, invalid, left-with-reason, changed-by-user), site system, step, page kind and version — and MUST NOT contain field values or personal data.
- **FR-004** All ways of writing a value (fill, fix, point-at-a-box, Claude's fixes, site sections, file drops) MUST go through one write-then-verify pipeline.
- **FR-005** Verification MUST happen after the page settles, use exact comparison (normalized for whitespace/case only where the widget does that itself), and read the site's invalid/error signals.
- **FR-006** The panel's lists and status MUST be derived only from verified outcomes.
- **FR-007** Site-specific behaviour MUST live in one adapter per system; the general engine MUST contain no site names.
- **FR-008** Continuing to the next step MUST be limited to the same application the user pressed Fill on.
- **FR-009** Risky categories (pay, phone extension, referral source, legal/EEO/sponsorship/eligibility, signatures) MUST never be filled from learned answers.
- **FR-010** Me → Profile MUST warn about values that would be typed badly (casing, unit placement, missing pieces).
- **FR-011** The saved job MUST be tracked through the tab's navigation chain; when uncertain the panel MUST ask, never assume.
- **FR-012** Bug reports MUST support "confirmed live" and auto "came back".
- **FR-013** A replay test bank of full, multi-step real applications with the site's own scripts running MUST gate every Job Catcher release (0 wrong, fill rate never drops).
- **FR-014** Frozen while this runs: no new Job Catcher features (bots, Apply for me, résumé builder, Ask bar, Smart boost extras, new site systems) until SC-001..SC-003 are met.

### Key Entities

Fill record, box outcome, install (with version history), site adapter, replay recording, bug report (+ live confirmation). Details in [data-model.md](data-model.md).

## Success Criteria

- **SC-001** On the owner's next 10 real applications (on the current version): **0 wrong values** typed.
- **SC-002** On those applications, **≥ 85% of boxes Job Catcher has an answer for are filled and verified**, measured by the fill records — not by tests.
- **SC-003** The owner is never testing an out-of-date copy without the panel saying so; Fill refuses below the minimum version.
- **SC-007** A question the owner already answered (e.g. veteran status) is filled with their answer on ≥ 95% of later applications that ask it, 0 wrong.
- **SC-004** Reports that repeat an already-fixed symptom drop from ~45% to **under 10%** over the next 30 days.
- **SC-005** The panel never showed "Done"/"Filled" for a box that turned out empty or wrong (checked against fill records + the owner's corrections).
- **SC-006** Every release passes the full-flow replay bank with 0 wrong.

## Assumptions

- No Chrome Web Store (owner decision 2026-12-08); installs stay as today.
- Accounts are owner + tester only; scale is tiny.
- The existing meaning library, question bank and learning-by-meaning (057/J3) are kept; they become inputs to the new pipeline, not replaced.
- Building starts from `main` (0.64.0), not the stale local `051-calm-redesign` checkout.
