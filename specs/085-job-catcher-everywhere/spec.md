# Spec 085: Job Catcher everywhere

Status: draft for the owner's go · 2026-12-16 · builds on 084 (merged, switch off)

## Why

Job Catcher fills well on the sites it was tested on. The owner needs it to fill **any** application, learn until it does nearly all of the work, and handle work experience from the right résumé. Five requirements (owner, 2026-12-16):

1. The AI sees the answers it needs: only what each question needs, nothing more.
2. It works on every site and form, including ones it has never seen and Workday as it changes.
3. It truly learns, until it fills whole applications on its own.
4. It fills work experience from the résumé that goes with the job.
5. Tests catch real mistakes but are not why building is slow.

## What does not change

- These stay the user's own: the final Submit, anything that signs, agrees or certifies, sign-in and account creation, and CAPTCHAs.
- Gender, race, disability, veteran status, health, criminal history, sponsorship and work authorization are never guessed by the AI. They come only from the user's own confirmed answers. (Owner rule, 2026-12-09.)
- Passwords, SSN and other government IDs, bank numbers and date of birth are never sent to any AI or log.
- The app works fully with no AI; the AI only adds.
- Every value still passes the kept gate, and today's guards (`fieldGuard`) still win.
- A job's résumé is never used on another job's application without the user's tap. (Spec 040 lesson: every silent "carry the job across pages" rule leaked.)

## What changes

### A. Need-to-know AI (requirement 1)
- For each question the rules leave, the server builds a sealed packet:
  - the question and its choices;
  - the job's posting text;
  - the chosen résumé for this job;
  - the few profile facts that question's topic needs, picked by the matcher's top candidate fields.
- Sensitive facts never go, not even reduced (built: stricter than first drafted). Age, work authorization and sponsorship stay with the rules and the user's own confirmed answers, like self-ID and criminal history.
- The AI returns an answer plus how sure it is. The fill combines both sides:
  - rules and AI agree → fill;
  - only the AI is sure → fill, marked "please check";
  - they disagree → the rules win and the box is flagged;
  - the AI is unsure → the box is left with a quick card.
- The panel shows "What the AI saw" for every fill.
- Nothing built from a profile fact is cached, kept or logged. (The résumé-only answers keep 071 C's per-user cache.)
- Provider: the owner's NVIDIA key for now (swappable). Every AI change is checked with one real-key run before it is called done.

### B. Any form, never seen before (requirement 2)
- **One reader for every site.** It reads labels, roles and grouping the way a screen reader does, never a site's internal ids.
- **Fill by box type, not by site.** One driver per type, each with a read-back:
  - text, select, custom dropdown, radio and check groups;
  - date pickers, type-to-search boxes, uploads;
  - repeating "Add another" sections.
- **Unknown widgets.** When a box type isn't recognized, the AI gets a plain description of the widget (no values) and chooses the steps. The steps run through the same driver, so the read-back still applies.
- **Read-back on every fill.** If the box doesn't hold what was put in, the fill is undone and the box goes to the user. Wrong fills are caught at once, not after Submit.
- **Fill reports** (outcome per box per hiring system, no values) flag a site whose fill rate drops within a day. That covers Workday changing.
- **Moving through steps.** Job Catcher presses Next and Continue between steps and stops at the review page.

### C. Learning (requirement 3)
- **Corrections:** a box the user changes after a fill becomes the answer for that question everywhere. Sensitive fields still need the tap.
- **New questions:** the first answer is used on every site after that.
- **Shared know-how:** how a tricky widget on a site was worked (steps only, never values) is shared, so the next user's fill there just works.
- **The score:** boxes the user had to touch per application, shown in Admin over time, aiming at zero.

### D. Work experience from the right résumé (requirement 4)
- **Data:** each résumé's jobs are read once into structured entries (employer, title, dates, location, description), stored and editable.
- **Which job this page is for:**
  - On a page Job Catcher can tie to a saved job (same posting id, or the user pressed Apply on that job's listing), the panel offers "Fill with <job>'s résumé" **pre-selected**.
  - One tap confirms it for that application.
  - With no strong tie, the panel asks which job.
  - It is never silent (rule above).
- **Filling:** any "Add another job" section on any site is filled job by job from that résumé, adding rows with the page's own button.
- **Extra questions** ("Reason for leaving", "Supervisor", "May we contact?") are asked once per résumé job and remembered.

### E. Tests that pay for themselves (requirement 5)
- **Kept:**
  - the question bank (0 wrong);
  - the safety tests (never sign, submit, or fill sensitive answers without the user's OK);
  - the saved real pages;
  - the fill-engine units.
- **Speed:**
  - The full browser suite runs once per PR, in CI's 4 parallel groups.
  - Locally only the tests for what changed run.
  - One review per PR; only blockers go back.
- **Live score each batch:** about 30 fresh real postings across many hiring systems. The score is boxes filled, wrong fills (must be 0) and boxes left. Nothing is submitted.
- **Workday live:** the owner signs in to one or two companies in the test Chrome when that step arrives.

## Delivery (one PR each, in order)

1. **085-A Need-to-know AI:** the packet, combining the two sides, "What the AI saw", and a real-key check.
2. **085-B Universal reader and drivers:** read-back on every fill, AI-guided unknown widgets, Next and Continue.
3. **085-C Work experience:** structured résumé jobs, the pre-selected job tap, any "Add another" section, follow-up answers.
4. **085-D Learning:** corrections, shared widget know-how, fill reports, and the Admin "boxes touched" score.
5. **085-E Live run:** about 30 real postings plus Workday with the owner's sign-in.
6. **Turn on:** for the owner first, then everyone. This includes 084's matcher, on top of which all of this sits.

## Done means

- On a fresh set of about 30 real postings across at least 8 hiring systems, including Workday:
  - 0 wrong fills;
  - every box Job Catcher can see is either filled or shown to the user with a reason;
  - work experience is filled from the confirmed résumé.
- An application seen a second time (same site or same questions) needs no typing except what the "never" rules keep for the user.

## Open

- **O1, NVIDIA fallback model:** the fallback model returned empty answers on 2026-12-09. Until a working fallback exists, a failed main model means rules only.
- **O2, posting text and past answers:** the job's posting text and the user's past ordinary answers go in the packet (proposed 2026-12-09, now assumed yes under requirement 1). Built in 085-A: past answers go as facts (custom fields that pass the safety check), at most 3 per question.

- **O3, a matcher wrong fill found in 085-A (084 code):** "Have you ever worked for a competitor before?" matches `app.worked_here_before` at 0.95 (fill). Once the matcher is switched on, that would put the user's "worked here before" answer into a competitor question. It must be fixed, with a bank test, before the turn-on step. **Fixed (085-O3):** the cause was the pattern rule `worked_before` (any "before / ever / previously" plus any "worked / employed" word), which never asked WHOSE employer; the same held for `applied_before`, `relatives` and `referred`. A blocklist of other-employer words was not enough (a nonprofit, a startup, a hospital, a rival firm, "worked remotely" still filled), so step 8 now asks whose employer the question means: worked, applied and relatives here (`here_anchored`) fill from a rule, a near wording, a shared wording or a legacy key only when the asking sentence points at this company (`here_anchors`: here, us, this company / agency / organization, the page's company; an anchor that only qualifies someone else, such as "a competitor of Larkspur", "a Larkspur vendor" or "the US", is none). Referred by is about this application by nature, so it is dropped only when another employer is named (`elsewhere`) and there is no anchor. An anchor wins over another employer named with it ("worked for Larkspur, including through a staffing agency"; a company called "Larkspur Staffing"). `ai_keeps` refuses them on the same terms, and Job Catcher's local index leaves shared wordings for these fields to the server. Three short seed wordings keep "Have you applied before?" filling. A question naming a DIFFERENT company by name ("Have you worked for Acme before?" on a Larkspur page) is now left too. 28 new public-bank items (meaning `other_employer`, plus real worked-here wordings); the bank test counts a "here" field filled for an `other_employer` item as wrong. Still open: a question about someone else's work here ("Has your spouse ever worked for Larkspur?") still reads as worked here before.

## Built so far

- **085-A (2026-12-16).** Most of A already existed in 071 C's sealed pass (`fill_assist`): the job's résumé, the posting, the closed-world reply check, "What the AI saw", and the combine rules in `combine.js` (agree → fill; AI-only sure → fill marked to check; disagree → rules win, flagged; unsure → card). 085-A adds the need-to-know facts (`app/profile/need_to_know.py`), proof from a fact (basis `profile`), no caching of fact answers, "From your profile" on the cards and in "What the AI saw". Facts come from the career profile store, so they start when `profile_store` is turned on. Only the field the matcher itself settled on, read the right way round, can PROVE an answer; the runner-up and facts found by shared words are context, and their answers stay a guess on a card. Only answers kept for everywhere or for this very job are used. Real-key check (`scripts/need_to_know_real.py`): 0 wrong across three runs. The model twice answered "Yes" while quoting "Can work on site: No"; such answers are dropped.

- **085-B2 (2026-12-16): moving through steps and fill-rate alerts.** **Keep going**, a switch in the panel, OFF by default (`je_keep_going`), works while Super autofill runs: once a step filled and nothing on it is left for the user, Job Catcher presses the page's own Next / Continue / Save and continue (only a button whose whole label is a step word; never Submit, Apply, Send, Finish, anything that agrees, signs, certifies or confirms, a sign-in or an account button; two different step buttons: nothing pressed), and the next step fills by itself as before. It stops, and the panel says why, at a box for the user, the review page (ADP's as before, any step named Review/Summary, or a Review heading over a read-only page or a final Submit), a page error, a sign-in/account/CAPTCHA page, a press that didn't move the page (each step once), or after 12 steps. Never on an Apply for me / Apply with Claude run. Reused: keep filling (each next step fills by itself), `pageStep` (Workday's same-address steps), `capture.plainLabel`/`buttonLabel`, `applyPage.finalSubmitButton`/`errorOnPage`, `stepSheet.finalSubmitShown`/`boxError`, `bot/checks.detectCheck`. **Fill-rate alert**: a daily job compares each hiring system's verified fill rate over the last day with the 7 days before (fill records, spec 060) and files one Bugs & ideas report per system per day on a drop of 15+ points with 50+ boxes on both sides (counts and the system's name only).

- **085-C (2026-12-16), behind `work_experience` (admin: off / pilot / on; off by default).** Already there and reused: each résumé's jobs read once into structured entries and editable in the app (029 / 020 `ResumeDetailsCard`), the page-to-saved-job tie (`bestJobMatch`, spec 040's Apply-press suggestion), "Which job is this?" for an untied application (053), and every site's "Add another" rows filled job by job with the page's own button (`sections/generic.js`, Workday's `fillWorkday`). 085-C adds: on a tied application, no résumé file, letter or past-job rows from ANY résumé (Workday's history read included) until one tap in the panel ("Fill with <job>'s résumé", that job pre-selected; or my usual résumé), lasting for that application only (same site, ended by another posting, a board, Submit or closing the tab; a page tied to another job asks again); "Is this <job>?" Yes counts as the tap; with no strong tie the same hold, and the panel asks which job (a saved job, or my usual résumé, nothing pre-selected); once confirmed the panel says whose résumé fills it. "Reason for leaving", "Supervisor", "Supervisor's phone" and "May we contact?" in a past job's block are asked once per résumé job (a card naming the job), kept for that job only (`work_follow_ups`, never a custom answer, never sent to the AI) and filled into that job's block next time, only as its exact answer ("May we contact?" N/A stays N/A, never No; a box without that exact option gets a card); a block whose job can't be told for sure is asked, never guessed. The answers can be changed or forgotten on Me › Résumés.

- **085-D (2026-12-16).** Most of C already existed: corrections and new questions are learned for every site on today's path (spec 020, 044, 057, 060: `session.js` `typedAnswers`, `autoSaveAnswers`, `autoSaveProfile`, proven by `e2e/learn-everywhere.spec.js`) and on the matcher's path (084 `profile/save.js`: a first answer saved, a changed one waits for "Update your profile?", new questions as `form-answers`). 085-D adds: a sensitive field's answer always waits for the tap on the matcher's path, a first one too; an e2e on the matcher's path (`e2e/learning-085d.spec.js`: a correction tapped on one site fills another wording on another site, a new question fills by itself, a sensitive answer never goes without the tap); shared know-how (`services/fill_know_how.py`, `GET /v1/fill-rules/know-how`, extension `knowHow.js` + `background/fillKnowHow.js`: where 3+ people's boxes of one kind on one system held only when typed, Job Catcher types first; enums and counts only; switch `fill_know_how`, OFF by default); the score and fill reports (`services/fill_score.py`, `GET /v1/admin/fill-score`, Admin card `FillScoreCard.tsx`: boxes touched per application per system and day, and a system whose fill rate dropped today). Not built: a "wait needed" signal (fill records don't say it), AI-guided step recipes (085-B's vocabulary first), know-how for generic sites.

- **085 choice (2026-12-16, owner request): how Job Catcher moves through steps.** Keep going's single switch became a clear choice, one sync key `je_step_mode`: **One page at a time** (the default) fills a page, then shows a big **Next page** button in the panel once the step is ready (the same checks as Keep going), or why not ("2 boxes need you first"), or "Review page reached: check everything and press Submit yourself." Nothing moves until the user presses it; the press uses Keep going's safe button picker and never-press guards, waits for the next step and fills it. **The whole application, up to the review page** is B2's runner, unchanged guards and gates. Asked once (a panel card) on the first fill of a multi-step application; until then, one page at a time. In Settings too. `je_keep_going: true` migrates to "whole"; anything else is "not chosen yet". Never on an Apply for me / Apply with Claude run. Job Catcher 0.85.0.

- **085-E fixes: wrong fills on today's path (2026-12-17, Job Catcher 0.86.0).** From the live run (no switch needed): a self-ID form's boxes and signature boxes are known by their own name or id too (JazzHR's CC-305 "Name" and "Date" are left for the user, W3); today's date is the user's local day in the box's layout (MM/DD/YYYY unless the box shows another, ISO in a date box); "Name Pronunciation" has its own key with no value and "your name" is the full name only as the whole label (W7); an intl-tel-input phone is written (national number) only while its picker shows the profile's code, else left with "Pick +1 first", and a phone that comes back with other digits around it is undone (W5); essays, cover letters and résumés to paste or upload never take a matcher's answer, and a custom answer that reads as a picked choice never goes into a textarea (W1); lists whose first entry only says "No answer" / "Select..." / "--" count as empty and get a card; "Current company" can be learned. W8 ("Website link" got the LinkedIn link) came from the matcher's pattern layer, not today's path: left to the matcher PR.

- **085-E fixes: learning and matcher safety (2026-12-17).** From the live run (W2, W6, W8, the bundle 500, cross-site carry, unasked learning). W2: a kept AI or "please check" fill is never linked (`save.js` links only a sure rules fill); `POST /v1/profile/wordings` keeps Job Catcher's `rule` / `ai` even when it signs in with the user's own session (the laundering); only links made by you, the form or the import are the user's wording (`store.trusted_link`, `matcher._tables`, `match_index`), and a guess never moves one; a skills or certifications list never answers "experience with X" (`matcher.list_for_experience`, `ai_keeps`). W6: the import never lets a catch-all ("Other") replace a concrete value, and `values.js` leaves a catalog field's catch-all as a card. W8: "linked in" left `concepts_en.json` (it cleaned to "link"); the loader refuses any phrase that cleans to a bare word its concept doesn't list (three such phrases made explicit, same matches). The 500: languages are kept as entries, a value that doesn't fit its profile column is refused on write, a box of ticks is saved as a list, and one bad row is left out of the bundle and the profile (logged by column name) instead of failing them; that same failure is why saving `requires_sponsorship` failed. Cross-site carry (matcher on only): a taught answer the rules settle on a non-sensitive catalog field is kept as that field's (`write.settled_field`, custom answers and form answers), only when that field has nothing kept yet or already says the same (review: "City of the office you're applying to" reads as the home city, so a different value would have replaced the user's own without the tap; a forgotten field stays forgotten). Today's path: a legal fact or the age always waits for the tap (`save.js` `profileSplit`), and a box Job Catcher didn't fill teaches only what the user made in it (`session.js` `userMade`: never a page's default, the recorded Rippling "+1 US"). Not fixed here: a question the rules can't place ("years of relevant experience", "resident of California") still keeps a field of its own; cleaning the local data needs the owner's go.

- **085-E fixes: forms it could not see (branch `085e-reach`).** From the live run's silent boxes and lost card labels. SmartRecruiters' one-click form (every box in a component's open shadow root, drawn after the page loaded) is now reported and filled: the content script counts controls inside open shadow roots, watches each root it finds and looks again while the page settles (live check: 7 filled, 5 cards, 0 silent). Pinpoint: each Yes/No question is named by its own label, never the "3. Questions" section legend; the self-ID react-selects you can't type in (a see-through focus box) are seen and carded as self-ID; "Age Bracket" is self-ID; "Country" gets its label; a "Day"/"Month"/"Year" caption is no answer, so a split date is carded (one date box with the matcher's switch on, the "available for employment" date no longer read as a past job); "Allow us to process your personal information" is an agreement (consent). Teamtailor: a form that takes every box out of the tab order until its qualifying questions are answered is locked, not 8 spam traps. Jobvite's "Data Consent" gate (one list on the apply address) is a form, and its "Select your…" prompt is no answer, so the list is carded. Rippling's custom questions and JazzHR's Yes/No tick pairs are named (no more "Unlabelled field"); Rippling's legal-name certification box is read as a signature (consent), never filled with the name. Known answers: "how you heard about this opportunity" (how heard), "How soon would you be able to start" (start date / notice), Rippling's street address under its section note, and a kept "decline" picks the list's one declining choice. W4: the saved-job tie reads the company only from the host and the tab title (the route word "company" was the employer "Compa"). Not changed here: the false `user_busy` (not reproduced without the harness's own clicks), "Are you a resident of California?" (no rule exists; a new derived answer), "city and state" and how-heard learned answers (the matcher's and a deliberate rule), GS1's "Current State" (its 4 choices). Review fixes: the "No" box of a Yes/No tick-box pair (now named by its question) is never ticked for a Yes, and a street address or zip code under a note about an employer or school is never filled with the user's home address.
- **085-E fixes: work history rows (2026-12-17), behind `work_experience`.** The live run's Breezy pages showed only an "add them yourself" card: Breezy's Experience and Education are an empty list and an "Add Position" / "Add Education" link, and rows were only ever added after a block the page already showed. Now, with the switch on and THIS application's résumé confirmed, such a section's first row is added with the page's own link (once per page), the rest with the same link, and each job and school is filled in its own row and read back (`sections/generic.js` `startSection`); no tap yet, or the switch off: as before. Blocks are also found by their container's name when the heading names no section (Greenhouse's `employment-form` under "Apply for this job", Workable's `data-ui="experience"`; `classifySections({byClass})`, the same proof plus a title or dates). A row that needs the site's own Save (Workable's editor) gets the first job only and a card; a required section the résumé has nothing for gets a card. Proven on live Breezy (NationsBenefits) and live Greenhouse (Ramp's Employment, months included) with the real build, writes to the sites blocked. Tests `test/work-history-085e.spec.js`, `e2e/work-history-085e.spec.js`.
- **085-E fixes: round 2 (2026-12-17, branch `085e-round2-fixes`).** The live re-run's remaining wrong fills, no switch needed (each only leaves a box or fills it right). "Name Pronunciation" got the full name through a laundered "you" wording: a match never fills a box today's path reads as a key the profile keeps empty (pronunciation, prefix, suffix, work phone, other phone or email) or as another name, and such a wording is never linked or taught as a field (the local laundered row stays until the owner's go). "Highest Education Completed?" got a stored "Other": a remembered catch-all for a standing-kind list (education, years, languages) with concrete choices is a card on today's learned path too (restoring the local value needs the owner's go). Recruitee's phone beside its own "Country code: +31" picker: the national number goes in only while that picker shows the profile's code (read live), else "Pick +1 first". GitLab's "primary programming language" got the skills list from the AI: a list field never answers a question asking for one thing (primary, main, favorite, strongest, which one), and the AI's list answer to a question asking for no list is only offered. iCIMS's "Start your job search here" got an imported answer: a site's own search box (type or role search, a search or keywords name, search wording) is page furniture, and the import skips answers typed into one. Silent boxes: Ashby's "select all that apply" lists (each box named by its own choice) are one list with a card. Tests `test/round2-085e.spec.js`, `backend/tests/test_profile_085e_round2.py`. Not fixed here: the other silent-box causes in the run report (Lever cards labels, Breezy and Workable row boxes, Rippling re-render, JazzHR self-ID writes, Paylocity, Pinpoint, résumé attachment checks).
