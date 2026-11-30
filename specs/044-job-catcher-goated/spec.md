# Feature Specification: Job Catcher, done right (044)

**Feature Branch**: `044-job-catcher-goated`
**Created**: 2026-11-30
**Status**: Draft
**Input**: "the goal is get job catcher goated!! gotta work on the algorithm for the job catcher website thing seeing what saves auto save etc" — after the Tester Bot's full test of Job Catcher 0.52.0 (2026-11-29): 22 job pages for saving, 19 form steps on 9 application systems, a learning test and an 8-task ease-of-use test, each with the right answers written down.

## What the test showed (the reason for this spec)

- **Saving**: about half of the saves were fully right. Where a page has no standard job data, the title is guessed from the tab title (split at " - ", so half a title becomes the company), from a hidden heading, or from page chrome; the company comes from the web address or a payroll code; location is blank on most sites.
- **Filling**: simple forms (Greenhouse, Lever, Ashby) fill fully in seconds; big multi-step systems (Workday, iCIMS, Dayforce, Taleo, Oracle) miss education, jobs, skills, dropdowns and follow-up questions.
- **Trust**: old values (a past city, an old email from the résumé or an old learned answer) were filled, or left on the page and counted as "already filled". A wrong email reaches the employer.
- **Learning**: Yes/No answers carry to other sites; dropdown answers ("how did you hear", "referred by") and hand fixes don't.
- **Starts by itself**: after one press, a new application on the same site in the same tab filled on load.
- **Hard to use**: the panel's buttons move under the cursor, the Needs-you list is cut off, "Remember" says "nothing new" after an answer, saving takes three presses.

## User Scenarios & Testing

### User Story 1 — Every save is right (Priority: P1)

I press Save on any job page and My Jobs gets the job's real title, company, location and link, with a clean description — on job boards, applicant systems and company career pages.

**Why this priority**: saving is the start of everything else; a wrong title or company breaks matching, files and email updates later.

**Independent Test**: run the saving test bank (each saved page with its right answers); every page scores all fields right.

**Acceptance Scenarios**:
1. **Given** a posting whose title has " - " in it, **When** I save it, **Then** the whole title is kept and the company is the employer, never half the title.
2. **Given** a Workday posting, **When** I save it, **Then** the company is the employer's name, never a payroll code like "2100 Company USA".
3. **Given** an iCIMS posting (the job is inside a frame), **When** I save it, **Then** the frame's job data is used, not the tab title or web address.
4. **Given** a page with a hidden "browser not supported" heading, **When** I save it, **Then** the visible job title is saved.
5. **Given** any supported site, **When** I save, **Then** the location shown on the page is saved, and Remote is only on when the job says so.
6. **Given** a description, **When** saved, **Then** it has no literal "\n" and no words run together across sections.
7. **Given** I press Save, **Then** it saves in one press (details are editable after), and the panel links to the saved job.

### User Story 2 — Filling never puts wrong info on an application (Priority: P1)

My profile is the truth. Job Catcher never fills an old value, never leaves a wrong value on the page as "already filled", uses one name rule everywhere, attaches the résumé every time, and only fills when I press.

**Independent Test**: the filling test bank has zero wrong boxes on every saved step; a step with wrong pre-filled values reports them as "check this".

**Acceptance Scenarios**:
1. **Given** my profile has an email and city, **When** a site or my résumé has older ones, **Then** the profile's are used, and a different value already on the page is flagged (never counted as already right).
2. **Given** legal first name, middle name and preferred name in my profile, **When** a form asks for any of them, **Then** each goes to its own box, the same on every site.
3. **Given** I pressed Autofill on one application, **When** I open a different job's application in the same tab, **Then** nothing fills until I press.
4. **Given** a press fills a step, **Then** the résumé is attached in the same press when the step has a résumé box.

### User Story 3 — Learning that actually learns (Priority: P1)

What I answer or fix once is used next time, on every site, matched by meaning and mapped to that site's choices.

**Independent Test**: the learning test (taught on site A, asked on sites B and C) passes for Yes/No, dropdown and text answers.

**Acceptance Scenarios**:
1. **Given** I chose "LinkedIn" for "How did you hear about us?" on one site, **When** another site asks "Source" or "How did you learn of this job?" with a "LinkedIn Jobs" or "Linked In" choice, **Then** that choice is picked.
2. **Given** I fix a box Job Catcher filled wrong, **Then** my fix replaces the old answer and is used next time.
3. **Given** I press "Remember", **Then** it says exactly what it saved (or that it already had it).
4. **Given** an answer was learned from page junk ("(continued)", "No location found… Loading"), **Then** it is never saved.

### User Story 4 — The big systems fill like the simple ones (Priority: P2)

Workday, iCIMS, Dayforce, Taleo and Oracle fill education, jobs, certifications, skills, phone country codes, Yes/No dropdowns and questions that appear after an answer.

**Independent Test**: each system's saved steps score at least 90% of answerable boxes right in the filling test bank.

### User Story 5 — The profile holds every common answer (Priority: P2)

The profile has middle name, preferred name, email, phone country code, start date, how heard, 18+, and the demographic answers (with "Decline"), and school months; changing Country keeps State.

### User Story 6 — Job Catcher and My Jobs are easy (Priority: P3)

The panel's buttons never move under the cursor; the Needs-you list shows whole questions, their allowed choices and required first; anyone can report a problem; My Jobs List cards open the job and show dates; filters have labels; phone search keeps its place.

### Edge Cases

- A site shows the job in a frame from another domain (iCIMS) — the frame's job data is read when the frame is reachable; otherwise the outer page's best data, never the tab title.
- A company career page with no job data at all — title from the visible heading only when it looks like a job title; company from the page's own name, never the site's generic name ("Careers", "Jobs").
- A prefilled site value that differs from the profile only in format ("(503) 555-0142" vs "503-555-0142") — counted as right, not flagged.
- Two applications to the same employer in one tab — keep filling ends when the job changes.
- A learned answer that disagrees with the profile on a legal fact — the profile wins (as today).

## Requirements

### Functional Requirements

- **FR-001**: Saving MUST never take the title or company from the browser tab title split at a separator, from a hidden element, or from the web address.
- **FR-002**: Saving MUST read the page's standard job data wherever it is (head, body, same-origin frame) before any guess.
- **FR-003**: Saving MUST have site readers for Greenhouse, Lever, Ashby, SmartRecruiters, Workday, iCIMS, Dayforce, LinkedIn (signed out and in), Indeed, and plain career pages, covering title, company, location and description.
- **FR-004**: Workday companies MUST be the employer's display name (from the site), never a legal-entity code.
- **FR-005**: Descriptions MUST keep paragraph breaks, with no literal escape sequences and no words joined across blocks.
- **FR-006**: Save MUST be one press from the panel, with a link to the saved job afterwards; details stay editable.
- **FR-007**: Filling MUST use the profile first; résumé-read values only fill boxes the profile has no value for; learned answers never override a profile value.
- **FR-008**: A box that already holds a value different from the profile MUST be reported as "check this", not "already filled".
- **FR-009**: Legal first, middle, last and preferred names MUST each go to their own box by one shared rule.
- **FR-010**: Keep filling MUST end when the tab moves to a different job's application; a new application never fills without a press.
- **FR-011**: When a press fills a step with a résumé box, the résumé MUST be attached in that press.
- **FR-012**: Learned answers MUST be matched by meaning (normalized question kinds) and mapped to the closest of the site's choices.
- **FR-013**: A hand fix of a box Job Catcher filled MUST replace the learned answer for that question.
- **FR-014**: "Remember" MUST report exactly what it saved, or that it already had it.
- **FR-015**: Junk text (loading messages, page-break lines, page chrome) MUST never be saved as a question or answer.
- **FR-016**: The profile MUST hold middle name, preferred name, email, phone country code, start date, how heard, 18+, demographic answers and school months.
- **FR-017**: Big-system readers MUST fill repeating sections (jobs, schools, certifications), searchable dropdowns (skills, how heard, phone codes), Yes/No dropdowns and follow-up questions that appear after an answer.
- **FR-018**: A saved test bank of real pages (names replaced with invented ones) with written right answers MUST run in CI, score each site, and fail when a score drops.
- **FR-019**: Panel buttons MUST keep their place while lists change; the Needs-you list MUST show whole questions, allowed choices, and required items first.
- **FR-020**: Every signed-in user MUST be able to report a problem from the panel and the app.
- **FR-021**: The app keeps working with no AI; nothing here uses AI.

### Key Entities

- **Test page**: a saved page (job posting or form step) with its site, kind, and the right answers.
- **Answer key**: the right value for each field (saving) or each box (filling) on a test page.
- **Score**: per site and overall, right/wrong/empty counts from the last run.
- **Question kind**: the meaning of a question ("how heard", "referred by employee", "18 or older"), shared across sites.

## Success Criteria

- **SC-001**: Saving test bank: 100% of title, company and link fields right; at least 95% of locations right.
- **SC-002**: Filling test bank: zero wrong boxes on every step; at least 90% of answerable boxes filled on every system, 100% on Greenhouse, Lever and Ashby.
- **SC-003**: Learning test: an answer taught once is used on every later site that asks the same question, for Yes/No, dropdown and text questions.
- **SC-004**: No application fills without a press in any test.
- **SC-005**: The Tester Bot's retest of the same sites finds no critical or major bug from this list.
- **SC-006**: Ease-of-use retest: saving a job takes 2 presses or fewer, and no task has a button that moves under the cursor.

## Assumptions

- The Tester Bot's saved pages are used as test pages after real company names, people and job details are replaced with invented ones (the repo is public).
- The Workday saved steps (part 3) and the earlier Analog Devices/PwC reports cover Workday; more pages can be added later without changing the design.
- Sites that block robots (LinkedIn, Indeed) are covered by saved pages and the Tester Bot's monthly pass, not by a live robot.
- Ships as several PRs and Job Catcher releases in the order of the stories.
