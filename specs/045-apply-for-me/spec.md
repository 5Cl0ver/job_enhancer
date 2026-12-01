# Feature Specification: Apply for me (045)

**Feature Branch**: `045-apply-for-me`
**Created**: 2026-11-30
**Status**: Draft
**Input**: Owner: "apply to this job for me" should just work — it knows what I need, uses my custom résumé, fills everything, and I only check and press Submit. No AI required. Builds on the Apply Helper flow map (steps 5–10) and 044.

## Today

"Apply with Claude" runs exist (ApplyRun: pages, photos, review, fixes, Submit guard, confirmation detection) but a run waits for Claude to start it; nothing drives it without AI. Without Claude, Job Catcher fills on a press and auto-marks Applied, but there is no page-by-page review, no final check, and no apply log on the job.

## User Scenarios & Testing

### User Story 1 — One tap to apply (Priority: P1)

On any saved job (app, phone, or the Job Catcher panel) I tap **Apply for me**. The app gets the job's files ready (its own résumé and letter; else my résumé type's résumé; else a built one from 047 when available), shows them for a quick OK, opens the application, and Job Catcher fills every step by itself (one press covers the whole application, 044).

**Acceptance**:
1. **Given** a job with its own résumé and letter, **When** I tap Apply for me, **Then** I see both files with "Use these" and the application opens after my OK.
2. **Given** a job with no letter, **Then** I can pick "No letter", "Write my own" or (047) "Build one", and the run doesn't start until I choose.
3. **Given** the application has several steps, **Then** each step fills without another press, and the résumé and letter go only into their own upload boxes.

### User Story 2 — Needs you, as taps (Priority: P1)

Anything Job Catcher doesn't know shows as a card with the site's real choices as buttons (044 B), answered once and saved for next time. The run waits on a step only while a required box is open.

### User Story 3 — Review each page (Priority: P1)

For every step: the boxes with their values and where each came from (Profile, Saved answer, Taught, You), a photo of the page, and "Looks good" / "Fix this". Fixes go back to Job Catcher; my own edits are never overwritten.

### User Story 4 — Final check, then I press Submit (Priority: P1)

Before the site's last Submit: a checklist — files attached, every required box filled, names right, sensitive answers as I set them, nothing flagged "check this" left open. The Submit stays locked until I say OK (existing guard); then I press the site's Submit myself.

### User Story 5 — Applied, with a receipt (Priority: P1)

When the site's confirmation page appears, the job moves to Applied with the time, the confirmation text and the apply log (pages, photos, answers). "Did you apply?" only appears when the app can't tell.

### User Story 6 — Works from the bot results (Priority: P2)

On a bot result card, "Apply for me" saves the job and starts the same flow.

### Edge Cases

- Site needs an account: the run pauses with "Sign in or create an account, then press Continue" (never stores site passwords).
- A step the reader can't see (embedded frame, new tab): Job Catcher follows the application's tab (existing new_tab handling); otherwise "Needs you".
- The user closes the tab mid-run: the run pauses; reopening the job resumes it.
- Easy Apply / one-page forms: same flow, one review page.
- Another run already open: the app shows it and offers to finish or stop it (one open run per user, existing rule).

## Requirements

- **FR-001**: A run MUST be startable by the user with no AI (driver `app`), from the app, phone and panel.
- **FR-002**: Preparation MUST choose files in order: the job's own → the résumé type's résumé → a built one (047) → the master résumé, and show them for OK before opening.
- **FR-003**: In an `app` run, Job Catcher MUST fill each step automatically (keep filling for this application only), report the step's sheet and photo, and wait on required Needs-you items.
- **FR-004**: Each step MUST show a review with values, sources, a photo, and Fix; fixes are applied by Job Catcher; user edits are never overwritten.
- **FR-005**: A final check MUST run before the site's last Submit, and the Submit guard MUST stay locked until the user's OK.
- **FR-006**: On the confirmation page, the job MUST be marked Applied with time, confirmation text and the apply log; "Did you apply?" only when uncertain.
- **FR-007**: The apply log MUST be visible on the job (app + phone): steps, photos, answers with sources, files used.
- **FR-008**: Claude-driven runs keep working unchanged; an AI MAY drive the same run later (048).
- **FR-009**: Nothing is submitted without the user's own press; no site passwords stored; photos purged after 30 days (existing).

## Success Criteria

- **SC-001**: From tapping Apply for me to the site's final Submit on a 4-step Workday application, the user only answers Needs-you items and presses OK/Submit.
- **SC-002**: In lab runs, 0 submissions happen without the user's OK; 100% of confirmation pages mark Applied with a receipt.
- **SC-003**: The Tester Bot's apply retest on Greenhouse, Lever, Ashby, Workday, iCIMS, Dayforce and Taleo completes each to the final check with no wrong box.
