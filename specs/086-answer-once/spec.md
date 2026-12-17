# Spec 086: answer once, Write it for me, review with sources

**Goal (owner, 2026-12-17):** "If I answer one question in one application, I
should never have to answer it again on others. Not just for simple
questions, for everything." Essay boxes get an AI draft from that job's
posting and the résumé confirmed for that job; the user taps to use it. At
the end, the user sees everything before they press Submit themselves.

Three parts, each its own PR, each behind its own server switch
(`off | pilot | on`, plus `ai: on | off` for A and B). No row means `pilot`:
on for the owner (the account whose email is `settings.admin_email`, any
case, trimmed) and the user ids listed; off for everyone else. Only an admin
can change a switch (admin settings page).

## A. Answer once (`answer_once`)

A question the user answered before, on any site and in any wording, is
filled again when it means the same thing (a card "On <site> (<date>) you
answered …. Use it here?" when not sure). The AI may see the new question and
the wording and choices of the user's own past questions, after `strip_pii`,
with company names and private wordings removed. **It never sees an answer's
value.** This narrows the 071 C / SC-005 rule and needs the owner's OK before
A merges. Sensitive topics (pay, work rights, checks, age, self-ID, health),
company- or job-relative questions across companies, and essays are never
carried by meaning.

## B. Write it for me (`essay_drafts`)

- An essay box left for the user gets **Write a draft** in the panel. Never
  on boxes about pay, work rights, background checks, age, self-ID, health,
  diversity, explanations of a gap, a conviction or an accommodation, or on
  signatures, attestations and "type your full name" boxes (the app refuses
  them again, with no AI call).
- The draft is written from **the job picked for this fill** (none: "Pick the
  job first") and **the résumé confirmed for that job** (none: the panel asks
  "Use <main résumé> for this draft?" and nothing is sent before the tap).
- What goes to the AI: the question, that job's posting, that résumé, a few
  safe profile facts and up to 2 of the user's past essays as voice samples
  (every saved job's company and title replaced). Name, email, phone,
  address and links are taken out of all of it.
- Grounding: only what the résumé, the facts or the posting back;
  `[add your example]` where nothing does. Numbers and names the draft makes
  up are flagged; an invented employer or school is asked again once, then
  "couldn't write a draft". The samples' words never count as grounding.
- The draft is cut to the box's limit and is **never put in a box by
  itself** (Keep going included). "Use it" fills it (marked `ai_draft`, or
  `ai_draft_edited` when changed) and keeps it for that job only; another
  job is never offered it.
- 30 drafts a person a day (the owner too), plus Smart boost's own caps; a
  draft is kept 7 days per user, job, résumé and question.

## C. Review with sources (`review_sources`)

Every reused answer carries where it came from (`origin`: `profile`,
`your_answer`, `ai_guess`, `ai_draft`, `ai_draft_edited`, `resume`,
`letter`, `you_typed`, `left_for_you`), defined in
`extension/panel/src/lib/sources.ts`.

- Kept in the browser only (`chrome.storage.session`), one record per
  application: keyed by the saved job picked for the fill (a Workday hop
  between hosts stays one record), else the host. A new job or host, or two
  hours idle, starts a new one.
- For every page: each box's question, what it shows now, and its source.
  What the user typed or changed is "Typed by you"; a required box left empty
  is "Left for you".
- Passwords and secrets show as "••••"; self-ID, health and criminal answers
  as "(your saved answer)", never the value.
- A page with a frame Job Catcher can't read says "partly seen" instead of
  wrong counts.
- The list shows open at the review page (Keep going's stop, or a review
  page); any other time a "Review this application" button opens it. Guesses
  come first, grouped by page. AI rows open "What the AI saw" for their step.
  Rows reusing the user's earlier answer have Right and Not the same question.
  Fix shows the box on the page on show; an earlier page says to use the
  site's Back button. The last line: "Check everything, then press Submit
  yourself."

## Built

- **B (PR "Write it for me")**: `backend/app/services/essay_draft.py`,
  `essay_switch.py`, `api/v1/essay.py`; Job Catcher's
  `src/background/essayDraft.js` and the panel's `components/EssayDraft.tsx`
  on essay rows; the admin's Essay drafts card. Real-key check:
  `backend/scripts/check_essay_draft.py`.
- **B review fix**: no draft on gaps asked in other words ("periods of
  unemployment", "time off between jobs", "out of the workforce", "career
  break"), on "by typing your name" attestations, or on "H1-B" (app and Job
  Catcher both).
- **C (086-review-sources):** the review log (`extension/src/autofill/reviewSnap.js`,
  `extension/src/background/reviewLog.js`), the shared sources
  (`extension/panel/src/lib/sources.ts`), the panel's Review
  (`extension/panel/src/views/Review.tsx`, under `NextPage` in `StepMode.tsx`),
  "What the AI saw" per step (`seenForPage`), and the `review_sources` switch
  (`backend/app/services/review_switch.py`, `GET`/`PUT /v1/review/switch`,
  admin card). Right / Not the same question are kept on the row and sent to
  the page as `meaningVerdict`; A's link to the server is A's.
- **C review fixes:** two frames of a page (or a Right / Not the same press)
  saying things at the same moment no longer write over each other in the
  review log (one change at a time); a birthday box (any wording, or
  `autocomplete="bday"`) is always kept as "••••".
- **A (PR "Answer once", branch `086-answer-once`)**: backend
  `profile/answer_once.py`, `answer_once_guard.py`, `answer_once_switch.py`,
  `api/v1/answer_once.py` (`POST /v1/answers/answer-once`, `…/verdict`,
  `…/pairs`, `…/switch`), `read.own_values`, `profile_wordings.choices` and
  `profile_meaning_pairs` (one additive migration), the data export; Job
  Catcher 0.87.0 `autofill/answerOnce.js`, `background/answerOnce.js`, the
  session's answer-once step, the card (`AnswerOnceCard.tsx`); the app's admin
  switch and the My answers list. Real-key check:
  `backend/scripts/check_answer_once.py`.
- **A review fix (same PR)**: the local check now also tells apart a degree
  or kind of job (Bachelor's vs Master's, full-time vs part-time) and a name
  the short lists don't know (Snowflake vs Databricks, React vs React
  Native), so a model that wrongly calls them the same gives a card, never a
  fill. The same tool in other words still fills.
