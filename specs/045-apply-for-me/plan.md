# Implementation Plan: Apply for me (045)

**Spec**: [spec.md](spec.md) · **Roadmap**: [../ROADMAP-assistant.md](../ROADMAP-assistant.md)

## Approach

Reuse Apply with Claude's run machinery and replace "Claude decides the next step" with a small **code driver**:

- `ApplyRun.driver` (`claude` | `app`). An `app` run skips Claude-only statuses (questions, writing) and starts in `filling` after the files OK.
- **Driver** (`backend/app/services/apply_driver.py`, pure decisions + thin I/O): on each step report from Job Catcher → run `apply_sheet.check_step` → if required Needs-you items are open → `needs_you`; else → `review` for that step (page mode) or next step (keep mode); before the site's final Submit (detected by `applyPage.finalSubmitButton`) → `final_check`.
- **Job Catcher** (`extension/src/background/applyRun.js`): for an `app` run it fills on step change itself (044 keep-filling bound to the run's application), posts sheet + photo per step (existing photo pipeline), applies fixes (existing), honors the Submit guard (existing), reports confirmation (existing).
- **Final check** (`apply_driver.final_check`): files attached (upload boxes report file names), required boxes filled, names rule, sensitive answers as set, no open "check these".
- **Apply log**: `ApplyRun.pages` + photos + review already hold it; a job view renders it (app + phone), and `mark_applied` stores confirmation text and the run id on the saved job.
- **UI**: "Apply for me" button (job page, list card menu, phone sticky bar, panel My jobs, bot result card); a run screen reused from Apply with Claude's Remote view minus chat (prepare → filling → needs you → review → final check → sent).

## Technical Context

Python 3.11/FastAPI; React/TS; MV3 extension. No new dependencies. Migration: `apply_runs.driver` (default `claude`), `saved_jobs.applied_receipt` json. Tests: pytest for the driver state machine (every transition, guard never released without OK), extension e2e on lab multi-step forms (Workday lab, Dayforce lab, a confirmation page), frontend vitest.

## Delivery

| PR | Content |
|---|---|
| A | Driver + `driver=app` runs + API start/continue/OK + migration + tests (no UI) |
| B | Job Catcher: app-run filling per step, step reports, fixes, final-check signals; e2e on labs |
| C | App + phone + panel: Apply for me button, prepare-files OK, run screen (needs you, page review, final check), apply log on the job |

## Constitution Check

Simplicity (reuses ApplyRun, sheet, guard, photos); Security (no passwords, user presses Submit); Test-driven (state machine fully unit-tested). PASS.
