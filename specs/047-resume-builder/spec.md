# Feature Specification: Résumé builder (047)

**Feature Branch**: `047-resume-builder`
**Created**: 2026-11-30
**Status**: Draft
**Input**: Owner: the assistant "knows how to make my custom résumés". Today tailored résumés are only made by Claude (save_resume) or pasted from "My Claude". Build it with **no AI**, from the user's own words, never inventing anything. Apply Helper flow map steps 3–4 (skill cards, résumé blocks, letter template).

## User Scenarios & Testing

### User Story 1 — My master résumé as pieces (Priority: P1)

My master résumé is split into pieces I can see and edit: summary openers, each job with its bullets, skills rows, education, certifications, projects. Titles, employers, dates, education and the work-authorization line are **locked facts**. Each bullet is tagged with the skills it shows (found automatically, editable).

**Acceptance**: uploading or editing the master résumé produces the pieces; re-importing never duplicates them; locked facts can't be changed by the builder.

### User Story 2 — A résumé for this job, in one tap (Priority: P1)

On a job, **Build my résumé** picks the best of my own bullets for the posting's skills (most relevant first, within my page budget), puts matched skills first in the skills rows, picks the summary opener that fits, drops unrelated certifications, and names the file by job title. A **match meter** shows before/after (match.py). I can toggle any bullet or cert on/off and reorder; the live preview uses the existing résumé look (spec 025). **Approve** makes it the job's résumé.

**Acceptance**: the built résumé contains only my own text; every locked fact is unchanged; the match score is ≥ the master's for the same posting; approving sets it on the job (and Apply for me uses it).

### User Story 3 — Skills I have, answered once (Priority: P2)

For a posting's skills I don't show yet, quick cards: **Have it / A little / No**. Answers are kept in my skill inventory; next time only new skills are asked. "Have it" skills can be added to the skills row (never as invented bullets).

### User Story 4 — A cover letter from my stories (Priority: P2)

A letter template with slots: hook (pick from my saved hooks), one story (from my saved stories, tagged by skills, picked by the posting), close. Live word count; checks flag stiff phrases, placeholders, and any citizenship/sponsorship line (existing `check_letter` rules). Approve sets it on the job.

### User Story 5 — AI later, optional (Priority: P3)

With an AI connected, "Suggest rewording" offers changes per bullet toward the posting; I accept each one; locked facts can't change.

### Edge Cases

- No master résumé: ask for one (upload or paste) before building.
- Posting with no skills found: keep the master order; say so.
- Bullets without tags: still usable; ranked by title/keyword overlap.
- Page budget exceeded: lowest-ranked bullets drop first, never a whole recent job.

## Requirements

- **FR-001**: The master résumé MUST be stored as pieces (openers, roles with bullets, skills rows, education, certs, projects) with locked facts.
- **FR-002**: Bullets MUST be tagged with skills automatically (match.py vocabulary) and editable.
- **FR-003**: The builder MUST only use the user's own text; it MUST NOT create new bullets, employers, titles, dates or skills claims.
- **FR-004**: Selection MUST rank by the posting's matched skills, keep recency and page budget, and show a before/after match score.
- **FR-005**: The user MUST be able to toggle, reorder and approve; the approved résumé renders with the existing look and is set as the job's résumé.
- **FR-006**: A skill inventory (have / a little / no) MUST be kept and asked only for new skills.
- **FR-007**: Letters MUST come from a template with the user's saved hooks and stories, pass `check_letter`, and show a word count.
- **FR-008**: No AI required; AI suggestions (later) are opt-in per change.

## Success Criteria

- **SC-001**: A tailored résumé for a saved job is ready to approve in under 30 seconds.
- **SC-002**: On a test set of postings, the built résumé's match score beats the master's in ≥ 80% of cases, with 0 invented facts (checked by comparing every line to the pieces).
- **SC-003**: The owner prefers the built résumé to the master for their usual jobs in a side-by-side check.
