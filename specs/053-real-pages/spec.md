# Feature Specification: Real pages only (053)

**Feature Branch**: `053-a-real-pages`
**Created**: 2026-12-04
**Status**: Built (PR A of 053)
**Input**: Owner after 0.58.0: fixes that passed our made-up test pages still failed on real sites (salary, work eligibility). "Every Job Catcher fix must be proven on real pages."

## Goal

Every Job Catcher fix is tested against **real application page markup**, not pages we invented. Two sources of real pages:

1. **Public pages** we save ourselves from public job sites (Greenhouse, Lever, Ashby, JazzHR, …), with the company and job text replaced by invented words. They live in the repo (`extension/test/real/<ats>-<letter>-<n>.html`).
2. **Private recordings** the owner and their tester save while applying, with Job Catcher's new **Save this page for testing**. They never enter the repo.

A replay test fills both with the invented test applicant and prints what Job Catcher did on every box.

## The owner's "working" checklist

Job Catcher works when, on a real site, all of this holds:

1. Save a job from a job board.
2. Open the company's real application page.
3. Job Catcher knows it's that saved job.
4. It uploads **that job's own** résumé and cover letter.
5. It fills every box it should, correctly.
6. It leaves the rest for the user, each with a short reason (never a guess on money, work eligibility, EEO or signatures).
7. The panel always matches the page.
8. The user presses Submit themselves.
9. The job moves to Applied.

Each fix in 053 says which step it proves and on which real page.

## User Scenarios & Testing

### Story 1 — Save this page for testing (P1)

On an application page, in the side panel's trouble section (next to "Copy page report"), the user presses **Save this page for testing**. Job Catcher reads every frame it can reach: the rendered page with what's typed or picked written into it, open shadow roots, open dropdown lists that are showing, which parts the page hides, and what it read and did on each box (label, kind, filled or left and why — the same as the page report). It never keeps scripts, passwords, files, images or links that load anything.

Before anything is shown or sent, every value Job Catcher knows from the user's profile, saved answers and résumé (names, email, phone, address, city, ZIP, links, salary, employers, schools, dates, long answers, résumé lines) is replaced by a placeholder such as `[FIRST_NAME]`, and so is any other email address or phone number on the page. The panel shows a short preview: "12 personal details replaced", what kinds, how many boxes, how big. **Send** sends it; **Cancel** drops it. Nothing leaves before Send.

**Acceptance**: a filled real page saved and sent contains none of the test applicant's details (e2e `real-pages.spec.js`); the saved page, replayed, shows the same boxes.

### Story 2 — A private store only the owner reads (P1)

`POST /v1/recordings` takes one recording from anyone signed in (the app or Job Catcher's pass): gzip only, at most 3 MB packed and 25 MB unpacked (checked while unpacking), 10 an hour per person, 50 kept per person. Only its site and path are kept from the address. `GET /v1/admin/recordings`, `GET /v1/admin/recordings/{id}/file` and `DELETE /v1/admin/recordings/{id}` are the owner's only (403 for anyone else, never cached). A person's recordings go with their account.

Stored in the database (`page_recordings`, gzip bytes) like the inbox's screenshots: one table, no new service.

### Story 3 — The owner downloads and replays (P1)

Admin → **Saved test pages** lists each recording (site and path in full, date, Job Catcher version, boxes, parts, details replaced, size) with Download and Delete (asks once more). The owner (or the lead) downloads into `extension/test/real-private/` (git-ignored) and runs:

```
cd extension && npx playwright test e2e/real-pages.spec.js
```

Each page is served at its **real address** inside the test browser (so per-site code runs as it does live) and nothing reaches the real site. With no private recordings (CI), that test is skipped.

### Story 4 — A baseline on public real pages (P1)

The same test fills every public page and compares the box-by-box result with `extension/test/real/baseline.json`. A change shows up as a failing diff; when the change is intended, run with `REAL_BASELINE=update` and commit the new baseline so the PR shows exactly which boxes changed.

## Rules

- Public pages: public application pages only, saved with a normal headless browser, no evasion. A site that answers with a bot check is skipped (SmartRecruiters did, 2026-12-04). Companies are ones not in any bug report; company names, ids and job text are invented; scripts, stylesheet links and images dropped. The comment at the top of each file says the ATS, the address (with the invented company), the date and "structure real, text replaced".
- Private recordings never enter the repo; the replay prints only the page's own questions and Job Catcher's decisions.
- No AI anywhere in this.
