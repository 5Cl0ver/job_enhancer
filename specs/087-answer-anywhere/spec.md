# Spec 087: Answer anywhere

Status: draft for the owner's go · 2026-12-17 · base origin/main `be99f807` (086 B #263 and 086 C #262 merged) · builds on PR #264 (086 A, not merged)

## The owner's goal (2026-12-17)

"If I answer one question in one application, I should never have to answer it
again on others. For everything, not just simple questions."

And: "AI should be able to assist with mappings of websites we haven't even
been to."

Job Catcher must:

1. Reuse any answer the user gave once, on any site, in any wording.
2. Work on every job site, including ones never seen, plus Workday, Indeed and
   ZipRecruiter.
3. Work with no AI at all: rules, word knowledge and local scoring.
4. Let an AI switch add accuracy on top, as cards only.
5. Never fill a wrong answer. Unsure means a one-tap card, never a guess.
6. Show every box before Submit, with where each answer came from.

## Why a new spec

PR #264 (086 A) finds the right past question well, but it never fills
without AI, and with AI on it makes 103 wrong fills out of 1,124 hard pairs
(9.2%). Today's default path (Path L) makes 51 wrong fills (4.5%) on the same
pairs, and the 084 matcher path (Path M) makes 127 (11.3%). A rules engine
with hard vetoes (prototype A) carried 75.3% of held-out repeats and filled
46.7%, with 8 wrong fills out of 540 on its blind first run (one family, since
fixed). Numbers and sources: [research.md](research.md).

## What does not change

- The final Submit, signing, agreeing, sign-in and CAPTCHAs stay the user's.
- Pay, work authorization, sponsorship, background and criminal checks, age,
  self-ID and health are never guessed by AI and never sent to AI.
- Passwords, SSN, government IDs, bank numbers and date of birth are never
  stored as reusable answers, never sent anywhere, never logged.
- The app works fully with no AI.
- 083's cleaner (`clean.py`, `clean.js`), `synonyms_en.json`,
  `clean_vectors.json` and existing vectors and bank items are not edited.
- Legacy code is not deleted.
- 085 work experience keeps owning "Add another job" rows.

## User stories

### US1. Answer once, filled everywhere (P1)

The user answered "Are you willing to relocate?" on a Greenhouse site. On a
Lever site, "Would you be open to relocating for this role?" is filled with
the same answer. The review list says "Your answer on <site> (<date>)".

Acceptance:
- A wording with the same meaning, no veto and a fill route (spec FR-4) is
  filled with the user's own answer.
- "Willing to travel?" is NOT filled from the relocate answer (veto: verb).
- "Have you worked for Company X before?" is NOT filled from a Company Y answer
  (veto: company).
- "Bachelor's degree?" is NOT filled from "Master's degree?" (veto: level).

### US2. Unsure means one tap (P1)

When Job Catcher is not sure, the box shows a card: both wordings, the words
that differ highlighted, the past answer, and **Use it**, **Not the same
question**, **Dismiss**.

Acceptance:
- Any sensitive box is at most a card (one strict exception, FR-9).
- Two past answers with different values give a card showing both.
- A card never fills by itself.

### US3. It learns from every tap and every edit (P1)

- **Use it** links the two wordings. Next time that wording fills.
- **Not the same question** blocks the pair for good and saves the new answer
  as a new custom answer.
- Editing a filled value makes that pair card-only and asks "Use this new
  answer everywhere?" in the review list.
- Typing into a missed box the same non-trivial answer as a shortlisted past
  answer makes a soft link: a card next time, never a fill.

### US4. Works with no AI, better with AI (P1)

- AI off: rules fill and card.
- AI on (Smart boost, on by default per #261): the AI looks only at the
  misses and the cards. It can raise a miss to a card or rank cards. It never
  fills. A local veto always wins.

### US5. AI maps sites we have never been to (P2)

On an unseen site the rules read 69% of boxes right (15 labeled pages). The AI
reads the whole page outline (labels, kinds and choices only, no values) and
proposes what each leftover box asks. That raised boxes read right to 83%.

Acceptance:
- An AI map is always a card until this user confirms it, or the owner
  promotes it to a site rule in Admin.
- A confirmed map replays on the next visit with no AI call.
- Maps agreed by 3 or more people are offered as cards to others. They never
  fill before owner promotion.

### US6. Every site, including Workday, Indeed and ZipRecruiter (P2)

- Value-to-choice fitting with parent lists first (country, then state).
- Phone dial code from the profile.
- Group labels on Lever, Breezy, Rippling and JazzHR.
- Hidden boxes (honeypots) never filled or learned.
- Indeed Apply inside its iframe (`smartapply.indeed.com`).
- Every step learns and fills.

### US7. Check before sending (P1)

Every filled box appears in the 086 C review list with its source. A box
filled from a "same" link says "filled because you said same on <date>" with
one-tap Undo. Sensitive fills are always flagged.

## Requirements

**Reading and scoring**
- FR-1. Each wording is read into concept tokens and slots: number, currency,
  time zone, place, skill, verb, level, name, subject, polarity, qualifiers,
  time (now, want, past), sponsorship tense, company intent, jurisdiction.
- FR-2. Similarity = IDF cosine over concepts (0.8) + character-trigram cosine
  (0.2), plus choice overlap. The IDF table is a static, versioned file. It is
  never built from other users' data or from the eval set.
- FR-3. Shortlist: BM25 top 20 of the user's past answers, then vetoes.

**Deciding**
- FR-4. Fill routes (no veto, no block): (a) same cleaned wording; (b) same
  084 field, equal topics, similarity ≥ 0.25; (c) equal canonical concept set;
  (d) the user's own "same" link for this exact wording.
- FR-5. Veto (nothing at all): a conflict in subject, company, number, slot,
  name, polarity, qualifier, time, jurisdiction, disjoint topics, a different
  084 field, or a different transform.
- FR-6. Block (card at most): sensitive; essay; choice overlap < 34%;
  different sponsorship tense; one side about the past; a long question read
  by one word; stale value (`guard.stale`, or a past date in a date box);
  candidates with different values; how-heard when the job's source is
  unknown.
- FR-7. Bare labels (one or two concept tokens, identical wording included)
  fill only when kind is equal, choice overlap ≥ 90% and the page context
  agrees (autocomplete token, neighbouring phone box, "+1" choices). Two
  labels on the same form never merge.
- FR-8. A link learned from an AI-raised card, or from a card at similarity
  < 0.50, needs a second "Use it" on a different site before it fills.
- FR-9. A confirmed sensitive link fills only when wording AND choices are
  identical, the value is not stale, and jurisdiction and tense match. It is
  always flagged in the review list.
- FR-10. Precedence: the user's confirmed link for this wording, then a
  catalog fill that passes the carry guard, then a rules fill, then cards.
  When two sources disagree on the value, it is a card showing both.
- FR-11. Boxes inside repeatable sections and hidden boxes are skipped.
- FR-12. Company-specific answers reuse only for the same `company_key` (the
  saved job's, or the hiring system plus tenant slug), never the host.
- FR-13. How-heard takes the saved job's own source when known, else a card.

**Existing paths made safe**
- FR-14. No source `"ai"` ever fills or checks. `suggest.py`'s sure AI answer
  becomes `ask`.
- FR-15. A carry guard vetoes 084 (Path M) fills. It covers all 127 measured
  wrong fills, listed by family, and fails closed until its slot reader ships.
- FR-16. Path L (default) gets a section-aware eval. Any wrong fill left gets
  the veto subset ported to `classify/answers.js`.

**AI**
- FR-17. The AI sees question wordings, choice labels and handles only. No
  value. No sensitive or private box or candidate, ever.
- FR-18. Two calls: `POST /v1/answers/answer-once` returns rules results in
  under 1 s; `POST /v1/answers/answer-once/ai` returns AI cards later.
- FR-19. One daily-cap unit per page. One shared rate bucket for all AI
  helpers (map, then checker, then suggest). At most 2 checker calls a page.

**Learning**
- FR-20. Read-back reads only boxes the user touched or changed (not site
  defaults, not Job Catcher's own fills), skips hidden and secret boxes, and
  never overwrites a profile value (a difference becomes "Update your
  profile?").
- FR-21. Shared links: only sanitized wordings seen by 3+ users, voted with 0
  rejects. A shared link only raises a miss to a card.
- FR-22. New tables are in account delete and data export.

## Success criteria

- SC-1. 0 wrong fills and 0 sensitive fills on the committed CI pair set.
  Wrong cards ≤ 8%.
- SC-2. 0 wrong fills on a new blind set frozen before any tuning.
- SC-3. Carry guard: 0 of the 127 Path M wrong fills remain.
- SC-4. Live run: ≥ 90% of repeat boxes carried (taps included) with 0 wrong
  over at least 150 repeat boxes, AI off and AI on.
- SC-5. Fill and carry floors are set from the product-chain measurement
  (Path L, then 087 on what is left), not from prototype A alone.
- SC-6. Rules phase p95 ≤ 1 s for 50 boxes × 300 past answers in a
  `docker --cpus=0.1 --memory=512m` container. `/v1/profile/resolve` stays
  p95 ≤ 300 ms.
- SC-7. Sensitive wrong cards ≤ 5% (today 20 of 160 on work rights).
- SC-8. A planted sensitive past wording never appears in what is sent to AI.
- SC-9. Saved jobs and résumés are unchanged after a full teach-and-fill run.
- SC-10. AI mapping: boxes read right ≥ 80% on the 15 labeled pages, 0 AI
  fills, wrong AI cards ≤ 5%.

## Added 2026-12-17 (owner): Use AI on any question, and résumé entry help (PR 7)

The owner asked for two more AI helps. Both follow the rules above: the AI
only suggests, the user's tap fills, and the app works fully without them.

### US8. "Use AI" on any question (P2)

Every question row in the panel's list gets a **Use AI** button, not only
essays (086 B's "Write a draft" stays on essay rows). The AI writes a short
answer, or picks one of the box's own choices, from three things only: the
saved job's posting, the résumé confirmed for that job, and the user's saved
answers that `need_to_know` allows. The user reads it, can edit it, and taps
**Use it**. Nothing goes in a box before that tap.

Acceptance:
- No button, and no AI call when asked anyway, for pay, work authorization
  and sponsorship, background and criminal checks, age, self-ID, health,
  secrets (passwords, SSN, government IDs, bank, date of birth), contact
  details, signatures and attestations. A box whose choices say any of
  these (a list of genders, of pay bands) is refused too.
- A choice box: the suggestion is exactly one of the page's own choices, or
  nothing ("Couldn't pick one of its choices"). Never a new choice.
- A typed box: names, numbers and acronyms the posting, the résumé and the
  facts don't hold are listed to check. A made-up employer or school: no
  suggestion.
- No job picked: "Pick the job first". No résumé confirmed for the job: one
  tap to use the main résumé, as in 086 B.

### US9. AI help for "enter your résumé" pages (P2)

When the rules (085 C/E) cannot place the confirmed résumé's jobs and
schools on a work history or education page (odd layouts, one box per
bullet, "Title and company" in one box, dates in one box), the panel shows
**Place my résumé with AI**. The AI sees only the page outline (each left
box's label, kind and section; never a value, never a choice list) and the
parsed résumé's entries. It answers which entry and which part of it goes in
each box. The app builds every value itself from the parsed résumé, so the
AI never writes a value. The user sees each box with its proposed value and
taps **Use** (or **Use all**).

Acceptance:
- A proposal for a box the outline doesn't hold, a part the résumé doesn't
  have, or a value that fits none of a list's own choices is dropped.
- Each box gets at most one proposal; a résumé part goes to at most one box.
- Sensitive, secret and file boxes are never in the outline.
- Nothing is filled before the tap.

### Requirements (PR 7)

- FR-23. `POST /v1/answers/ai-answer` (US8) and `POST
  /v1/answers/history-help` (US9). Every outcome is a status (`ok`,
  `no_job`, `needs_tap`, `refused`, `off`, `ai_failed`, `limit`,
  `no_history`), never an error, except another person's job or résumé
  (404).
- FR-24. Both sit behind the `essay_drafts` switch (pilot = the owner by
  default, the admin can change it), its AI part, the server's AI writing
  flag and the person's Smart boost. Off: no button, no call.
- FR-25. Both go through `ai_boost.ask` (the shared AI bucket of PR 1) and
  share one daily limit of 60 a person (the owner too). A failed call is
  refunded.
- FR-26. What goes to the AI is sealed as in 086 B: `strip_pii` with the
  user's name, email, phone and address, the posting's steering sentences
  cut, question and labels treated as data. A résumé file name is never sent.
- FR-27. The résumé help reads the résumé's stored reading
  (`parsed_history`) only. It never reads the résumé again or writes to it.
- FR-28. Job Catcher hides both buttons on refused boxes; the server checks
  again. A suggestion is put in only by the user's tap (`useText`, origin
  `ai_answer`, `ai_answer_edited` or `ai_history`), and Keep going never
  uses one.

### Success criteria (PR 7)

- SC-11. 0 AI calls for refused questions (each refused family tested).
- SC-12. 0 values in what is sent for the résumé help's outline; 0 AI-written
  values filled (every value is built from the parsed résumé).

## Out of scope

- Bot walls, Oracle's code login.
- LinkedIn Easy Apply (needs the owner's decision).
- A shared answer value. Only links between wordings are ever shared.

## Rule this keeps narrowed (owner's OK, from 086 A)

Spec 071 C said no AI sees the user's earlier questions. 086 A narrows that:
the AI may see the wording and choices of the user's own past questions, after
`strip_pii` and `<company>`, never a value, never a sensitive wording. 087
keeps that narrowing and adds the page outline for mapping (labels only).
