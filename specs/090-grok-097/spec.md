# Spec 090: Grok's 0.97.0 report

Status: draft · 2026-12-18 · base origin/main `5e9c2256` (088: every feature on for everyone; Job Catcher 0.97.0)

## The owner's goal

Without AI:
- Answer once, never again, on every site, in any wording.
  - Sure: fill it, with the source "Your answer on <site>".
  - Unsure: a one-tap "Use it" card.
  - Never a wrong fill.
- Works on every site and learns from every type, pick and fix.
- The right résumé is uploaded, and work history and education are filled.
- Before Submit, the user can review every answer with its source.

With AI (Smart boost):
- Cards for tricky wordings. AI never fills by itself.
- AI page mapping, cached per site.
- "Use AI" drafts any question from the job description plus that job's résumé.
- Help placing résumé entries.
- AI sees wordings only, never values, never private topics.

The panel must be sleek and short, in plain words, with nothing confusing. Every prompt has one clear button, and no message is a dead end.

## Where we are (Grok, 0.97.0, Alex Rivera)

Alex Rivera is a normal, non-admin account made before 088.

- **0 wrong fills** on 10 check sites. This must stay at 0.
- **Carry-over 48% (12/25).** No carried answer ever showed "Your answer on <site>". They showed only Profile, Remembered or Smart boost. The 087 engine produced nothing for a normal account.
- **Missed repeats:**
  - How did you hear (taught "Company website"): Gusto, Weston, Vercel
  - In-office days: Chime (card tapped twice, box empty, then "Checking what stuck…" for about 25 s), SugarAI, Vercel NY 5 days
  - Desired salary 75,000/yr: Weston, Turner Mining
  - Years of experience 4: LifeMD "2+ years", Gusto "at least 5 years"
  - Work authorization: Vercel
  - Citizenship or eligibility: CGS Federal (Lever)
- **Still broken:** Anova (BambooHR), Turner Mining (Breezy) and SBT Global (SmartRecruiters). Details are under US4–US6.
- **Use AI:** worked on Anthropic's essay. Failed on Socure, Vertin, SugarAI and SBT Global. Shown wrongly on Weston and Vercel.
- **Confusing UX:** listed under US8.

## What does not change

- Submit, signing, agreeing, sign-in and CAPTCHAs stay the user's.
- AI never guesses and is never sent pay, work authorization, sponsorship, citizenship, background, age, self-ID or health questions. AI never fills anything by itself.
- Secrets (passwords, SSN, IDs, bank details, date of birth) are never stored or sent.
- A wrong fill is worse than no fill. When unsure, show a card.
- Migrations are additive only. 083's cleaner, `synonyms_en.json` and `clean_vectors.json` are not touched.
- No test touches production data.

## User stories and requirements

Each requirement says **how we know it's fixed**. "(unproven)" marks a cause the diagnosis could not confirm. That fix must first reproduce the problem on a recorded page or a test. If it can't be reproduced, it goes back as "needs the tester to confirm".

### US1: A normal account's repeats carry, labelled "Your answer on <site>" (P1)

- **FR-101: Show the source when the matcher fills.**
  - When the matcher fills from a wording learned on another site (`layer` `user_wording`/`catalog_example` whose `sites_seen` has another site), label the fill "Your answer on <site>".
  - **Fixed when:** a unit test fills site B from a wording saved on site A and gets source `Your answer on A`. The e2e check on a recorded page shows that label in Review.
- **FR-102: Narrow "about this job".**
  - `job_relative` (`answer_once_guard`) no longer treats "how did you hear", "hear about", "refer…" (alone), "our" or "here" as tied to one job.
  - These stay tied to one job: "why this company", "who referred you", "have you worked here before".
  - **Fixed when:** a pytest table passes. "How did you hear about this job?" and "How many days could you come into our office?" carry. "Why do you want to work at X?" and "Who referred you?" do not.
- **FR-103: Map "How did you hear" to `app.how_heard`.**
  - The box matches `app.how_heard` before the job-relative guard runs, so "Company website" fits the page's own choice.
  - **Fixed when:** the Gusto, Weston and Vercel wordings (made-up copies) fill "Company website", or show a one-tap card when the choices differ.
- **FR-104: Office days become a place answer.**
  - Office or in-office days are treated as a commute/place answer. They are offered as a card ("Use '4 days'"), never filled silently on a different company's site.
  - **Fixed when:** a test on the Chime, SugarAI and Vercel wordings gets a card, not nothing.
- **FR-105: Check privacy on the question, not the options.**
  - An option list containing "Social media" (or similar) no longer makes a box private.
  - **Fixed when:** a pytest: "How did you hear?" with a "Social media" option passes `private_wording`, and "Social security number" is still private.
- **FR-106: Count every usable row as "past".**
  - `run_rules` sets `past` from every usable row (`wide`), not only AI-safe rows.
  - The extension lifts the 5-minute `noPastUntil` pause after any successful save.
  - **Fixed when:** a pytest shows `past == len(wide)`. A vitest shows `forget()` is called after `saveCustomAnswers`, form-answers, field PUT and a learnQueue `typed` event.
- **FR-107: Answer years thresholds.**
  - "Do you have N+ / at least N / more than N years?" is answered Yes or No from `exp.years_total` when the number is certain, shown as "Profile, from your 4 years".
  - A missing or uncertain number gives no fill.
  - **Fixed when:** a table test covers "2+ years" → Yes, "at least 5 years" → No (for 4), "more than 3 years" → Yes, and no years → nothing.
- **FR-108: Save work authorization and citizenship in one tap.**
  - The first typed answer shows an inline "Save for next time?" with one button.
  - `settled_field` accepts a sensitive catalog field when the user's own typed answer is the source. It is saved as needing confirmation, not as a custom field.
  - Next time it fills from the profile. It is never sent to AI.
  - **Fixed when:** a pytest: a typed work-auth answer through form-answers lands on `auth.authorized`, flagged confirm. An e2e test: the tap, then a second recorded page fills it.
- **FR-109: A newer answer waiting behind an older one (unproven).**
  - When a newer typed answer waits behind an older imported one, show "Update your profile?" on the page where it was typed.
  - **Fixed when:** a vitest of `savesFor` shows the held answer gives a visible card. An admin read of Alex's `app.how_heard`, `exp.years_total` and `pay.expected` (owner-run, not from this machine) confirms or rules this out.
- **FR-110: Salary carry.**
  - Desired salary (75,000/yr) is carried from the profile (`pay.expected`) as a one-tap card or a sure fill. It is never sent to AI.
  - **Fixed when:** the Weston and Turner Mining wordings (made-up copies) get the card or fill. (The cause on Alex's account is unproven; see FR-109.)

### US2: Use AI works and only shows where it can help (P1)

- **FR-201: Skip dead or slow models.**
  - Skip models marked FAILING. After a timeout, skip that model for about 10 minutes.
  - **Fixed when:** a pytest with a timing-out first model goes straight to the second on the next call.
- **FR-202: Give reasoning models room.**
  - Token floors: Use AI and history help ≥ 1500, essay ≥ 3000.
  - An empty reply with `finish_reason=="length"` goes to the next model, not junk.
  - **Fixed when:** a regression pytest covers it. A real-key check on made-up Headline, interest and essay wordings returns text.
- **FR-203: Longer deadlines.**
  - Backend: Use AI about 25 s, essay about 35 s. The essay's second try keeps the full deadline.
  - Extension: about 45 s. Panel: about 50 s.
  - The panel shows "Writing… this can take up to 30 s".
  - **Fixed when:** constants are tested and a panel vitest shows the waiting line.
- **FR-204: Don't flag the job's own company or harmless words.**
  - Possessives ("Socure's", "Socure’s") are normalised.
  - "Systems", "Solutions", "Labs" and "Group" alone, and "from Day One", are not flagged as made-up employers. A made-up employer or school still fails.
  - **Fixed when:** a `ground_probe` table becomes a pytest.
- **FR-205: One refusal list, the same on both sides.**
  - A dedicated `_AI_NEVER` list of phrases, not single words, used by `ai_answer` and `essay_draft`. `never_sent` stays as it is for its other callers.
  - `refusedForAi` mirrors it.
  - A shared fixture (`specs/090-grok-097/ai-refuse-cases.json`, about 100 must-refuse and about 60 must-allow wordings) runs in both pytest and vitest.
  - **Fixed when:** both suites pass the same fixture. "serving enterprise customers", "good code review", "identify friction in our onboarding funnel" and "number of users" are allowed. Pay, visa, criminal, age, self-ID, health and access codes are refused.
- **FR-206: Refusals name the topic.**
  - If the server still refuses, it returns the topic, and the panel says e.g. "AI doesn't answer pay questions. Answer it yourself." with [Show me].
  - **Fixed when:** a panel vitest checks the message for each topic.
- **FR-207: Every failure has its own reason.**
  - `AiAnswerOut` and `DraftOutModel` carry `why`. Each `why` gets its own line and button:
    - `no_resume_text`: "Your résumé hasn't been read yet." [Read my résumé]
    - timeout: "AI didn't answer in time." [Try again]
    - `invented`: the text, with the unbacked words flagged
  - **Fixed when:** a pytest checks each `why`, and a panel vitest checks each line.
- **FR-208: No more "Pick the job first" dead end.**
  - The job is looked up from `fillJobs`, then `linkedJob(tab)`, then the confirmed pick or work choice. A suggestion never counts.
  - `fillJobs` is saved in `chrome.storage.session` and set the moment the user confirms.
  - With still no job, the panel asks "Which job is this for?" on the spot, with one button per job. The question is asked again automatically after the tap.
  - **Fixed when:** a vitest covers each lookup source and a worker restart. An e2e on the SBT Global recording runs Use AI after confirming and gets a draft request, not `no_job`.
- **FR-209: No Use AI on "How did you hear" or acknowledgements.**
  - Hidden on referral-source questions, acknowledgements ("Please double-check…", "I confirm", "is accurate"), checkboxes, and rows that already offer a saved or answer-once value.
  - **Fixed when:** a fixture-driven vitest and pytest cover the Weston and Vercel wordings.

### US3: "Use saved answer" works and says what happened (P1)

- **FR-301: Fit the saved value to the page's choices.**
  - The saved value is fitted to the page's choices (yes/no, numbers, "4 days") before writing.
  - The card shows "Use '4 days'", or the choices as taps when none fits.
  - **Fixed when:** a vitest of the fit covers select, radio and number boxes.
- **FR-302: The button shows what happened.**
  - It is busy while writing, then shows "In." or the exact failure line.
  - If a fill is running, it says "Finishing the fill…" and queues the write.
  - **Fixed when:** a panel vitest covers busy, ok, fail and queued.
- **FR-303: The after-fill re-check is short (unproven cause of the 25 s).**
  - The re-check is capped at about 5 s overall. Chrome's own keys type at most about 40 characters there.
  - The panel shows "Filled 12. Double-checking…" and then "Done".
  - **Fixed when:** a vitest with a page that keeps emptying a box ends within the cap.

### US4: BambooHR lists pick what was matched (P1)

Sites: Anova "Highest Education Obtained" and "State".

- **FR-401: Click like a person (unproven: the row under the mouse gets picked).**
  - Hover events (pointerover/enter, mouseover/enter, pointermove/mousemove) are sent at the row before the click.
  - **Fixed when:** a lab page that selects by highlight picks "Bachelor of Science" and "Oregon", not the row under a fake mouse.
- **FR-402: Any other choice counts as a wrong pick.**
  - Any non-empty choice that isn't the target or the prior value is a wrong pick.
  - **Fixed when:** a vitest on the highlight lab page.
- **FR-403: Undo through the list itself, then stop.**
  - Undo picks the prior choice or "–Select–" with the fixed click.
  - If that fails, the panel says "Job Catcher picked X by mistake. Choose Y on the page." with [Show me]. The box is blocked for the rest of the page, so redraws and Keep filling don't refill it.
  - **Fixed when:** a vitest shows no refill after a redraw.
- **FR-404: "Use mine" can use Chrome's own clicks.**
  - It may use Chrome's own clicks for lists once the user has allowed typing.
  - **Fixed when:** an e2e on the lab page: "Use mine" picks Oregon.
- **FR-405: Check education by kind of question.**
  - The degree check runs for every `education_level` question, not only labels with "degree" or "diploma".
  - **Fixed when:** a vitest: a remembered "Medical Doctor" is not used for "Highest Education Obtained" when the résumé says Bachelor of Science.
- **FR-406: Redraws don't wipe filled boxes (unproven).**
  - Currency and date boxes are typed like a person. After a later list pick in the same form, the filled boxes are re-checked and retyped once.
  - **Fixed when:** a lab page with a controlled currency box and a controlled date box keeps Desired Pay and Date Available after a State pick. "Who referred you" needs a recording before it is claimed fixed.
- **FR-407: Record the real page.**
  - Anova is recorded with the lists open ("Save this page for testing") and added to the bank.
  - **Fixed when:** the recording exists and the T501 coverage test uses it. Until then, US4 is "needs the tester to confirm".

### US5: One "which job" question that unblocks everything (P1)

Sites: Breezy (Turner Mining) and SmartRecruiters (SBT Global).

- **FR-501: One job question.**
  - When the work choice is on, there is one job question (`JobPick`): "Which job is this for?", a short list, "None of these (my usual résumé)", and one "Fill this page" button.
  - Every answer confirms the work choice. "Usual résumé" sends `confirmWorkChoice` with `jobId: null`.
  - **Fixed when:** a vitest: after each answer, `workStep` is no longer "ask".
- **FR-502: Held rows get their own button.**
  - A row held for a choice uses the new reason `choose_job`. It shows the job picker on the row and fills right away after the tap, without "then fill again". `choose_files` rows get the same.
  - **Fixed when:** e2e `breezy-sections-085e`: a toolbar press before confirming shows a row with a working button, and the tap adds the Position and Education rows.
- **FR-503: Say when the résumé isn't read yet.**
  - After a confirm with no reading (`history` null), the row says "Your résumé isn't read yet. Press Fill again in a minute, or add yours with Add Position."
  - `history_pending` triggers `POST /v1/autofill/resumes/{id}/read`.
  - **Fixed when:** a vitest confirms with `history: null` and gets that row, not silence.
- **FR-504: An explicit pick beats a suggestion.**
  - The user's explicit pick overrides a suggestion-only tie. `whichYes` awaits the result and shows "Couldn't use that job's résumé. Pick again." on failure.
  - **Fixed when:** a unit test of `confirmWorkChoice` with a suggestion tie and a different pick.
- **FR-505: "It's this one" lasts within one application (unproven).**
  - The answer is stored under the posting key `pageId(url)` when `answerLasts(url)`, with the old key as a fallback.
  - **Fixed when:** a unit test on a SmartRecruiters oneclick URL and a Jobvite apply URL reads the answer back after a query change.
- **FR-506: Confirming shows the result.**
  - After Yes, the card becomes "Filling for <job> · Change".
  - **Fixed when:** a panel vitest.
- **FR-507: SmartRecruiters résumé and City (City cause unproven).**
  - After confirming, the résumé goes into `spl-dropzone`.
  - For City, the page-wide option search covers fields inside a shadow root (only new options count), and place fields wait about 2.5–3 s after typing.
  - **Fixed when:** SBT Global is recorded with its shadow roots, added to the bank, and an e2e attaches the PDF and picks a City. Until then, "needs the tester to confirm".

### US6: Plain, short panel with one button per prompt (P2)

- **FR-601: Messages from the table.** Every message in plan.md's message table is replaced as listed: one line, one button, no "then fill again", nothing pointing elsewhere.
  - **Fixed when:** a vitest snapshot of each message. A grep finds none of the old strings in `extension/`.
- **FR-602: One main button per row.**
  - Priority order: offered answer, then choice taps, then Answer.
  - "Use AI" is a small link. "Not the same question" and Dismiss move behind "⋯".
  - A row is not listed in "Need you" while the card deck shows it.
  - **Fixed when:** a panel vitest counts the main buttons per row.
- **FR-603: "Fill this page" stays its name.**
  - Disabled until a job is picked, with placeholder "Which job is this for?". A single press fills.
  - **Fixed when:** a vitest: no "Choose a job first" label. One press after a pick fills.
- **FR-604: A failed "Use mine" names the value.**
  - "This box didn't take 'Oregon'. Pick it on the page." The [Show me] button replaces "Use mine".
  - **Fixed when:** a vitest.
- **FR-605: Review flags only real differences.**
  - Review shows "Check" only when the normalised value differs from its source, and says why ("Page changed the format: (555) 123-4567").
  - **Fixed when:** a vitest: a reformatted phone is not flagged.
- **FR-606: No overlapping card text (unproven cause).**
  - The CGS Federal compensation card's text doesn't overlap.
  - **Fixed when:** a Playwright screenshot of a long-answer card in the deck at panel width shows no overlap.

## Success criteria

- **SC-1:** 0 wrong fills on the recorded check pages and the bank. This is a release blocker.
- **SC-2:** For a normal (pre-088-style) test account, every repeat in Grok's missed list either fills with "Your answer on <site>" / "Profile, from …" or shows a one-tap card. Measured by an in-memory DB test, extended from `repro_alex_087.py`, on made-up copies of each wording.
- **SC-3:** Every bug listed in US3–US5 is fixed, with its proof passing. Unproven items are reproduced first, or listed as "needs the tester to confirm".
- **SC-4:** A real-key check on made-up wordings and a made-up résumé: Headline, interest and a "Why <company>?" essay each return a grounded draft. AI-refuse fixture: 100% pass on both sides.
- **SC-5:** Every UX item in US6 has its plain replacement. No panel message is left without a button or a next step.
